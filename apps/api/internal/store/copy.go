package store

import (
	"context"
	"errors"
	"time"

	"github.com/jackc/pgx/v5"
)

// CopyForm membuat salinan draft formulir milik userID (pemilik, Editor, atau Pelihat formulir asal).
// Yang disalin: judul ("Salinan dari …"), deskripsi, pertanyaan, setelan, dan tema. Respons,
// versi terbit, kolaborator, dan state Yjs tidak ikut; salinan berstatus draft dengan slug baru.
// Bila formulir asal ada di folder milik userID, salinan ditaruh di folder yang sama.
func (s *Store) CopyForm(ctx context.Context, srcID, userID string) (string, error) {
	tx, err := s.db.Begin(ctx)
	if err != nil {
		return "", err
	}
	defer tx.Rollback(ctx)
	if _, err := s.role(ctx, tx, srcID, userID); err != nil {
		return "", err
	}
	var id string
	err = tx.QueryRow(ctx, `
		INSERT INTO forms (owner_id, title, description, slug, draft_schema, settings, theme)
		SELECT $2, left('Salinan dari ' || f.title, 300), f.description, $3, f.draft_schema, f.settings, f.theme
		FROM forms f WHERE f.id = $1
		RETURNING id`, srcID, userID, newSlug()).Scan(&id)
	if err != nil {
		return "", err
	}
	if _, err := tx.Exec(ctx, `
		INSERT INTO form_placements (user_id, form_id, folder_id)
		SELECT user_id, $3, folder_id FROM form_placements WHERE user_id = $1 AND form_id = $2`,
		userID, srcID, id); err != nil {
		return "", err
	}
	return id, tx.Commit(ctx)
}

// RewriteAssetURLs mengganti awalan URL aset (gambar header, item gambar) di draft dan tema,
// dipakai setelah aset formulir asal disalin ke folder aset salinan.
func (s *Store) RewriteAssetURLs(ctx context.Context, formID, from, to string) error {
	_, err := s.db.Exec(ctx, `UPDATE forms SET
		draft_schema = replace(draft_schema::text, $2, $3)::jsonb,
		theme        = replace(theme::text, $2, $3)::jsonb
		WHERE id = $1`, formID, from, to)
	return err
}

// TrashedForm adalah formulir di Sampah milik pemilik.
type TrashedForm struct {
	ID            string    `json:"id"`
	Title         string    `json:"title"`
	Status        string    `json:"status"`
	ResponseCount int       `json:"responseCount"`
	DeletedAt     time.Time `json:"deletedAt"`
}

// ListTrash mengembalikan formulir yang dihapus pemiliknya, terbaru dulu. Kolaborator tidak
// melihat Sampah pemilik, sama seperti mereka tidak bisa menghapus formulir.
func (s *Store) ListTrash(ctx context.Context, userID string) ([]TrashedForm, error) {
	rows, err := s.db.Query(ctx, `
		SELECT f.id, f.title, f.status, (SELECT count(*) FROM responses r WHERE r.form_id = f.id), f.deleted_at
		FROM forms f WHERE f.owner_id = $1 AND f.deleted_at IS NOT NULL
		ORDER BY f.deleted_at DESC LIMIT 200`, userID)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, func(row pgx.CollectableRow) (TrashedForm, error) {
		var f TrashedForm
		err := row.Scan(&f.ID, &f.Title, &f.Status, &f.ResponseCount, &f.DeletedAt)
		return f, err
	})
}

// RestoreForm mengembalikan formulir dari Sampah. Hanya pemilik. Link publik, respons,
// kolaborator, dan penempatan folder kembali seperti sebelum dihapus.
func (s *Store) RestoreForm(ctx context.Context, id, userID string) error {
	var owner string
	err := s.db.QueryRow(ctx, `SELECT owner_id FROM forms WHERE id = $1 AND deleted_at IS NOT NULL`, id).Scan(&owner)
	if errors.Is(err, pgx.ErrNoRows) {
		return ErrNotFound
	}
	if err != nil {
		return err
	}
	if owner != userID {
		return ErrNotFound // jangan bocorkan keberadaan formulir orang lain
	}
	_, err = s.db.Exec(ctx, `UPDATE forms SET deleted_at = NULL, updated_at = now() WHERE id = $1`, id)
	return err
}
