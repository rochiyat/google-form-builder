package httpapi

import (
	"context"
	"log/slog"
	"regexp"
	"strings"

	"github.com/gofiber/fiber/v2"

	"github.com/azfirazka/formbuilder/api/internal/store"
)

// afterSubmit mengantre pekerjaan lanjutan. Respons sudah tersimpan, jadi kegagalan di sini
// tidak menggagalkan submit: tanpa antrean, ringkasan dihitung langsung (idempoten).
func (s *Server) afterSubmit(ctx context.Context, p *store.PublicForm, responseID string) {
	if s.jobs != nil {
		err := s.jobs.ResponseSubmitted(ctx, p.FormID, responseID, p.Settings.NotifyOnResponse)
		if err == nil {
			return
		}
		slog.Warn("antre tugas respons gagal, agregasi langsung", "err", err, "response", responseID)
	}
	if err := s.store.Aggregate(ctx, responseID); err != nil {
		slog.Error("agregasi ringkasan gagal", "err", err, "response", responseID)
	}
}

func exportID(c *fiber.Ctx) (string, error) {
	id := c.Params("export")
	if !uuidRe.MatchString(id) {
		return "", store.ErrNotFound
	}
	return id, nil
}

func (s *Server) createExport(c *fiber.Ctx) error {
	if s.jobs == nil || s.blob == nil {
		return fiber.NewError(fiber.StatusServiceUnavailable, "export Excel butuh Redis dan storage di server")
	}
	id, err := formID(c)
	if err != nil {
		return err
	}
	e, err := s.store.CreateExport(c.UserContext(), id, userID(c))
	if err != nil {
		return err
	}
	if err := s.jobs.Export(c.UserContext(), e.ID); err != nil {
		_ = s.store.FailExport(c.UserContext(), e.ID, "gagal masuk antrean")
		return err
	}
	return c.Status(fiber.StatusAccepted).JSON(e)
}

func (s *Server) getExport(c *fiber.Ctx) error {
	id, err := formID(c)
	if err != nil {
		return err
	}
	eid, err := exportID(c)
	if err != nil {
		return err
	}
	e, err := s.store.GetExport(c.UserContext(), id, eid, userID(c))
	if err != nil {
		return err
	}
	c.Set("Cache-Control", "no-store")
	return c.JSON(e)
}

var unsafeTitle = regexp.MustCompile(`[^\p{L}\p{N} _.-]+`)

func (s *Server) downloadExport(c *fiber.Ctx) error {
	if err := s.requireBlob(); err != nil {
		return err
	}
	id, err := formID(c)
	if err != nil {
		return err
	}
	eid, err := exportID(c)
	if err != nil {
		return err
	}
	e, err := s.store.GetExport(c.UserContext(), id, eid, userID(c))
	if err != nil {
		return err
	}
	if e.Status != "done" || e.Key == nil {
		return fiber.NewError(fiber.StatusConflict, "export belum selesai")
	}
	f, err := s.store.GetForm(c.UserContext(), id, userID(c))
	if err != nil {
		return err
	}
	name := strings.TrimSpace(unsafeTitle.ReplaceAllString(f.Title, ""))
	if name == "" {
		name = "respons"
	}
	u, err := s.blob.PresignGet(c.UserContext(), *e.Key, name+" (respons).xlsx", true, downloadLinkTTL)
	if err != nil {
		return err
	}
	c.Set("Cache-Control", "private, no-store")
	return c.Redirect(u, fiber.StatusFound)
}
