package httpapi

import (
	"log/slog"

	"github.com/gofiber/fiber/v2"

	"github.com/azfirazka/formbuilder/api/internal/jobs"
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
	// Hari penuh agar UI bisa menampilkan "dihapus permanen setelah N hari".
	return c.JSON(fiber.Map{"forms": forms, "retentionDays": int(s.cfg.TrashRetention.Hours() / 24)})
}

// purgeForm: DELETE /forms/:id/permanent menghapus permanen formulir di Sampah (hanya pemilik),
// termasuk respons dan file di storage. Tidak bisa dibatalkan.
func (s *Server) purgeForm(c *fiber.Ctx) error {
	id, err := formID(c)
	if err != nil {
		return err
	}
	if err := s.store.PurgeForm(c.UserContext(), id, userID(c)); err != nil {
		return err
	}
	jobs.RemoveFormFiles(c.UserContext(), s.blob, []string{id})
	return c.SendStatus(fiber.StatusNoContent)
}

// emptyTrash: DELETE /forms/trash menghapus permanen semua formulir di Sampah milik pengguna.
func (s *Server) emptyTrash(c *fiber.Ctx) error {
	ids, err := s.store.EmptyTrash(c.UserContext(), userID(c))
	jobs.RemoveFormFiles(c.UserContext(), s.blob, ids) // yang sudah terhapus tetap dibersihkan
	if err != nil {
		return err
	}
	return c.JSON(fiber.Map{"deleted": len(ids)})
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
