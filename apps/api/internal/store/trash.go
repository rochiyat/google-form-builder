package store

import (
	"context"
	"errors"
	"strconv"
	"time"

	"github.com/jackc/pgx/v5"
)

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

// purgeBatch menghapus permanen formulir di Sampah yang cocok dengan cond (paling banyak limit
// baris), beserta respons, versi, statistik, dan kolaboratornya (ON DELETE CASCADE). Baris yang
// sedang dikunci transaksi lain dilewati agar beberapa worker bisa berjalan bersamaan.
// Mengembalikan ID yang terhapus agar pemanggil membersihkan file di storage.
func (s *Store) purgeBatch(ctx context.Context, cond string, limit int, args ...any) ([]string, error) {
	rows, err := s.db.Query(ctx, `DELETE FROM forms WHERE id IN (
		SELECT id FROM forms WHERE deleted_at IS NOT NULL AND `+cond+`
		ORDER BY deleted_at LIMIT `+strconv.Itoa(limit)+` FOR UPDATE SKIP LOCKED)
		RETURNING id`, args...)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, pgx.RowTo[string])
}

// PurgeForm menghapus permanen satu formulir di Sampah. Hanya pemilik.
func (s *Store) PurgeForm(ctx context.Context, id, userID string) error {
	ids, err := s.purgeBatch(ctx, `id = $1 AND owner_id = $2`, 1, id, userID)
	if err != nil {
		return err
	}
	if len(ids) == 0 {
		return ErrNotFound
	}
	return nil
}

// EmptyTrash menghapus permanen semua formulir di Sampah milik userID.
func (s *Store) EmptyTrash(ctx context.Context, userID string) ([]string, error) {
	var all []string
	for {
		ids, err := s.purgeBatch(ctx, `owner_id = $1`, 100, userID)
		if err != nil {
			return all, err
		}
		all = append(all, ids...)
		if len(ids) < 100 {
			return all, nil
		}
	}
}

// PurgeExpiredTrash menghapus permanen paling banyak limit formulir yang masuk Sampah sebelum
// waktu before (dipanggil worker berkala).
func (s *Store) PurgeExpiredTrash(ctx context.Context, before time.Time, limit int) ([]string, error) {
	return s.purgeBatch(ctx, `deleted_at < $1`, limit, before)
}
