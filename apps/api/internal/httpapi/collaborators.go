package httpapi

import (
	"log/slog"
	"net/mail"
	"strings"

	"github.com/gofiber/fiber/v2"

	"github.com/azfirazka/formbuilder/api/internal/store"
)

func (s *Server) listCollaborators(c *fiber.Ctx) error {
	id, err := formID(c)
	if err != nil {
		return err
	}
	out, err := s.store.ListCollaborators(c.UserContext(), id, userID(c))
	if err != nil {
		return err
	}
	return c.JSON(out)
}

type collaboratorReq struct {
	Email string `json:"email"`
	Role  string `json:"role"`
}

func (s *Server) addCollaborator(c *fiber.Ctx) error {
	id, err := formID(c)
	if err != nil {
		return err
	}
	var req collaboratorReq
	if err := c.BodyParser(&req); err != nil {
		return fiber.NewError(fiber.StatusBadRequest, "body tidak valid")
	}
	addr, err := mail.ParseAddress(strings.TrimSpace(req.Email))
	if err != nil || addr.Name != "" || len(addr.Address) > 254 {
		return fiber.NewError(fiber.StatusBadRequest, "alamat email tidak valid")
	}
	p, added, err := s.store.AddCollaborator(c.UserContext(), id, userID(c), addr.Address, req.Role)
	if err != nil {
		return err
	}
	// Email undangan hanya untuk akses baru, bukan saat peran diubah lewat form ini.
	if added && s.jobs != nil {
		if err := s.jobs.Shared(c.UserContext(), id, p.UserID); err != nil {
			slog.Error("antre email undangan gagal", "err", err, "form", id)
		}
	}
	return c.Status(fiber.StatusCreated).JSON(p)
}

func collaboratorID(c *fiber.Ctx) (string, error) {
	id := c.Params("user")
	if !uuidRe.MatchString(id) {
		return "", store.ErrNotFound
	}
	return id, nil
}

func (s *Server) updateCollaborator(c *fiber.Ctx) error {
	id, err := formID(c)
	if err != nil {
		return err
	}
	uid, err := collaboratorID(c)
	if err != nil {
		return err
	}
	var req collaboratorReq
	if err := c.BodyParser(&req); err != nil {
		return fiber.NewError(fiber.StatusBadRequest, "body tidak valid")
	}
	if err := s.store.SetCollaboratorRole(c.UserContext(), id, userID(c), uid, req.Role); err != nil {
		return err
	}
	return c.SendStatus(fiber.StatusNoContent)
}

func (s *Server) removeCollaborator(c *fiber.Ctx) error {
	id, err := formID(c)
	if err != nil {
		return err
	}
	uid, err := collaboratorID(c)
	if err != nil {
		return err
	}
	if err := s.store.RemoveCollaborator(c.UserContext(), id, userID(c), uid); err != nil {
		return err
	}
	return c.SendStatus(fiber.StatusNoContent)
}
