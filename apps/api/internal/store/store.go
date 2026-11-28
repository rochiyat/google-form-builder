// Package store adalah lapisan akses PostgreSQL (pgx).
// Query ditulis manual agar scaffold bisa langsung jalan; saat query bertambah,
// pindahkan ke sqlc (internal/store/queries/*.sql) tanpa mengubah signature method.
package store

import (
	"context"
	"crypto/rand"
	"encoding/json"
	"errors"
	"fmt"
	"sort"
	"strconv"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/azfirazka/formbuilder/api/internal/formschema"
)

var (
	ErrNotFound         = errors.New("not found")
	ErrForbidden        = errors.New("forbidden")
	ErrConflict         = errors.New("revision conflict")
	ErrAlreadyResponded = errors.New("already responded")
)

type Store struct{ db *pgxpool.Pool }

func New(db *pgxpool.Pool) *Store { return &Store{db: db} }

type Form struct {
	ID               string              `json:"id"`
	Title            string              `json:"title"`
	Description      string              `json:"description"`
	Slug             string              `json:"slug"`
	Status           string              `json:"status"`
	Role             string              `json:"role"`
	Schema           formschema.Form     `json:"schema"`
	Settings         formschema.Settings `json:"settings"`
	Theme            json.RawMessage     `json:"theme"`
	Revision         int                 `json:"revision"`
	CollabEpoch      int                 `json:"collabEpoch"`
	CurrentVersionID *string             `json:"currentVersionId"`
	UpdatedAt        time.Time           `json:"updatedAt"`
}

type FormSummary struct {
	ID            string    `json:"id"`
	Title         string    `json:"title"`
	Slug          string    `json:"slug"`
	Status        string    `json:"status"`
	Role          string    `json:"role"` // peran user yang meminta: owner | editor | viewer
	OwnerEmail    string    `json:"ownerEmail"`
	FolderID      *string   `json:"folderId"` // folder milik user yang meminta; nil = tanpa folder
	ResponseCount int       `json:"responseCount"`
	UpdatedAt     time.Time `json:"updatedAt"`
}

type PublicForm struct {
	FormID      string              `json:"-"`
	VersionID   string              `json:"versionId"`
	Title       string              `json:"title"`
	Description string              `json:"description"`
	Schema      formschema.Form     `json:"schema"`
	Settings    formschema.Settings `json:"settings"`
	Theme       json.RawMessage     `json:"theme"`
}

type Response struct {
	ID          string             `json:"id"`
	Email       *string            `json:"email"`
	Answers     formschema.Answers `json:"answers"`
	Score       *int               `json:"score"`
	MaxScore    *int               `json:"maxScore"`
	Grades      map[string]int     `json:"grades"`
	Released    *time.Time         `json:"scoreReleasedAt"`
	SubmittedAt time.Time          `json:"submittedAt"`
	UpdatedAt   *time.Time         `json:"updatedAt"`
}

type Stat struct {
	QuestionID string `json:"questionId"`
	OptionID   string `json:"optionId"`
	Count      int64  `json:"count"`
}

func (s *Store) UpsertUser(ctx context.Context, email, name string) (string, error) {
	var id string
	err := s.db.QueryRow(ctx, `
		INSERT INTO users (email, name) VALUES ($1, $2)
		ON CONFLICT (email) DO UPDATE SET name = COALESCE(NULLIF(EXCLUDED.name, ''), users.name)
		RETURNING id`, email, name).Scan(&id)
	return id, err
}

// role mengembalikan peran user atas form: owner | editor | viewer.
func (s *Store) role(ctx context.Context, q pgx.Tx, formID, userID string) (string, error) {
	var role *string
	row := `SELECT CASE WHEN f.owner_id = $2 THEN 'owner'
	               ELSE (SELECT role FROM form_permissions p WHERE p.form_id = f.id AND p.user_id = $2) END
	        FROM forms f WHERE f.id = $1 AND f.deleted_at IS NULL`
	var err error
	if q != nil {
		err = q.QueryRow(ctx, row, formID, userID).Scan(&role)
	} else {
		err = s.db.QueryRow(ctx, row, formID, userID).Scan(&role)
	}
	if errors.Is(err, pgx.ErrNoRows) {
		return "", ErrNotFound
	}
	if err != nil {
		return "", err
	}
	if role == nil {
		return "", ErrNotFound // jangan bocorkan keberadaan form
	}
	return *role, nil
}

