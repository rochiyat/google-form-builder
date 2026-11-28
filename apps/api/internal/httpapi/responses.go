package httpapi

import (
	"log/slog"

	"github.com/gofiber/fiber/v2"

	"github.com/azfirazka/formbuilder/api/internal/formschema"
	"github.com/azfirazka/formbuilder/api/internal/observe"
	"github.com/azfirazka/formbuilder/api/internal/store"
)

// submitResult adalah balasan untuk responden setelah submit/edit. Skor kuis hanya
// disertakan bila nilai dirilis langsung; mode manual menunggu tinjauan pemilik.
func submitResult(p *store.PublicForm, id string, res formschema.Result) fiber.Map {
	out := fiber.Map{"id": id, "message": p.Settings.ConfirmationMessage}
	if p.Settings.IsQuiz {
		if p.Settings.ReleaseScore == "manual" {
			out["scorePending"] = true
		} else {
			out["score"], out["maxScore"] = res.Score, res.MaxScore
		}
	}
	return out
}

func responseID(c *fiber.Ctx) (string, error) {
	id := c.Params("response")
	if !uuidRe.MatchString(id) {
		return "", store.ErrNotFound
	}
	return id, nil
}

// editableForm memuat form publik yang mengizinkan edit respons.
func (s *Server) editableForm(c *fiber.Ctx) (*store.PublicForm, string, error) {
	rid, err := responseID(c)
	if err != nil {
		return nil, "", err
	}
	p, err := s.store.GetPublished(c.UserContext(), c.Params("slug"))
	if err != nil {
		return nil, "", err
	}
	if !p.Settings.AllowEditAfterSubmit {
		return nil, "", fiber.NewError(fiber.StatusForbidden, "formulir ini tidak mengizinkan edit respons")
	}
	if !p.Settings.AcceptingResponses {
		return nil, "", fiber.NewError(fiber.StatusForbidden, "form ini tidak lagi menerima respons")
	}
	return p, rid, nil
}

type tokenReq struct {
	Token string `json:"token"`
}

// loadResponseForEdit: token dikirim di body (bukan URL) agar tidak tercatat di log/Referer.
func (s *Server) loadResponseForEdit(c *fiber.Ctx) error {
	p, rid, err := s.editableForm(c)
	if err != nil {
		return err
	}
	var req tokenReq
	if err := c.BodyParser(&req); err != nil || req.Token == "" {
		return store.ErrBadToken
	}
	answers, err := s.store.ResponseForEdit(c.UserContext(), p.FormID, rid, req.Token)
	if err != nil {
		return err
	}
	c.Set("Cache-Control", "no-store")
	return c.JSON(fiber.Map{"answers": answers})
}

type updateReq struct {
	Token     string             `json:"token"`
	VersionID string             `json:"versionId"`
	Answers   formschema.Answers `json:"answers"`
}

func (s *Server) updateResponse(c *fiber.Ctx) error {
	p, rid, err := s.editableForm(c)
	if err != nil {
		return err
	}
	var req updateReq
	if err := c.BodyParser(&req); err != nil {
		return fiber.NewError(fiber.StatusBadRequest, "body tidak valid")
	}
	if req.Token == "" {
		return store.ErrBadToken
	}
	if req.VersionID != "" && req.VersionID != p.VersionID {
		return fiber.NewError(fiber.StatusConflict, "form telah diperbarui, muat ulang halaman")
	}
	if len(req.Answers) > maxAnswers {
		return fiber.NewError(fiber.StatusBadRequest, "jawaban terlalu banyak")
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
	err = s.store.UpdateResponse(c.UserContext(), p, rid, req.Token, store.NewResponse{
		Result: res, IsQuiz: p.Settings.IsQuiz, Files: files,
	})
	if err != nil {
		return err
	}
	observe.ResponsesSubmitted.WithLabelValues("edit").Inc()
	s.afterSubmit(c.UserContext(), p, rid)
	return c.JSON(submitResult(p, rid, res))
}

type gradesReq struct {
	Grades map[string]int `json:"grades"`
}

func (s *Server) setGrades(c *fiber.Ctx) error {
	id, err := formID(c)
	if err != nil {
		return err
	}
	rid, err := responseID(c)
	if err != nil {
		return err
	}
	var req gradesReq
	if err := c.BodyParser(&req); err != nil {
		return fiber.NewError(fiber.StatusBadRequest, "body tidak valid")
	}
	score, err := s.store.SetGrades(c.UserContext(), id, rid, userID(c), req.Grades)
	if err != nil {
		return err
	}
	return c.JSON(fiber.Map{"score": score})
}

type releaseReq struct {
	ResponseIDs []string `json:"responseIds"` // kosong = semua respons
}

func (s *Server) releaseScores(c *fiber.Ctx) error {
	if s.jobs == nil {
		return fiber.NewError(fiber.StatusServiceUnavailable, "rilis nilai butuh worker (Redis) untuk mengirim email")
	}
	id, err := formID(c)
	if err != nil {
		return err
	}
	var req releaseReq
	if err := c.BodyParser(&req); err != nil {
		return fiber.NewError(fiber.StatusBadRequest, "body tidak valid")
	}
	for _, rid := range req.ResponseIDs {
		if !uuidRe.MatchString(rid) {
			return fiber.NewError(fiber.StatusBadRequest, "ID respons tidak valid")
		}
	}
	ids, err := s.store.ReleaseScores(c.UserContext(), id, userID(c), req.ResponseIDs)
	if err != nil {
		return err
	}
	for _, rid := range ids {
		if err := s.jobs.ScoreReleased(c.UserContext(), rid); err != nil {
			slog.Error("antre email nilai gagal", "err", err, "response", rid)
		}
	}
	return c.JSON(fiber.Map{"released": len(ids)})
}

// deleteResponses: DELETE /forms/:id/responses/:response menghapus satu respons;
// DELETE /forms/:id/responses (tanpa ID) menghapus semua respons formulir. Hanya pemilik dan Editor.
func (s *Server) deleteResponses(c *fiber.Ctx) error {
	id, err := formID(c)
	if err != nil {
		return err
	}
	var ids []string
	if c.Params("response") != "" {
		rid, err := responseID(c)
		if err != nil {
			return err
		}
		ids = []string{rid}
	}
	n, files, err := s.store.DeleteResponses(c.UserContext(), id, userID(c), ids)
	if err != nil {
		return err
	}
	if len(ids) == 1 && n == 0 {
		return store.ErrNotFound
	}
	// Respons sudah terhapus; file yang gagal dihapus hanya tercatat di log (tidak ada lagi yang merujuknya).
	if s.blob != nil && len(files) > 0 {
		if err := s.blob.Remove(c.UserContext(), files); err != nil {
			slog.Error("hapus file respons gagal", "err", err, "form", id, "files", len(files))
		}
	}
	return c.JSON(fiber.Map{"deleted": n})
}
