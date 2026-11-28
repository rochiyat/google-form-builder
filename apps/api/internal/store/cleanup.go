package store

import (
	"context"
	"errors"
	"time"

	"github.com/jackc/pgx/v5"
)

// KnownResponseFiles mengembalikan key mana saja yang dirujuk respons (tabel response_files).
func (s *Store) KnownResponseFiles(ctx context.Context, keys []string) (map[string]bool, error) {
	rows, err := s.db.Query(ctx, `SELECT DISTINCT s3_key FROM response_files WHERE s3_key = ANY($1)`, keys)
	if err != nil {
		return nil, err
	}
	known, err := pgx.CollectRows(rows, pgx.RowTo[string])
	if err != nil {
		return nil, err
	}
	out := make(map[string]bool, len(known))
	for _, k := range known {
		out[k] = true
	}
	return out, nil
}

// DeleteOldExports menghapus catatan export yang dibuat sebelum before. File XLSX-nya dibersihkan
// terpisah berdasarkan umur objek di storage.
func (s *Store) DeleteOldExports(ctx context.Context, before time.Time) (int64, error) {
	tag, err := s.db.Exec(ctx, `DELETE FROM exports WHERE created_at < $1`, before)
	return tag.RowsAffected(), err
}

// FormContentText mengembalikan draft dan tema formulir beserta skema dan tema semua versi terbitnya
// sebagai satu teks, untuk memeriksa aset editor mana yang masih dirujuk. exists false bila
// formulir sudah tidak ada (dihapus permanen).
func (s *Store) FormContentText(ctx context.Context, formID string) (text string, exists bool, err error) {
	err = s.db.QueryRow(ctx, `
		SELECT f.draft_schema::text || f.theme::text || coalesce(
			(SELECT string_agg(v.schema::text || v.theme::text, '') FROM form_versions v WHERE v.form_id = f.id), '')
		FROM forms f WHERE f.id = $1`, formID).Scan(&text)
	if errors.Is(err, pgx.ErrNoRows) {
		return "", false, nil
	}
	return text, err == nil, err
}
