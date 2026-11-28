// Package httpapi berisi router Fiber dan handler HTTP.
package httpapi

import (
	"encoding/json"
	"errors"
	"log/slog"
	"net/http"
	"regexp"
	"strings"
	"time"

	"github.com/gofiber/contrib/otelfiber/v2"
	"github.com/gofiber/fiber/v2"
	"github.com/gofiber/fiber/v2/middleware/cors"
	"github.com/gofiber/fiber/v2/middleware/recover"
	"github.com/gofiber/fiber/v2/middleware/requestid"

	"github.com/azfirazka/formbuilder/api/internal/blob"
	"github.com/azfirazka/formbuilder/api/internal/config"
	"github.com/azfirazka/formbuilder/api/internal/formschema"
	"github.com/azfirazka/formbuilder/api/internal/jobs"
	"github.com/azfirazka/formbuilder/api/internal/observe"
	"github.com/azfirazka/formbuilder/api/internal/ratelimit"
	"github.com/azfirazka/formbuilder/api/internal/store"
)

type Server struct {
	cfg     config.Config
	store   *store.Store
	http    *http.Client // untuk memanggil Google & Cloudflare; bisa diganti di test
	limiter ratelimit.Limiter
	blob    *blob.Store  // nil = upload nonaktif
	jobs    *jobs.Client // nil = tanpa antrean (tanpa Redis)
}

type Options struct {
	HTTP    *http.Client
	Limiter ratelimit.Limiter
	Blob    *blob.Store
	Jobs    *jobs.Client
}

var uuidRe = regexp.MustCompile(`^[0-9a-fA-F-]{36}$`)

// NewWithClient dipakai test: limiter memori.
func NewWithClient(cfg config.Config, st *store.Store, client *http.Client) *fiber.App {
	return New(cfg, st, Options{HTTP: client})
}