func canEdit(role string) bool { return role == "owner" || role == "editor" }

// Access memeriksa user punya peran atas form; edit=true menuntut owner/editor.
func (s *Store) Access(ctx context.Context, formID, userID string, edit bool) error {
	role, err := s.role(ctx, nil, formID, userID)
	if err != nil {
		return err
	}
	if edit && !canEdit(role) {
		return ErrForbidden
	}
	return nil
}

func (s *Store) CreateForm(ctx context.Context, ownerID, title, description string, schema formschema.Form,
	settings formschema.Settings, theme json.RawMessage) (string, error) {
	var id string
	err := s.db.QueryRow(ctx, `
		INSERT INTO forms (owner_id, title, description, slug, draft_schema, settings, theme)
		VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`,
		ownerID, title, description, newSlug(), schema, settings, theme).Scan(&id)
	return id, err
}

func (s *Store) ListForms(ctx context.Context, userID string) ([]FormSummary, error) {
	rows, err := s.db.Query(ctx, `
		SELECT f.id, f.title, f.slug, f.status, f.updated_at,
		       (SELECT count(*) FROM responses r WHERE r.form_id = f.id),
		       CASE WHEN f.owner_id = $1 THEN 'owner'
		            ELSE (SELECT p.role FROM form_permissions p WHERE p.form_id = f.id AND p.user_id = $1) END,
		       (SELECT u.email FROM users u WHERE u.id = f.owner_id),
		       (SELECT fp.folder_id FROM form_placements fp WHERE fp.user_id = $1 AND fp.form_id = f.id)
		FROM forms f
		WHERE f.deleted_at IS NULL
		  AND (f.owner_id = $1 OR EXISTS (SELECT 1 FROM form_permissions p WHERE p.form_id = f.id AND p.user_id = $1))
		ORDER BY f.updated_at DESC LIMIT 200`, userID)
	if err != nil {
		return nil, err
	}
	out := []FormSummary{}
	for rows.Next() {
		var f FormSummary
		if err := rows.Scan(&f.ID, &f.Title, &f.Slug, &f.Status, &f.UpdatedAt, &f.ResponseCount, &f.Role, &f.OwnerEmail, &f.FolderID); err != nil {
			return nil, err
		}
		out = append(out, f)
	}
	return out, rows.Err()
}

func (s *Store) GetForm(ctx context.Context, id, userID string) (*Form, error) {
	role, err := s.role(ctx, nil, id, userID)
	if err != nil {
		return nil, err
	}
	f := Form{Role: role}
	err = s.db.QueryRow(ctx, `
		SELECT id, title, description, slug, status, draft_schema, settings, theme, revision,
		       collab_epoch, current_version_id, updated_at
		FROM forms WHERE id = $1`, id).Scan(
		&f.ID, &f.Title, &f.Description, &f.Slug, &f.Status, &f.Schema, &f.Settings, &f.Theme,
		&f.Revision, &f.CollabEpoch, &f.CurrentVersionID, &f.UpdatedAt)
	if err != nil {
		return nil, err
	}
	return &f, nil
}

type DraftUpdate struct {
	Revision    int                  `json:"revision"`
	Title       *string              `json:"title"`
	Description *string              `json:"description"`
	Schema      *formschema.Form     `json:"schema"`
	Settings    *formschema.Settings `json:"settings"`
	Theme       json.RawMessage      `json:"theme"`
}

