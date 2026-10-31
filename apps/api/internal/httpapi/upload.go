package httpapi

import (
	"errors"
	"fmt"
	"mime"
	"path"
	"regexp"
	"strings"
	"time"

	"github.com/gofiber/fiber/v2"

	"github.com/azfirazka/formbuilder/api/internal/blob"
	"github.com/azfirazka/formbuilder/api/internal/formschema"
	"github.com/azfirazka/formbuilder/api/internal/store"
)

const (
	maxAssetBytes     = 5 << 20 // header & gambar item
	defaultFileMb     = 10
	maxFileMb         = 100
	assetLinkTTL      = time.Hour
	downloadLinkTTL   = 5 * time.Minute
	responseKeyPrefix = "responses/"
	assetKeyPrefix    = "forms/"
	assetURLBase      = "/api/public/assets/"
)

var (
	imageExt   = map[string]string{"image/png": ".png", "image/jpeg": ".jpg", "image/gif": ".gif", "image/webp": ".webp"}
	assetName  = regexp.MustCompile(`^[a-zA-Z0-9]{24}\.(png|jpg|gif|webp)$`)
	unsafeName = regexp.MustCompile(`[^\p{L}\p{N}._ -]+`)
)

type uploadReq struct {
	QuestionID  string `json:"questionId"`
	FileName    string `json:"fileName"`
	ContentType string `json:"contentType"`
	Size        int64  `json:"size"`
}

type uploadResp struct {
	UploadURL   string `json:"uploadUrl"`
	ContentType string `json:"contentType"`
	Key         string `json:"key"`
	FileURL     string `json:"fileUrl,omitempty"`
}

func (s *Server) requireBlob() error {
	if s.blob == nil {
		return fiber.NewError(fiber.StatusServiceUnavailable, "upload file belum dikonfigurasi di server")
	}
	return nil
}

// createAsset: editor mengunggah gambar header atau gambar item. Gambar ini publik.
func (s *Server) createAsset(c *fiber.Ctx) error {
	if err := s.requireBlob(); err != nil {
		return err
	}
	id, err := formID(c)
	if err != nil {
		return err
	}
	if err := s.store.Access(c.UserContext(), id, userID(c), true); err != nil {
		return err
	}
	var req uploadReq
	if err := c.BodyParser(&req); err != nil {
		return fiber.NewError(fiber.StatusBadRequest, "body tidak valid")
	}
	ext, ok := imageExt[req.ContentType]
	if !ok {
		return fiber.NewError(fiber.StatusBadRequest, "gunakan gambar PNG, JPG, GIF, atau WebP")
	}
	if req.Size <= 0 || req.Size > maxAssetBytes {
		return fiber.NewError(fiber.StatusBadRequest, "ukuran gambar maksimal 5 MB")
	}
	name := store.RandString(24) + ext
	key := assetKeyPrefix + id + "/assets/" + name
	u, err := s.blob.PresignPut(c.UserContext(), key, req.ContentType, req.Size)
	if err != nil {
		return err
	}
	return c.JSON(uploadResp{UploadURL: u, ContentType: req.ContentType, Key: key, FileURL: assetURLBase + id + "/" + name})
}

// serveAsset mengalihkan ke URL bertanda tangan agar bucket tetap privat.
func (s *Server) serveAsset(c *fiber.Ctx) error {
	if err := s.requireBlob(); err != nil {
		return err
	}
	form, name := c.Params("form"), c.Params("name")
	if !uuidRe.MatchString(form) || !assetName.MatchString(name) {
		return store.ErrNotFound
	}
	u, err := s.blob.PresignGet(c.UserContext(), assetKeyPrefix+form+"/assets/"+name, "", false, assetLinkTTL)
	if err != nil {
		return err
	}
	// Cache lebih pendek dari umur tanda tangan agar browser tidak memakai URL kedaluwarsa.
	c.Set("Cache-Control", "public, max-age=1800")
	return c.Redirect(u, fiber.StatusFound)
}

// createUpload: responden mengunggah file untuk pertanyaan "Upload file".
func (s *Server) createUpload(c *fiber.Ctx) error {
	if err := s.requireBlob(); err != nil {
		return err
	}
	var req uploadReq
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
	it := findItem(p.Schema, req.QuestionID)
	if it == nil || it.Type != formschema.FileUpload {
		return fiber.NewError(fiber.StatusBadRequest, "pertanyaan tidak menerima file")
	}
	name := cleanFileName(req.FileName)
	ct := strings.ToLower(strings.TrimSpace(req.ContentType))
	if ct == "" {
		ct = "application/octet-stream"
	}
	if _, _, err := mime.ParseMediaType(ct); err != nil {
		return fiber.NewError(fiber.StatusBadRequest, "tipe file tidak valid")
	}
	if !accepts(it.File, name, ct) {
		return fiber.NewError(fiber.StatusBadRequest, "tipe file ini tidak diizinkan")
	}
	limit := maxFileBytes(it.File)
	if req.Size <= 0 || req.Size > limit {
		return fiber.NewError(fiber.StatusBadRequest, fmt.Sprintf("ukuran file maksimal %d MB", limit>>20))
	}
	key := responseKeyPrefix + p.FormID + "/" + store.RandString(24) + "/" + name
	u, err := s.blob.PresignPut(c.UserContext(), key, ct, req.Size)
	if err != nil {
		return err
	}
	return c.JSON(uploadResp{UploadURL: u, ContentType: ct, Key: key})
}

