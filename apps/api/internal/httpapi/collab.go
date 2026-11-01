package httpapi

import (
	"crypto/subtle"
	"encoding/json"

	"github.com/gofiber/fiber/v2"

	"github.com/azfirazka/formbuilder/api/internal/formschema"
	"github.com/azfirazka/formbuilder/api/internal/store"
)

// Endpoint internal untuk layanan collab (Hocuspocus). Tidak berada di bawah /api sehingga
// tidak diteruskan Caddy ke internet; tetap dijaga rahasia bersama COLLAB_SECRET.
func (s *Server) requireCollabSecret(c *fiber.Ctx) error {
	got := c.Get("X-Collab-Secret")
	if s.cfg.CollabSecret == "" || subtle.ConstantTimeCompare([]byte(got), []byte(s.cfg.CollabSecret)) != 1 {
		return fiber.ErrNotFound
	}
	return c.Next()
}

func (s *Server) collabLoad(c *fiber.Ctx) error {
	id, err := formID(c)
	if err != nil {
		return err
	}
	d, err := s.store.CollabLoad(c.UserContext(), id)
	if err != nil {
		return err
	}
	return c.JSON(d)
}

type collabSaveReq struct {
	Epoch       int                 `json:"epoch"`
	Title       string              `json:"title"`
	Description string              `json:"description"`
	Schema      formschema.Form     `json:"schema"`
	Settings    formschema.Settings `json:"settings"`
	Theme       json.RawMessage     `json:"theme"`
	State       []byte              `json:"state"` // base64 di JSON
}

func (s *Server) collabSave(c *fiber.Ctx) error {
	id, err := formID(c)
	if err != nil {
		return err
	}
	var r collabSaveReq
	if err := c.BodyParser(&r); err != nil || len(r.State) == 0 {
		return fiber.NewError(fiber.StatusBadRequest, "body tidak valid")
	}
	if errs := formschema.ValidateForm(r.Schema); errs != nil {
		return validationError(c, errs)
	}
	rev, err := s.store.CollabSave(c.UserContext(), id, r.Epoch, store.DraftUpdate{
		Title: &r.Title, Description: &r.Description, Schema: &r.Schema, Settings: &r.Settings, Theme: r.Theme,
	}, r.State)
	if err != nil {
		return err
	}
	return c.JSON(fiber.Map{"revision": rev})
}
