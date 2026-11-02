package httpapi

import (
	"github.com/gofiber/fiber/v2"

	"github.com/azfirazka/formbuilder/api/internal/store"
)

func folderID(c *fiber.Ctx) (string, error) {
	id := c.Params("folder")
	if !uuidRe.MatchString(id) {
		return "", store.ErrNotFound
	}
	return id, nil
}

type folderReq struct {
	Name string `json:"name"`
}

func (s *Server) listFolders(c *fiber.Ctx) error {
	folders, err := s.store.ListFolders(c.UserContext(), userID(c))
	if err != nil {
		return err
	}
	return c.JSON(fiber.Map{"folders": folders})
}

func (s *Server) createFolder(c *fiber.Ctx) error {
	var r folderReq
	if err := c.BodyParser(&r); err != nil {
		return fiber.NewError(fiber.StatusBadRequest, "body tidak valid")
	}
	f, err := s.store.CreateFolder(c.UserContext(), userID(c), r.Name)
	if err != nil {
		return err
	}
	return c.Status(fiber.StatusCreated).JSON(f)
}

func (s *Server) renameFolder(c *fiber.Ctx) error {
	id, err := folderID(c)
	if err != nil {
		return err
	}
	var r folderReq
	if err := c.BodyParser(&r); err != nil {
		return fiber.NewError(fiber.StatusBadRequest, "body tidak valid")
	}
	if err := s.store.RenameFolder(c.UserContext(), userID(c), id, r.Name); err != nil {
		return err
	}
	return c.SendStatus(fiber.StatusNoContent)
}

func (s *Server) deleteFolder(c *fiber.Ctx) error {
	id, err := folderID(c)
	if err != nil {
		return err
	}
	if err := s.store.DeleteFolder(c.UserContext(), userID(c), id); err != nil {
		return err
	}
	return c.SendStatus(fiber.StatusNoContent)
}

// moveForm: body {"folderId": "<uuid>"} atau {"folderId": null} untuk mengeluarkan dari folder.
func (s *Server) moveForm(c *fiber.Ctx) error {
	id, err := formID(c)
	if err != nil {
		return err
	}
	var r struct {
		FolderID *string `json:"folderId"`
	}
	if err := c.BodyParser(&r); err != nil {
		return fiber.NewError(fiber.StatusBadRequest, "body tidak valid")
	}
	if r.FolderID != nil && !uuidRe.MatchString(*r.FolderID) {
		return store.ErrNotFound
	}
	if err := s.store.MoveForm(c.UserContext(), userID(c), id, r.FolderID); err != nil {
		return err
	}
	return c.SendStatus(fiber.StatusNoContent)
}