// UpdateDraft menyimpan autosave dengan optimistic locking: gagal (ErrConflict)
// bila revision di DB sudah berubah sejak client terakhir membaca.
func (s *Store) UpdateDraft(ctx context.Context, id, userID string, u DraftUpdate) (int, error) {
	role, err := s.role(ctx, nil, id, userID)
	if err != nil {
		return 0, err
	}
	if !canEdit(role) {
		return 0, ErrForbidden
	}
	// Perubahan di luar layanan collab membuat state Yjs yang tersimpan usang.
	rev, err := writeDraft(ctx, s.db, id, u, "collab_epoch = collab_epoch + 1", "revision = $2", u.Revision)
	if errors.Is(err, pgx.ErrNoRows) {
		return 0, ErrConflict
	}
	return rev, err
}

// writeDraft menjalankan UPDATE draft bersama: extraSet ditambahkan ke SET, where menjadi
// syarat tambahan dengan $2 = cond. Mengembalikan pgx.ErrNoRows bila syarat tidak terpenuhi.
func writeDraft(ctx context.Context, q interface {
	QueryRow(context.Context, string, ...any) pgx.Row
}, id string, u DraftUpdate, extraSet, where string, cond any) (int, error) {
	var themeArg any
	if len(u.Theme) > 0 {
		themeArg = u.Theme
	}
	var rev int
	err := q.QueryRow(ctx, `
		UPDATE forms SET
			title        = COALESCE($3, title),
			description  = COALESCE($4, description),
			draft_schema = COALESCE($5, draft_schema),
			settings     = COALESCE($6, settings),
			theme        = COALESCE($7, theme),
			-- Notifikasi baru dinyalakan: hitung respons mulai sekarang, bukan semua respons lama.
			notified_at  = CASE WHEN ($6::jsonb ->> 'notifyOnResponse')::boolean
			                     AND NOT COALESCE((settings ->> 'notifyOnResponse')::boolean, false)
			                    THEN now() ELSE notified_at END,
			revision     = revision + 1,
			updated_at   = now(),
			`+extraSet+`
		WHERE id = $1 AND `+where+`
		RETURNING revision`, id, cond, u.Title, u.Description, u.Schema, u.Settings, themeArg).Scan(&rev)
	return rev, err
}

// Publish menyalin draft menjadi form_versions baru dan menjadikannya versi aktif.
func (s *Store) Publish(ctx context.Context, id, userID string) (int, error) {
	tx, err := s.db.Begin(ctx)
	if err != nil {
		return 0, err
	}
	defer tx.Rollback(ctx)
	role, err := s.role(ctx, tx, id, userID)
	if err != nil {
		return 0, err
	}
	if !canEdit(role) {
		return 0, ErrForbidden
	}
	var version int
	var versionID string
	err = tx.QueryRow(ctx, `
		INSERT INTO form_versions (form_id, version, title, description, schema, settings, theme)
		SELECT f.id, COALESCE((SELECT max(version) FROM form_versions v WHERE v.form_id = f.id), 0) + 1,
		       f.title, f.description, f.draft_schema, f.settings, f.theme
		FROM forms f WHERE f.id = $1 FOR UPDATE
		RETURNING id, version`, id).Scan(&versionID, &version)
	if err != nil {
		return 0, err
	}
	if _, err := tx.Exec(ctx, `UPDATE forms SET current_version_id = $2, status = 'published', updated_at = now() WHERE id = $1`,
		id, versionID); err != nil {
		return 0, err
	}
	return version, tx.Commit(ctx)
}

func (s *Store) DeleteForm(ctx context.Context, id, userID string) error {
	role, err := s.role(ctx, nil, id, userID)
	if err != nil {
		return err
	}
	if role != "owner" {
		return ErrForbidden
	}
	_, err = s.db.Exec(ctx, `UPDATE forms SET deleted_at = now() WHERE id = $1`, id)
	return err
}

