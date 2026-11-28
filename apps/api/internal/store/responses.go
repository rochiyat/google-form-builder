package store

import (
	"context"
	"crypto/subtle"
	"errors"
	"strconv"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/azfirazka/formbuilder/api/internal/formschema"
)

// ErrBadToken: token edit respons salah (dibedakan dari NotFound agar pesan ke responden jelas).
var ErrBadToken = errors.New("bad edit token")

// lockForEdit mengunci respons dan memastikan token edit cocok.
func lockForEdit(ctx context.Context, tx pgx.Tx, formID, responseID, token string) (aggregated bool, old formschema.Answers, err error) {
	var hash string
	var aggAt *time.Time
	err = tx.QueryRow(ctx, `SELECT edit_token, aggregated_at, answers FROM responses
		WHERE id = $1 AND form_id = $2 FOR UPDATE`, responseID, formID).Scan(&hash, &aggAt, &old)
	if errors.Is(err, pgx.ErrNoRows) {
		return false, nil, ErrNotFound
	}
	if err != nil {
		return false, nil, err
	}
	if subtle.ConstantTimeCompare([]byte(hash), []byte(hashToken(token))) != 1 {
		return false, nil, ErrBadToken
	}
	return aggAt != nil, old, nil
}

// ResponseForEdit mengembalikan jawaban tersimpan untuk diisi ulang responden.
func (s *Store) ResponseForEdit(ctx context.Context, formID, responseID, token string) (formschema.Answers, error) {
	tx, err := s.db.Begin(ctx)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback(ctx)
	_, answers, err := lockForEdit(ctx, tx, formID, responseID, token)
	return answers, err
}

// UpdateResponse mengganti jawaban respons dengan hasil validasi terhadap versi terbit saat ini.
// Statistik lama dikurangi bila sudah teragregasi; agregasi ulang dilakukan pemanggil (Aggregate).
func (s *Store) UpdateResponse(ctx context.Context, p *PublicForm, responseID, token string, r NewResponse) error {
	tx, err := s.db.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx)
	aggregated, old, err := lockForEdit(ctx, tx, p.FormID, responseID, token)
	if err != nil {
		return err
	}
	batch := &pgx.Batch{}
	if aggregated {
		for _, k := range sortedStatKeys(old) {
			batch.Queue(`UPDATE question_stats SET count = GREATEST(count - 1, 0)
				WHERE form_id = $1 AND question_id = $2 AND option_id = $3`, p.FormID, k.question, k.option)
		}
	}
	score, maxScore := scoreArgs(r)
	// Poin manual direset ke hasil otomatis karena jawabannya berubah.
	batch.Queue(`UPDATE responses SET version_id = $2, answers = $3, score = $4, max_score = $5, grades = $6,
		aggregated_at = NULL, updated_at = now() WHERE id = $1`,
		responseID, p.VersionID, r.Result.Answers, score, maxScore, grades(r))
	batch.Queue(`DELETE FROM response_answers WHERE response_id = $1`, responseID)
	batch.Queue(`DELETE FROM response_files WHERE response_id = $1`, responseID)
	if err := tx.SendBatch(ctx, batch).Close(); err != nil {
		return err
	}
	if err := writeAnswers(ctx, tx, responseID, r); err != nil {
		return err
	}
	return tx.Commit(ctx)
}

// SetGrades menyimpan poin per pertanyaan dari penilaian pemilik dan menghitung ulang skor.
// Poin dibatasi oleh kunci jawaban pada versi yang diisi responden.
func (s *Store) SetGrades(ctx context.Context, formID, responseID, userID string, points map[string]int) (score int, err error) {
	if err := s.Access(ctx, formID, userID, true); err != nil {
		return 0, err
	}
	tx, err := s.db.Begin(ctx)
	if err != nil {
		return 0, err
	}
	defer tx.Rollback(ctx)
	var schema formschema.Form
	var current map[string]int
	var answers formschema.Answers
	err = tx.QueryRow(ctx, `SELECT v.schema, r.grades, r.answers FROM responses r JOIN form_versions v ON v.id = r.version_id
		WHERE r.id = $1 AND r.form_id = $2 FOR UPDATE OF r`, responseID, formID).Scan(&schema, &current, &answers)
	if errors.Is(err, pgx.ErrNoRows) {
		return 0, ErrNotFound
	}
	if err != nil {
		return 0, err
	}
	if current == nil {
		current = map[string]int{}
	}
	limits := map[string]int{}
	for _, sec := range schema.Sections {
		for _, it := range sec.Items {
			if it.Quiz != nil {
				limits[it.ID] = it.Quiz.Points
			}
		}
	}
	for qid, p := range points {
		max, ok := limits[qid]
		if !ok {
			return 0, &GradeError{QuestionID: qid, Msg: "bukan pertanyaan kuis"}
		}
		if _, answered := answers[qid]; !answered {
			return 0, &GradeError{QuestionID: qid, Msg: "pertanyaan ini tidak dijawab"}
		}
		if p < 0 || p > max {
			return 0, &GradeError{QuestionID: qid, Msg: "poin harus antara 0 dan " + strconv.Itoa(max)}
		}
		current[qid] = p
	}
	for _, p := range current {
		score += p
	}
	if _, err := tx.Exec(ctx, `UPDATE responses SET grades = $2, score = $3 WHERE id = $1`, responseID, current, score); err != nil {
		return 0, err
	}
	return score, tx.Commit(ctx)
}

