package store

import (
	"context"
	"encoding/json"
	"errors"

	"github.com/jackc/pgx/v5"

	"github.com/azfirazka/formbuilder/api/internal/formschema"
)

// CollabDoc adalah bahan dokumen Yjs untuk layanan collab: state tersimpan bila masih
// dari epoch yang sama, dan draft JSON untuk membangun dokumen baru bila tidak.
type CollabDoc struct {
	Epoch       int                 `json:"epoch"`
	State       []byte              `json:"state"` // nil = bangun dari draft
	Title       string              `json:"title"`
	Description string              `json:"description"`
	Schema      formschema.Form     `json:"schema"`
	Settings    formschema.Settings `json:"settings"`
	Theme       json.RawMessage     `json:"theme"`
}

func (s *Store) CollabLoad(ctx context.Context, id string) (*CollabDoc, error) {
	var d CollabDoc
	err := s.db.QueryRow(ctx, `
		SELECT f.collab_epoch, c.state, f.title, f.description, f.draft_schema, f.settings, f.theme
		FROM forms f LEFT JOIN form_collab c ON c.form_id = f.id AND c.epoch = f.collab_epoch
		WHERE f.id = $1 AND f.deleted_at IS NULL`, id).Scan(
		&d.Epoch, &d.State, &d.Title, &d.Description, &d.Schema, &d.Settings, &d.Theme)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, ErrNotFound
	}
	return &d, err
}

// CollabSave menyimpan draft hasil dokumen Yjs beserta state-nya dalam satu transaksi.
// ErrConflict bila epoch sudah berganti (draft diubah di luar collab sejak dokumen dimuat).
func (s *Store) CollabSave(ctx context.Context, id string, epoch int, u DraftUpdate, state []byte) (int, error) {
	tx, err := s.db.Begin(ctx)
	if err != nil {
		return 0, err
	}
	defer tx.Rollback(ctx)
	rev, err := writeDraft(ctx, tx, id, u, "collab_epoch = collab_epoch", "deleted_at IS NULL AND collab_epoch = $2", epoch)
	if errors.Is(err, pgx.ErrNoRows) {
		return 0, ErrConflict
	}
	if err != nil {
		return 0, err
	}
	if _, err := tx.Exec(ctx, `
		INSERT INTO form_collab (form_id, epoch, state) VALUES ($1, $2, $3)
		ON CONFLICT (form_id) DO UPDATE SET epoch = EXCLUDED.epoch, state = EXCLUDED.state, updated_at = now()`,
		id, epoch, state); err != nil {
		return 0, err
	}
	return rev, tx.Commit(ctx)
}
