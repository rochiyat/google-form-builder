package httpapi

import (
	"log/slog"

	"github.com/gofiber/fiber/v2"
)

// copyForm: POST /forms/:id/copy membuat salinan draft milik pengguna yang meminta.
// Aset (gambar header dan gambar item) disalin ke folder aset salinan agar tidak bergantung
// pada formulir asal; bila penyalinan aset gagal, salinan tetap memakai URL aset asal.
func (s *Server) copyForm(c *fiber.Ctx) error {
	src, err := formID(c)
	if err != nil {
		return err
	}
	ctx := c.UserContext()
	id, err := s.store.CopyForm(ctx, src, userID(c))
	if err != nil {
		return err
	}
	if s.blob != nil {
		n, err := s.blob.CopyPrefix(ctx, assetKeyPrefix+src+"/assets/", assetKeyPrefix+id+"/assets/")
		switch {
		case err != nil:
			slog.Error("salin aset formulir gagal; salinan memakai aset asal", "err", err, "form", src, "copy", id)
		case n > 0:
			if err := s.store.RewriteAssetURLs(ctx, id, assetURLBase+src+"/", assetURLBase+id+"/"); err != nil {
				return err
			}
		}
	}
	return c.Status(fiber.StatusCreated).JSON(fiber.Map{"id": id})
}

func (s *Server) listTrash(c *fiber.Ctx) error {
	forms, err := s.store.ListTrash(c.UserContext(), userID(c))
	if err != nil {
		return err
	}
	return c.JSON(fiber.Map{"forms": forms})
}

func (s *Server) restoreForm(c *fiber.Ctx) error {
	id, err := formID(c)
	if err != nil {
		return err
	}
	if err := s.store.RestoreForm(c.UserContext(), id, userID(c)); err != nil {
		return err
	}
	return c.SendStatus(fiber.StatusNoContent)
}