type GradeError struct {
	QuestionID string
	Msg        string
}

func (e *GradeError) Error() string { return e.Msg }

// ReleaseScores menandai skor dirilis untuk respons yang punya email dan belum dirilis.
// ids kosong = semua respons form. Mengembalikan ID yang perlu dikirimi email.
func (s *Store) ReleaseScores(ctx context.Context, formID, userID string, ids []string) ([]string, error) {
	if err := s.Access(ctx, formID, userID, true); err != nil {
		return nil, err
	}
	rows, err := s.db.Query(ctx, `UPDATE responses SET score_released_at = now()
		WHERE form_id = $1 AND (cardinality($2::uuid[]) = 0 OR id = ANY($2::uuid[]))
		  AND email IS NOT NULL AND score IS NOT NULL AND score_released_at IS NULL
		RETURNING id`, formID, ids)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, pgx.RowTo[string])
}

// ScoreMail adalah isi email rilis nilai untuk satu respons.
type ScoreMail struct {
	Title    string
	Email    string
	Score    int
	MaxScore int
}

func (s *Store) ScoreMail(ctx context.Context, responseID string) (*ScoreMail, error) {
	var m ScoreMail
	err := s.db.QueryRow(ctx, `SELECT f.title, r.email, r.score, r.max_score FROM responses r JOIN forms f ON f.id = r.form_id
		WHERE r.id = $1 AND r.email IS NOT NULL AND r.score IS NOT NULL AND r.score_released_at IS NOT NULL`, responseID).
		Scan(&m.Title, &m.Email, &m.Score, &m.MaxScore)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, ErrNotFound
	}
	return &m, err
}

// DeleteResponses menghapus respons form (ids kosong = semua) beserta jawabannya, dan mengurangi
// question_stats untuk respons yang sudah teragregasi. Mengembalikan jumlah yang terhapus dan
// object key file jawaban agar pemanggil menghapusnya dari storage.
//
// Urutan kunci sama dengan Aggregate dan UpdateResponse (baris respons dulu, lalu baris statistik
// dalam urutan sortedStatKeys), jadi aman berjalan bersamaan dengan worker. Agregasi yang
// menunggu respons yang sedang dihapus akan menemukan barisnya sudah hilang dan berhenti.
func (s *Store) DeleteResponses(ctx context.Context, formID, userID string, ids []string) (int, []string, error) {
	if err := s.Access(ctx, formID, userID, true); err != nil {
		return 0, nil, err
	}
	if ids == nil {
		ids = []string{} // slice nil dikirim pgx sebagai NULL, dan cardinality(NULL) bukan 0
	}
	tx, err := s.db.Begin(ctx)
	if err != nil {
		return 0, nil, err
	}
	defer tx.Rollback(ctx)

	var files []string
	rows, err := tx.Query(ctx, `SELECT f.s3_key FROM response_files f JOIN responses r ON r.id = f.response_id
		WHERE r.form_id = $1 AND (cardinality($2::uuid[]) = 0 OR r.id = ANY($2::uuid[]))`, formID, ids)
	if err != nil {
		return 0, nil, err
	}
	if files, err = pgx.CollectRows(rows, pgx.RowTo[string]); err != nil {
		return 0, nil, err
	}

	rows, err = tx.Query(ctx, `DELETE FROM responses
		WHERE form_id = $1 AND (cardinality($2::uuid[]) = 0 OR id = ANY($2::uuid[]))
		RETURNING aggregated_at IS NOT NULL, answers`, formID, ids)
	if err != nil {
		return 0, nil, err
	}
	counts := map[statKey]int{}
	deleted := 0
	for rows.Next() {
		var aggregated bool
		var answers formschema.Answers
		if err := rows.Scan(&aggregated, &answers); err != nil {
			rows.Close()
			return 0, nil, err
		}
		deleted++
		if aggregated {
			for _, k := range sortedStatKeys(answers) {
				counts[k]++
			}
		}
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return 0, nil, err
	}

	keys := make([]statKey, 0, len(counts))
	for k := range counts {
		keys = append(keys, k)
	}
	sortStatKeys(keys)
	batch := &pgx.Batch{}
	for _, k := range keys {
		batch.Queue(`UPDATE question_stats SET count = GREATEST(count - $4, 0)
			WHERE form_id = $1 AND question_id = $2 AND option_id = $3`, formID, k.question, k.option, counts[k])
	}
	if batch.Len() > 0 {
		if err := tx.SendBatch(ctx, batch).Close(); err != nil {
			return 0, nil, err
		}
	}
	return deleted, files, tx.Commit(ctx)
}