func New(cfg config.Config, st *store.Store, opt Options) *fiber.App {
	if opt.HTTP == nil {
		opt.HTTP = &http.Client{Timeout: 10 * time.Second}
	}
	if opt.Limiter == nil {
		opt.Limiter = ratelimit.NewMemory()
	}
	s := &Server{cfg: cfg, store: st, http: opt.HTTP, limiter: opt.Limiter, blob: opt.Blob, jobs: opt.Jobs}
	app := fiber.New(fiber.Config{
		BodyLimit:    2 * 1024 * 1024,
		ErrorHandler: s.errorHandler,
		ReadTimeout:  10 * time.Second,
		WriteTimeout: 10 * time.Second,
	})
	// Urutan: requestid dulu (dipakai log), lalu observe (metrik + log akses, juga untuk request
	// yang panik), lalu recover yang mengubah panic menjadi error.
	app.Use(requestid.New(), observe.Middleware(), recover.New())
	if observe.Tracing() {
		app.Use(otelfiber.Middleware(otelfiber.WithNext(func(c *fiber.Ctx) bool {
			return c.Path() == "/healthz" || c.Path() == "/metrics"
		})))
	}
	app.Use(cors.New(cors.Config{
		AllowOrigins:     cfg.WebOrigin,
		AllowHeaders:     "Content-Type",
		AllowCredentials: true,
	}))

	app.Get("/healthz", func(c *fiber.Ctx) error { return c.SendString("ok") })
	app.Get("/metrics", observe.MetricsHandler())

	// Layanan collab (Hocuspocus) memuat dan menyimpan dokumen Yjs lewat sini.
	collab := app.Group("/internal/collab", s.requireCollabSecret)
	collab.Get("/forms/:id", s.collabLoad)
	collab.Put("/forms/:id", s.collabSave)

	api := app.Group("/api", s.checkOrigin, s.optionalUser)

	// Batas laju (per jendela waktu). Angka ini titik awal; sesuaikan dari data produksi.
	const minute, hour = time.Minute, time.Hour

	// Auth.
	auth := api.Group("/auth")
	auth.Get("/config", s.authConfig)
	auth.Get("/me", s.me)
	auth.Post("/logout", s.logout)
	login := s.rateLimit(20, minute, s.byIP("login"))
	auth.Get("/google/start", login, s.googleStart)
	auth.Get("/google/callback", login, s.googleCallback)
	auth.Get("/dev/login", login, s.devLogin)

	// Endpoint editor (wajib login). Autosave ~1x/detik saat mengetik, jadi 300/menit cukup longgar.
	forms := api.Group("/forms", requireLogin, s.rateLimit(300, minute, byUser("editor")))
	forms.Get("/", s.listForms)
	forms.Post("/", s.createForm)
	forms.Get("/trash", s.listTrash)
	forms.Delete("/trash", s.emptyTrash)
	forms.Get("/:id", s.getForm)
	forms.Patch("/:id", s.updateForm)
	forms.Post("/:id/publish", s.publishForm)
	forms.Delete("/:id", s.deleteForm)
	forms.Post("/:id/copy", s.rateLimit(30, minute, byUser("copy")), s.copyForm)
	forms.Post("/:id/restore", s.restoreForm)
	forms.Delete("/:id/permanent", s.purgeForm)
	forms.Get("/:id/responses", s.listResponses)
	forms.Delete("/:id/responses", s.deleteResponses)
	forms.Delete("/:id/responses/:response", s.deleteResponses)
	forms.Get("/:id/summary", s.summary)
	forms.Post("/:id/assets", s.createAsset)
	forms.Get("/:id/files", s.downloadFile)
	forms.Post("/:id/exports", s.rateLimit(10, minute, byUser("export")), s.createExport)
	forms.Get("/:id/exports/:export", s.getExport)
	forms.Get("/:id/exports/:export/file", s.downloadExport)
	forms.Patch("/:id/responses/:response/grades", s.setGrades)
	forms.Post("/:id/scores/release", s.releaseScores)
	forms.Get("/:id/collaborators", s.listCollaborators)
	forms.Post("/:id/collaborators", s.rateLimit(30, minute, byUser("share")), s.addCollaborator)
	forms.Patch("/:id/collaborators/:user", s.updateCollaborator)
	forms.Delete("/:id/collaborators/:user", s.removeCollaborator)
	forms.Put("/:id/folder", s.moveForm)

	// Folder pribadi di dashboard.
	folders := api.Group("/folders", requireLogin, s.rateLimit(120, minute, byUser("folder")))
	folders.Get("/", s.listFolders)
	folders.Post("/", s.createFolder)
	folders.Patch("/:folder", s.renameFolder)
	folders.Delete("/:folder", s.deleteFolder)

	// Endpoint publik untuk responden.
	pub := api.Group("/public")
	// GET form tidak dibatasi per IP: dipanggil juga oleh SSR Next.js (satu IP untuk semua
	// pengunjung) dan responsnya bisa di-cache CDN.
	pub.Get("/forms/:slug", s.getPublicForm)
	pub.Post("/forms/:slug/responses",
		s.rateLimit(10, minute, s.byIPAndSlug("submit")), // per form: cegah banjir ke satu form
		s.rateLimit(60, hour, s.byIP("submit")),          // total: cegah satu IP menyisir banyak form
		s.submitResponse)
	pub.Post("/forms/:slug/uploads",
		s.rateLimit(20, minute, s.byIPAndSlug("upload")),
		s.rateLimit(100, hour, s.byIP("upload")),
		s.createUpload)
	pub.Get("/assets/:form/:name", s.serveAsset)
	editLimit := s.rateLimit(30, minute, s.byIPAndSlug("edit"))
	pub.Post("/forms/:slug/responses/:response/load", editLimit, s.loadResponseForEdit)
	pub.Put("/forms/:slug/responses/:response", editLimit, s.updateResponse)

	return app
}

func userID(c *fiber.Ctx) string {
	id, _ := c.Locals("userID").(string)
	return id
}

func formID(c *fiber.Ctx) (string, error) {
	id := c.Params("id")
	if !uuidRe.MatchString(id) {
		return "", store.ErrNotFound
	}
	return id, nil
}

// ---------- editor ----------

func (s *Server) listForms(c *fiber.Ctx) error {
	forms, err := s.store.ListForms(c.UserContext(), userID(c))
	if err != nil {
		return err
	}
	return c.JSON(fiber.Map{"forms": forms})
}

type createFormReq struct {
	Title       string               `json:"title"`
	Description string               `json:"description"`
	FolderID    *string              `json:"folderId"` // buat langsung di dalam folder milik user
	Schema      *formschema.Form     `json:"schema"`
	Settings    *formschema.Settings `json:"settings"`
	Theme       json.RawMessage      `json:"theme"`
}

