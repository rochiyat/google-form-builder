package store

import (
	"context"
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