func (s *Store) GetPublished(ctx context.Context, slug string) (*PublicForm, error) {
	var p PublicForm
	err := s.db.QueryRow(ctx, `
		SELECT f.id, v.id, v.title, v.description, v.schema, f.settings, v.theme
		FROM forms f JOIN form_versions v ON v.id = f.current_version_id
		WHERE f.slug = $1 AND f.deleted_at IS NULL`, slug).Scan(
		&p.FormID, &p.VersionID, &p.Title, &p.Description, &p.Schema, &p.Settings, &p.Theme)
	// Catatan: settings diambil dari form (bukan versi) agar "accepting responses"
	// bisa dimatikan tanpa publish ulang.
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, ErrNotFound
	}
	return &p, err
}

type NewResponse struct {
	RespondentID *string
	Email        *string
	Result       formschema.Result
	IsQuiz       bool
	Files        []File
}

// File adalah file jawaban yang sudah diverifikasi ada di storage.
type File struct {
	QuestionID string
	Key        string
	Size       int64
	Mime       string
}

func (s *Store) InsertResponse(ctx context.Context, p *PublicForm, r NewResponse) (id, editToken string, err error) {
	tx, err := s.db.Begin(ctx)
	if err != nil {
		return "", "", err
	}
	defer tx.Rollback(ctx)

	score, maxScore := scoreArgs(r)
	editToken = randString(32)
	err = tx.QueryRow(ctx, `
		INSERT INTO responses (form_id, version_id, respondent_id, email, answers, score, max_score, grades, edit_token)
		VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING id`,
		p.FormID, p.VersionID, r.RespondentID, r.Email, r.Result.Answers, score, maxScore, grades(r), hashToken(editToken)).Scan(&id)
	if err != nil {
		var pgErr *pgconn.PgError
		if errors.As(err, &pgErr) && pgErr.Code == "23505" {
			return "", "", ErrAlreadyResponded
		}
		return "", "", err
	}
	if err := writeAnswers(ctx, tx, id, r); err != nil {
		return "", "", err
	}
	return id, editToken, tx.Commit(ctx)
}

func scoreArgs(r NewResponse) (score, maxScore *int) {
	if r.IsQuiz {
		return &r.Result.Score, &r.Result.MaxScore
	}
	return nil, nil
}

func grades(r NewResponse) map[string]int {
	if !r.IsQuiz || r.Result.Points == nil {
		return map[string]int{}
	}
	return r.Result.Points
}

// writeAnswers mengisi tabel turunan (response_answers, response_files) untuk satu respons.
func writeAnswers(ctx context.Context, tx pgx.Tx, id string, r NewResponse) error {
	batch := &pgx.Batch{}
	for qid, a := range r.Result.Answers {
		var text *string
		if a.Text != "" {
			text = &a.Text
		} else if a.Other != "" {
			text = &a.Other
		}
		batch.Queue(`INSERT INTO response_answers (response_id, question_id, value_text, value_num, value_options)
			VALUES ($1, $2, $3, $4, $5)`, id, qid, text, a.Number, optionKeys(a))
	}
	for _, f := range r.Files {
		batch.Queue(`INSERT INTO response_files (response_id, question_id, s3_key, size, mime) VALUES ($1, $2, $3, $4, $5)`,
			id, f.QuestionID, f.Key, f.Size, f.Mime)
	}
	return tx.SendBatch(ctx, batch).Close()
}

// optionKeys meratakan pilihan dan sel grid ("baris:kolom") menjadi kunci statistik.
func optionKeys(a formschema.Answer) []string {
	var opts []string
	opts = append(opts, a.Choices...)
	for row, cols := range a.Grid {
		for _, c := range cols {
			opts = append(opts, row+":"+c)
		}
	}
	return opts
}

// statKeys adalah option_id question_stats yang dinaikkan oleh satu jawaban ("" = total jawaban).
func statKeys(a formschema.Answer) []string {
	keys := append([]string{""}, optionKeys(a)...)
	if a.Number != nil {
		keys = append(keys, strconv.FormatFloat(*a.Number, 'f', -1, 64))
	}
	return keys
}

type statKey struct{ question, option string }