func (s *Server) createForm(c *fiber.Ctx) error {
	var req createFormReq
	if err := c.BodyParser(&req); err != nil {
		return fiber.NewError(fiber.StatusBadRequest, "body tidak valid")
	}
	if req.Title == "" {
		req.Title = "Form tanpa judul"
	}
	if req.Schema == nil {
		req.Schema = &formschema.Form{Sections: []formschema.Section{{ID: "s1", Items: []formschema.Item{}}}}
	}
	if errs := formschema.ValidateForm(*req.Schema); errs != nil {
		return validationError(c, errs)
	}
	if req.Settings == nil {
		req.Settings = &formschema.Settings{AcceptingResponses: true, ConfirmationMessage: "Respons Anda telah direkam."}
	}
	if len(req.Theme) == 0 {
		req.Theme = json.RawMessage(`{"color":"#673ab7","background":"#f0ebf8","font":"sans"}`)
	}
	if req.FolderID != nil {
		if !uuidRe.MatchString(*req.FolderID) {
			return store.ErrNotFound
		}
		if err := s.store.OwnsFolder(c.UserContext(), userID(c), *req.FolderID); err != nil {
			return err
		}
	}
	id, err := s.store.CreateForm(c.UserContext(), userID(c), req.Title, req.Description, *req.Schema, *req.Settings, req.Theme)
	if err != nil {
		return err
	}
	if req.FolderID != nil {
		if err := s.store.MoveForm(c.UserContext(), userID(c), id, req.FolderID); err != nil {
			return err
		}
	}
	return c.Status(fiber.StatusCreated).JSON(fiber.Map{"id": id})
}

func (s *Server) getForm(c *fiber.Ctx) error {
	id, err := formID(c)
	if err != nil {
		return err
	}
	f, err := s.store.GetForm(c.UserContext(), id, userID(c))
	if err != nil {
		return err
	}
	return c.JSON(f)
}

func (s *Server) updateForm(c *fiber.Ctx) error {
	id, err := formID(c)
	if err != nil {
		return err
	}
	var u store.DraftUpdate
	if err := c.BodyParser(&u); err != nil {
		return fiber.NewError(fiber.StatusBadRequest, "body tidak valid")
	}
	// Draft boleh belum sempurna, tapi struktur ID/tipe harus valid agar tidak merusak editor.
	if u.Schema != nil {
		if errs := formschema.ValidateForm(*u.Schema); errs != nil {
			return validationError(c, errs)
		}
	}
	rev, err := s.store.UpdateDraft(c.UserContext(), id, userID(c), u)
	if err != nil {
		return err
	}
	return c.JSON(fiber.Map{"revision": rev})
}

func (s *Server) publishForm(c *fiber.Ctx) error {
	id, err := formID(c)
	if err != nil {
		return err
	}
	f, err := s.store.GetForm(c.UserContext(), id, userID(c))
	if err != nil {
		return err
	}
	if errs := formschema.ValidateForm(f.Schema); errs != nil {
		return validationError(c, errs)
	}
	v, err := s.store.Publish(c.UserContext(), id, userID(c))
	if err != nil {
		return err
	}
	return c.JSON(fiber.Map{"version": v, "slug": f.Slug})
}

func (s *Server) deleteForm(c *fiber.Ctx) error {
	id, err := formID(c)
	if err != nil {
		return err
	}
	if err := s.store.DeleteForm(c.UserContext(), id, userID(c)); err != nil {
		return err
	}
	return c.SendStatus(fiber.StatusNoContent)
}

func (s *Server) listResponses(c *fiber.Ctx) error {
	id, err := formID(c)
	if err != nil {
		return err
	}
	limit := min(max(c.QueryInt("limit", 50), 1), 200)
	offset := max(c.QueryInt("offset", 0), 0)
	rs, total, err := s.store.ListResponses(c.UserContext(), id, userID(c), limit, offset)
	if err != nil {
		return err
	}
	return c.JSON(fiber.Map{"responses": rs, "total": total})
}

func (s *Server) summary(c *fiber.Ctx) error {
	id, err := formID(c)
	if err != nil {
		return err
	}
	stats, err := s.store.Summary(c.UserContext(), id, userID(c))
	if err != nil {
		return err
	}
	return c.JSON(fiber.Map{"stats": stats})
}

// ---------- publik ----------

func (s *Server) getPublicForm(c *fiber.Ctx) error {
	p, err := s.store.GetPublished(c.UserContext(), c.Params("slug"))
	if err != nil {
		return err
	}
	// Kunci jawaban quiz tidak boleh sampai ke browser responden.
	for si := range p.Schema.Sections {
		for ii := range p.Schema.Sections[si].Items {
			p.Schema.Sections[si].Items[ii].Quiz = nil
		}
	}
	c.Set("Cache-Control", "public, max-age=30, stale-while-revalidate=300")
	return c.JSON(publicFormResp{PublicForm: p, CaptchaSiteKey: s.cfg.TurnstileSiteKey})
}

type publicFormResp struct {
	*store.PublicForm
	CaptchaSiteKey string `json:"captchaSiteKey,omitempty"`
}

const maxAnswers = 500

type submitReq struct {
	VersionID    string             `json:"versionId"`
	CaptchaToken string             `json:"captchaToken"`
	Email        string             `json:"email"`
	Answers      formschema.Answers `json:"answers"`
}

