package store

import (
	"context"
	"errors"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/jackc/pgx/v5"
)

// Folder pribadi milik satu pengguna. FormCount hanya menghitung form yang masih bisa diakses.
type Folder struct {
	ID        string    `json:"id"`
	Name      string    `json:"name"`
	FormCount int       `json:"formCount"`
	UpdatedAt time.Time `json:"updatedAt"`
}

// accessibleForm adalah syarat SQL "form f tidak dihapus dan bisa diakses user $1".
const accessibleForm = `f.deleted_at IS NULL
	AND (f.owner_id = $1 OR EXISTS (SELECT 1 FROM form_permissions p WHERE p.form_id = f.id AND p.user_id = $1))`

func folderName(name string) (string, error) {
	name = strings.TrimSpace(name)
	if name == "" || utf8.RuneCountInString(name) > 100 {
		return "", ErrInvalid
	}
	return name, nil
}

func (s *Store) ListFolders(ctx context.Context, userID string) ([]Folder, error) {
	rows, err := s.db.Query(ctx, `
		SELECT d.id, d.name, d.updated_at,
		       (SELECT count(*) FROM form_placements fp JOIN forms f ON f.id = fp.form_id
		        WHERE fp.folder_id = d.id AND fp.user_id = $1 AND `+accessibleForm+`)
		FROM folders d WHERE d.owner_id = $1
		ORDER BY lower(d.name), d.created_at`, userID)
	if err != nil {
		return nil, err
	}
	out := []Folder{}
	for rows.Next() {
		var f Folder
		if err := rows.Scan(&f.ID, &f.Name, &f.UpdatedAt, &f.FormCount); err != nil {
			return nil, err
		}
		out = append(out, f)
	}
	return out, rows.Err()
}

func (s *Store) CreateFolder(ctx context.Context, userID, name string) (*Folder, error) {
	name, err := folderName(name)
	if err != nil {
		return nil, err
	}
	f := Folder{Name: name}
	err = s.db.QueryRow(ctx, `INSERT INTO folders (owner_id, name) VALUES ($1, $2) RETURNING id, updated_at`,
		userID, name).Scan(&f.ID, &f.UpdatedAt)
	return &f, err
}

func (s *Store) RenameFolder(ctx context.Context, userID, id, name string) error {
	name, err := folderName(name)
	if err != nil {
		return err
	}
	tag, err := s.db.Exec(ctx, `UPDATE folders SET name = $3, updated_at = now() WHERE id = $2 AND owner_id = $1`, userID, id, name)
	if err == nil && tag.RowsAffected() == 0 {
		return ErrNotFound
	}
	return err
}

// DeleteFolder menghapus folder; form di dalamnya kembali ke "Formulir saya" (tidak ikut terhapus).
func (s *Store) DeleteFolder(ctx context.Context, userID, id string) error {
	tag, err := s.db.Exec(ctx, `DELETE FROM folders WHERE id = $2 AND owner_id = $1`, userID, id)
	if err == nil && tag.RowsAffected() == 0 {
		return ErrNotFound
	}
	return err
}

// MoveForm menaruh form (milik sendiri atau dibagikan) ke folder milik user; folderID nil
// mengeluarkannya dari folder.
func (s *Store) MoveForm(ctx context.Context, userID, formID string, folderID *string) error {
	if _, err := s.role(ctx, nil, formID, userID); err != nil {
		return err
	}
	if folderID == nil {
		_, err := s.db.Exec(ctx, `DELETE FROM form_placements WHERE user_id = $1 AND form_id = $2`, userID, formID)
		return err
	}
	tag, err := s.db.Exec(ctx, `
		INSERT INTO form_placements (user_id, form_id, folder_id)
		SELECT $1, $2, d.id FROM folders d WHERE d.id = $3 AND d.owner_id = $1
		ON CONFLICT (user_id, form_id) DO UPDATE SET folder_id = EXCLUDED.folder_id`, userID, formID, *folderID)
	if err != nil {
		return err
	}
	if tag.RowsAffected() == 0 {
		return ErrNotFound // folder bukan milik user
	}
	_, err = s.db.Exec(ctx, `UPDATE folders SET updated_at = now() WHERE id = $1`, *folderID)
	return err
}

// OwnsFolder: ErrNotFound bila folder tidak ada atau bukan milik user.
func (s *Store) OwnsFolder(ctx context.Context, userID, folderID string) error {
	var ok bool
	err := s.db.QueryRow(ctx, `SELECT true FROM folders WHERE id = $1 AND owner_id = $2`, folderID, userID).Scan(&ok)
	if errors.Is(err, pgx.ErrNoRows) {
		return ErrNotFound
	}
	return err
}
