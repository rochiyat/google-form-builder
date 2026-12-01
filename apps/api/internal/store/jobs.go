package store

import (
	"context"
	"errors"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/azfirazka/formbuilder/api/internal/formschema"
)

// Digest adalah ringkasan respons yang belum diberitahukan ke pemilik form.
type Digest struct {
	FormID     string
	Title      string
	OwnerEmail string
	Enabled    bool
	Count      int
	Until      time.Time // tandai sampai waktu ini setelah email terkirim
}

func (s *Store) PendingDigest(ctx context.Context, formID string) (*Digest, error) {
	d := Digest{FormID: formID}
	var settings formschema.Settings
	err := s.db.QueryRow(ctx, `
		SELECT f.title, u.email, f.settings, now(),
		       (SELECT count(*) FROM responses r
		         WHERE r.form_id = f.id AND r.submitted_at > COALESCE(f.notified_at, '-infinity'))
		FROM forms f JOIN users u ON u.id = f.owner_id
		WHERE f.id = $1 AND f.deleted_at IS NULL`, formID).Scan(&d.Title, &d.OwnerEmail, &settings, &d.Until, &d.Count)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, ErrNotFound
	}
	if err != nil {
		return nil, err
	}
	d.Enabled = settings.NotifyOnResponse
	return &d, nil
}

func (s *Store) MarkNotified(ctx context.Context, formID string, until time.Time) error {
	_, err := s.db.Exec(ctx, `UPDATE forms SET notified_at = $2 WHERE id = $1`, formID, until)
	return err
}

// ---------- export ----------

type Export struct {
	ID         string     `json:"id"`
	FormID     string     `json:"-"`
	Status     string     `json:"status"` // pending | done | failed
	Key        *string    `json:"-"`
	RowCount   *int       `json:"rowCount"`
	Error      *string    `json:"error"`
	CreatedAt  time.Time  `json:"createdAt"`
	FinishedAt *time.Time `json:"finishedAt"`
}

func (s *Store) CreateExport(ctx context.Context, formID, userID string) (*Export, error) {
	if err := s.Access(ctx, formID, userID, false); err != nil {
		return nil, err
	}
	e := Export{FormID: formID, Status: "pending"}
	err := s.db.QueryRow(ctx, `INSERT INTO exports (form_id, requested_by) VALUES ($1, $2) RETURNING id, created_at`,
		formID, userID).Scan(&e.ID, &e.CreatedAt)
	return &e, err
}

// GetExport mengembalikan export milik form; userID kosong = dipanggil worker (tanpa cek akses).
func (s *Store) GetExport(ctx context.Context, formID, exportID, userID string) (*Export, error) {
	if userID != "" {
		if err := s.Access(ctx, formID, userID, false); err != nil {
			return nil, err
		}
	}
	var e Export
	q := `SELECT id, form_id, status, s3_key, row_count, error, created_at, finished_at FROM exports WHERE id = $1`
	args := []any{exportID}
	if formID != "" {
		q += ` AND form_id = $2`
		args = append(args, formID)
	}
	err := s.db.QueryRow(ctx, q, args...).Scan(&e.ID, &e.FormID, &e.Status, &e.Key, &e.RowCount, &e.Error, &e.CreatedAt, &e.FinishedAt)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, ErrNotFound
	}
	return &e, err
}

func (s *Store) FinishExport(ctx context.Context, id, key string, rows int) error {
	_, err := s.db.Exec(ctx, `UPDATE exports SET status = 'done', s3_key = $2, row_count = $3, error = NULL, finished_at = now()
		WHERE id = $1`, id, key, rows)
	return err
}

func (s *Store) FailExport(ctx context.Context, id, msg string) error {
	_, err := s.db.Exec(ctx, `UPDATE exports SET status = 'failed', error = $2, finished_at = now() WHERE id = $1`, id, msg)
	return err
}

// ExportSource adalah bahan export: kolom dari draft terbaru, label opsi dari versi tiap respons.
type ExportSource struct {
	Title    string
	IsQuiz   bool
	// HasEmail: kolom Email ditampilkan bila setelan "Kumpulkan alamat email" aktif atau ada respons
	// lama yang punya email (setelan bisa dimatikan setelah respons masuk).
	HasEmail bool
	Schema   formschema.Form
	Versions map[string]formschema.Form
}

type ExportRow struct {
	SubmittedAt time.Time
	Email       *string
	Score       *int
	MaxScore    *int
	VersionID   string
	Answers     formschema.Answers
}

func (s *Store) LoadExportSource(ctx context.Context, formID string) (*ExportSource, error) {
	src := ExportSource{Versions: map[string]formschema.Form{}}
	var settings formschema.Settings
	var anyEmail bool
	err := s.db.QueryRow(ctx, `SELECT title, draft_schema, settings,
		EXISTS (SELECT 1 FROM responses WHERE form_id = $1 AND email IS NOT NULL AND email <> '')
		FROM forms WHERE id = $1`, formID).
		Scan(&src.Title, &src.Schema, &settings, &anyEmail)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, ErrNotFound
	}
	if err != nil {
		return nil, err
	}
	src.IsQuiz = settings.IsQuiz
	src.HasEmail = settings.CollectEmail || anyEmail
	rows, err := s.db.Query(ctx, `SELECT id, schema FROM form_versions WHERE form_id = $1`, formID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	for rows.Next() {
		var id string
		var f formschema.Form
		if err := rows.Scan(&id, &f); err != nil {
			return nil, err
		}
		src.Versions[id] = f
	}
	return &src, rows.Err()
}

// EachResponse memanggil fn untuk setiap respons, terlama dulu, tanpa memuat semuanya ke memori.
func (s *Store) EachResponse(ctx context.Context, formID string, fn func(ExportRow) error) error {
	rows, err := s.db.Query(ctx, `SELECT submitted_at, email, score, max_score, version_id, answers
		FROM responses WHERE form_id = $1 ORDER BY submitted_at`, formID)
	if err != nil {
		return err
	}
	defer rows.Close()
	for rows.Next() {
		var r ExportRow
		if err := rows.Scan(&r.SubmittedAt, &r.Email, &r.Score, &r.MaxScore, &r.VersionID, &r.Answers); err != nil {
			return err
		}
		if err := fn(r); err != nil {
			return err
		}
	}
	return rows.Err()
}