func (s *Server) submitResponse(c *fiber.Ctx) error {
	var req submitReq
	if err := c.BodyParser(&req); err != nil {
		return fiber.NewError(fiber.StatusBadRequest, "body tidak valid")
	}
	p, err := s.store.GetPublished(c.UserContext(), c.Params("slug"))
	if err != nil {
		return err
	}
	if !p.Settings.AcceptingResponses {
		return fiber.NewError(fiber.StatusForbidden, "form ini tidak lagi menerima respons")
	}
	if req.VersionID != "" && req.VersionID != p.VersionID {
		return fiber.NewError(fiber.StatusConflict, "form telah diperbarui, muat ulang halaman")
	}
	if len(req.Answers) > maxAnswers {
		return fiber.NewError(fiber.StatusBadRequest, "jawaban terlalu banyak")
	}
	if err := s.verifyCaptcha(c, req.CaptchaToken); err != nil {
		return err
	}

	var respondent, email *string
	if uid := userID(c); uid != "" {
		respondent = &uid
	}
	if p.Settings.LimitOneResponse && respondent == nil {
		return fiber.NewError(fiber.StatusUnauthorized, "login diperlukan untuk mengisi form ini")
	}
	if !p.Settings.LimitOneResponse {
		respondent = nil // jangan kunci unique index bila tidak diminta
	}
	if p.Settings.CollectEmail {
		e, _ := c.Locals("email").(string)
		if e == "" {
			e = strings.TrimSpace(req.Email)
		}
		if !strings.Contains(e, "@") {
			return validationError(c, formschema.Localize(formschema.FieldErrors{"_email": "Email wajib diisi"}, p.Settings.Language))
		}
		email = &e
	}

	res, errs := formschema.ValidateSubmission(p.Schema, req.Answers)
	if errs != nil {
		return validationError(c, formschema.Localize(errs, p.Settings.Language))
	}
	files, errs, err := s.checkResponseFiles(c, p, res.Answers)
	if err != nil {
		return err
	}
	if errs != nil {
		return validationError(c, formschema.Localize(errs, p.Settings.Language))
	}
	id, token, err := s.store.InsertResponse(c.UserContext(), p, store.NewResponse{
		RespondentID: respondent, Email: email, Result: res, IsQuiz: p.Settings.IsQuiz, Files: files,
	})
	if err != nil {
		return err
	}
	s.afterSubmit(c.UserContext(), p, id)
	observe.ResponsesSubmitted.WithLabelValues("new").Inc()
	out := submitResult(p, id, res)
	if p.Settings.AllowEditAfterSubmit {
		out["editToken"] = token
	}
	return c.Status(fiber.StatusCreated).JSON(out)
}

// ---------- error ----------

func validationError(c *fiber.Ctx, errs formschema.FieldErrors) error {
	return c.Status(fiber.StatusUnprocessableEntity).JSON(fiber.Map{"error": "validasi gagal", "fields": errs})
}

func (s *Server) errorHandler(c *fiber.Ctx, err error) error {
	code, msg := fiber.StatusInternalServerError, "terjadi kesalahan"
	var fe *fiber.Error
	switch {
	case errors.As(err, &fe):
		code, msg = fe.Code, fe.Message
	case errors.Is(err, store.ErrNotFound):
		code, msg = fiber.StatusNotFound, "tidak ditemukan"
	case errors.Is(err, store.ErrForbidden):
		code, msg = fiber.StatusForbidden, "akses ditolak"
	case errors.Is(err, store.ErrConflict):
		code, msg = fiber.StatusConflict, "form diubah di tempat lain, muat ulang"
	case errors.Is(err, errCaptcha):
		code, msg = fiber.StatusForbidden, "Verifikasi anti-spam gagal. Coba lagi."
		return c.Status(code).JSON(fiber.Map{"error": msg, "captcha": true})
	case errors.Is(err, store.ErrAlreadyResponded):
		code, msg = fiber.StatusConflict, "Anda sudah mengisi form ini"
	case errors.Is(err, store.ErrInvalid):
		code, msg = fiber.StatusBadRequest, "permintaan tidak valid"
	case errors.Is(err, store.ErrBadToken):
		code, msg = fiber.StatusForbidden, "Link edit respons tidak valid"
	case errors.As(err, new(*store.GradeError)):
		var ge *store.GradeError
		errors.As(err, &ge)
		return validationError(c, formschema.FieldErrors{ge.QuestionID: ge.Msg})
	default:
		rid, _ := c.Locals("requestid").(string)
		slog.Error("request failed", "path", c.Path(), "err", err, "rid", rid)
		observe.CaptureError(err, map[string]string{"route": c.Route().Path, "method": c.Method(), "request_id": rid})
	}
	return c.Status(code).JSON(fiber.Map{"error": msg})
}