// checkResponseFiles memastikan setiap file jawaban benar-benar terunggah ke folder form ini.
func (s *Server) checkResponseFiles(c *fiber.Ctx, p *store.PublicForm, answers formschema.Answers) ([]store.File, formschema.FieldErrors, error) {
	var files []store.File
	errs := formschema.FieldErrors{}
	prefix := responseKeyPrefix + p.FormID + "/"
	for qid, a := range answers {
		if len(a.Files) == 0 {
			continue
		}
		if s.blob == nil {
			return nil, nil, s.requireBlob()
		}
		it := findItem(p.Schema, qid)
		if it == nil || it.Type != formschema.FileUpload {
			continue
		}
		for _, key := range a.Files {
			if !strings.HasPrefix(key, prefix) || strings.Contains(key, "..") || strings.Count(key, "/") != 3 {
				errs[qid] = "File tidak valid, unggah ulang"
				break
			}
			info, err := s.blob.Stat(c.UserContext(), key)
			if errors.Is(err, blob.ErrNotFound) {
				errs[qid] = "File belum selesai diunggah, unggah ulang"
				break
			}
			if err != nil {
				return nil, nil, err
			}
			if info.Size > maxFileBytes(it.File) {
				errs[qid] = "File terlalu besar"
				break
			}
			files = append(files, store.File{QuestionID: qid, Key: key, Size: info.Size, Mime: info.ContentType})
		}
	}
	if len(errs) > 0 {
		return nil, errs, nil
	}
	return files, nil, nil
}

// downloadFile: pemilik/kolaborator form mengunduh file jawaban.
func (s *Server) downloadFile(c *fiber.Ctx) error {
	if err := s.requireBlob(); err != nil {
		return err
	}
	id, err := formID(c)
	if err != nil {
		return err
	}
	if err := s.store.Access(c.UserContext(), id, userID(c), false); err != nil {
		return err
	}
	key := c.Query("key")
	if !strings.HasPrefix(key, responseKeyPrefix+id+"/") || strings.Contains(key, "..") {
		return store.ErrNotFound
	}
	u, err := s.blob.PresignGet(c.UserContext(), key, path.Base(key), true, downloadLinkTTL)
	if err != nil {
		return err
	}
	c.Set("Cache-Control", "private, no-store")
	return c.Redirect(u, fiber.StatusFound)
}

func findItem(f formschema.Form, id string) *formschema.Item {
	for si := range f.Sections {
		for ii := range f.Sections[si].Items {
			if f.Sections[si].Items[ii].ID == id {
				return &f.Sections[si].Items[ii]
			}
		}
	}
	return nil
}

func maxFileBytes(r *formschema.FileRules) int64 {
	mb := defaultFileMb
	if r != nil && r.MaxSizeMb > 0 {
		mb = min(r.MaxSizeMb, maxFileMb)
	}
	return int64(mb) << 20
}

// accepts mencocokkan file dengan daftar Accept: ".pdf", "image/*", atau "application/pdf".
func accepts(r *formschema.FileRules, name, contentType string) bool {
	if r == nil || len(r.Accept) == 0 {
		return true
	}
	ext := strings.ToLower(path.Ext(name))
	for _, a := range r.Accept {
		a = strings.ToLower(strings.TrimSpace(a))
		switch {
		case strings.HasPrefix(a, "."):
			if ext == a {
				return true
			}
		case strings.HasSuffix(a, "/*"):
			if strings.HasPrefix(contentType, strings.TrimSuffix(a, "*")) {
				return true
			}
		case a == contentType:
			return true
		}
	}
	return false
}

// cleanFileName menjaga nama asli agar mudah dikenali, tapi aman sebagai bagian key.
func cleanFileName(name string) string {
	name = path.Base(strings.ReplaceAll(name, "\\", "/"))
	name = strings.TrimSpace(unsafeName.ReplaceAllString(name, "_"))
	name = strings.TrimLeft(name, ".")
	if r := []rune(name); len(r) > 120 {
		ext := []rune(path.Ext(name))
		name = string(r[:120-len(ext)]) + string(ext)
	}
	if name == "" || name == "/" {
		name = "file"
	}
	return name
}