// sortedStatKeys mengurutkan baris question_stats yang disentuh satu respons. Semua transaksi
// yang menulis question_stats (agregasi, edit respons) mengunci baris dalam urutan yang sama ini,
// sehingga worker yang berjalan paralel tidak saling deadlock. Iterasi map Go berurutan acak.
func sortedStatKeys(answers formschema.Answers) []statKey {
	var keys []statKey
	for qid, a := range answers {
		for _, k := range statKeys(a) {
			keys = append(keys, statKey{qid, k})
		}
	}
	sortStatKeys(keys)
	return keys
}

func sortStatKeys(keys []statKey) {
	sort.Slice(keys, func(i, j int) bool {
		if keys[i].question != keys[j].question {
			return keys[i].question < keys[j].question
		}
		return keys[i].option < keys[j].option
	})
}

// Aggregate menambahkan satu respons ke question_stats (tab Ringkasan). Idempoten:
// respons yang sudah ditandai aggregated_at dilewati, jadi aman di-retry worker.
func (s *Store) Aggregate(ctx context.Context, responseID string) error {
	tx, err := s.db.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx)
	var formID string
	var answers formschema.Answers
	err = tx.QueryRow(ctx, `UPDATE responses SET aggregated_at = now()
		WHERE id = $1 AND aggregated_at IS NULL RETURNING form_id, answers`, responseID).Scan(&formID, &answers)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil
	}
	if err != nil {
		return err
	}
	batch := &pgx.Batch{}
	for _, k := range sortedStatKeys(answers) {
		batch.Queue(`INSERT INTO question_stats (form_id, question_id, option_id, count) VALUES ($1, $2, $3, 1)
			ON CONFLICT (form_id, question_id, option_id) DO UPDATE SET count = question_stats.count + 1`,
			formID, k.question, k.option)
	}
	if err := tx.SendBatch(ctx, batch).Close(); err != nil {
		return err
	}
	return tx.Commit(ctx)
}

func (s *Store) ListResponses(ctx context.Context, formID, userID string, limit, offset int) ([]Response, int, error) {
	if _, err := s.role(ctx, nil, formID, userID); err != nil {
		return nil, 0, err
	}
	var total int
	if err := s.db.QueryRow(ctx, `SELECT count(*) FROM responses WHERE form_id = $1`, formID).Scan(&total); err != nil {
		return nil, 0, err
	}
	rows, err := s.db.Query(ctx, `
		SELECT id, email, answers, score, max_score, grades, score_released_at, submitted_at, updated_at FROM responses
		WHERE form_id = $1 ORDER BY submitted_at DESC LIMIT $2 OFFSET $3`, formID, limit, offset)
	if err != nil {
		return nil, 0, err
	}
	out := []Response{}
	for rows.Next() {
		var r Response
		if err := rows.Scan(&r.ID, &r.Email, &r.Answers, &r.Score, &r.MaxScore, &r.Grades, &r.Released, &r.SubmittedAt, &r.UpdatedAt); err != nil {
			return nil, 0, err
		}
		out = append(out, r)
	}
	return out, total, rows.Err()
}

func (s *Store) Summary(ctx context.Context, formID, userID string) ([]Stat, error) {
	if _, err := s.role(ctx, nil, formID, userID); err != nil {
		return nil, err
	}
	rows, err := s.db.Query(ctx, `SELECT question_id, option_id, count FROM question_stats WHERE form_id = $1`, formID)
	if err != nil {
		return nil, err
	}
	out := []Stat{}
	for rows.Next() {
		var st Stat
		if err := rows.Scan(&st.QuestionID, &st.OptionID, &st.Count); err != nil {
			return nil, err
		}
		out = append(out, st)
	}
	return out, rows.Err()
}

const alphabet = "0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ"

// RandString membuat ID acak alfanumerik (kriptografis).
func RandString(n int) string { return randString(n) }

func randString(n int) string {
	b := make([]byte, n)
	if _, err := rand.Read(b); err != nil {
		panic(fmt.Sprintf("crypto/rand: %v", err))
	}
	for i := range b {
		b[i] = alphabet[int(b[i])%len(alphabet)]
	}
	return string(b)
}

func newSlug() string { return randString(12) }
