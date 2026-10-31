package store

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"time"

	"github.com/jackc/pgx/v5"
)

type User struct {
	ID        string `json:"id"`
	Email     string `json:"email"`
	Name      string `json:"name"`
	AvatarURL string `json:"avatarUrl"`
}

// UpsertGoogleUser membuat atau memperbarui user dari profil Google.
// Dicocokkan lewat google_sub (ID permanen dari Google), lalu email sebagai fallback
// untuk user lama yang belum punya google_sub.
func (s *Store) UpsertGoogleUser(ctx context.Context, sub, email, name, avatar string) (*User, error) {
	tx, err := s.db.Begin(ctx)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback(ctx)

	u := User{Email: email, Name: name, AvatarURL: avatar}
	err = tx.QueryRow(ctx, `SELECT id FROM users WHERE google_sub = $1 FOR UPDATE`, sub).Scan(&u.ID)
	switch {
	case err == nil:
		// Akun Google yang sudah dikenal: perbarui profil (email di Google bisa berubah).
		_, err = tx.Exec(ctx, `UPDATE users SET email = $2, name = $3, avatar_url = $4 WHERE id = $1`,
			u.ID, email, name, avatar)
	case errors.Is(err, pgx.ErrNoRows):
		var existingSub *string
		err = tx.QueryRow(ctx, `SELECT id, google_sub FROM users WHERE email = $1 FOR UPDATE`, email).
			Scan(&u.ID, &existingSub)
		switch {
		case err == nil && existingSub != nil:
			return nil, ErrForbidden // email sudah terikat ke akun Google lain
		case err == nil:
			_, err = tx.Exec(ctx, `UPDATE users SET google_sub = $2, name = $3, avatar_url = $4 WHERE id = $1`,
				u.ID, sub, name, avatar)
		case errors.Is(err, pgx.ErrNoRows):
			err = tx.QueryRow(ctx, `INSERT INTO users (google_sub, email, name, avatar_url)
				VALUES ($1, $2, $3, $4) RETURNING id`, sub, email, name, avatar).Scan(&u.ID)
		}
	}
	if err != nil {
		return nil, err
	}
	return &u, tx.Commit(ctx)
}

func hashToken(token string) string {
	sum := sha256.Sum256([]byte(token))
	return hex.EncodeToString(sum[:])
}

// CreateSession membuat sesi baru dan mengembalikan token mentah untuk cookie.
func (s *Store) CreateSession(ctx context.Context, userID, userAgent, ip string, ttl time.Duration) (string, error) {
	token := randString(43) // ~256 bit
	_, err := s.db.Exec(ctx, `
		INSERT INTO sessions (token_hash, user_id, user_agent, ip, expires_at)
		VALUES ($1, $2, $3, $4, now() + $5::interval)`,
		hashToken(token), userID, truncate(userAgent, 300), ip, ttl.String())
	if err != nil {
		return "", err
	}
	// Bersihkan sesi kedaluwarsa milik user ini sekalian.
	_, _ = s.db.Exec(ctx, `DELETE FROM sessions WHERE user_id = $1 AND expires_at < now()`, userID)
	return token, nil
}

// SessionUser mengembalikan user pemilik token. Sesi yang tinggal kurang dari
// separuh umurnya diperpanjang (sliding expiration).
func (s *Store) SessionUser(ctx context.Context, token string, ttl time.Duration) (*User, error) {
	u := User{}
	var expires time.Time
	h := hashToken(token)
	err := s.db.QueryRow(ctx, `
		SELECT u.id, u.email, u.name, u.avatar_url, s.expires_at
		FROM sessions s JOIN users u ON u.id = s.user_id
		WHERE s.token_hash = $1 AND s.expires_at > now()`, h).
		Scan(&u.ID, &u.Email, &u.Name, &u.AvatarURL, &expires)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, ErrNotFound
	}
	if err != nil {
		return nil, err
	}
	if time.Until(expires) < ttl/2 {
		_, _ = s.db.Exec(ctx, `UPDATE sessions SET expires_at = now() + $2::interval WHERE token_hash = $1`, h, ttl.String())
	}
	return &u, nil
}

func (s *Store) DeleteSession(ctx context.Context, token string) error {
	_, err := s.db.Exec(ctx, `DELETE FROM sessions WHERE token_hash = $1`, hashToken(token))
	return err
}

func truncate(s string, n int) string {
	if len(s) > n {
		return s[:n]
	}
	return s
}
