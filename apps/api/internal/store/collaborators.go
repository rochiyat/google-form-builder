package store

import (
	"context"
	"errors"
	"strings"

	"github.com/jackc/pgx/v5"
)

type Person struct {
	UserID    string `json:"userId"`
	Email     string `json:"email"`
	Name      string `json:"name"`
	AvatarURL string `json:"avatarUrl"`
	Role      string `json:"role"` // owner | editor | viewer
}

type Collaborators struct {
	People    []Person `json:"people"` // pemilik selalu pertama
	CanManage bool     `json:"canManage"`
}

// ErrInvalid: permintaan berbagi tidak masuk akal (mis. mengubah peran pemilik).
var ErrInvalid = errors.New("invalid request")

var shareRoles = map[string]bool{"editor": true, "viewer": true}

// ListCollaborators bisa dilihat siapa pun yang punya akses; hanya pemilik yang boleh mengelola.
func (s *Store) ListCollaborators(ctx context.Context, formID, userID string) (*Collaborators, error) {
	role, err := s.role(ctx, nil, formID, userID)
	if err != nil {
		return nil, err
	}
	rows, err := s.db.Query(ctx, `
		SELECT u.id, u.email, u.name, u.avatar_url, 'owner' FROM forms f JOIN users u ON u.id = f.owner_id WHERE f.id = $1
		UNION ALL
		(SELECT u.id, u.email, u.name, u.avatar_url, p.role FROM form_permissions p JOIN users u ON u.id = p.user_id
		  WHERE p.form_id = $1 AND p.role <> 'owner' ORDER BY u.email)`, formID)
	if err != nil {
		return nil, err
	}
	people, err := pgx.CollectRows(rows, pgx.RowToStructByPos[Person])
	if err != nil {
		return nil, err
	}
	return &Collaborators{People: people, CanManage: role == "owner"}, nil
}

// AddCollaborator memberi akses ke email. Akun dibuat bila belum ada; saat orang itu login
// dengan Google memakai email yang sama, akunnya tersambung (lihat UpsertGoogleUser).
// added=false bila email sudah punya akses (perannya diperbarui).
func (s *Store) AddCollaborator(ctx context.Context, formID, ownerID, email, role string) (p *Person, added bool, err error) {
	if !shareRoles[role] {
		return nil, false, ErrInvalid
	}
	if err := s.requireOwner(ctx, formID, ownerID); err != nil {
		return nil, false, err
	}
	email = strings.ToLower(strings.TrimSpace(email))
	tx, err := s.db.Begin(ctx)
	if err != nil {
		return nil, false, err
	}
	defer tx.Rollback(ctx)
	var u Person
	err = tx.QueryRow(ctx, `INSERT INTO users (email) VALUES ($1)
		ON CONFLICT (email) DO UPDATE SET email = EXCLUDED.email
		RETURNING id, email, name, avatar_url`, email).Scan(&u.UserID, &u.Email, &u.Name, &u.AvatarURL)
	if err != nil {
		return nil, false, err
	}
	if u.UserID == ownerID {
		return nil, false, ErrInvalid // pemilik sudah punya akses penuh
	}
	err = tx.QueryRow(ctx, `INSERT INTO form_permissions (form_id, user_id, role) VALUES ($1, $2, $3)
		ON CONFLICT (form_id, user_id) DO UPDATE SET role = EXCLUDED.role
		RETURNING (xmax = 0)`, formID, u.UserID, role).Scan(&added)
	if err != nil {
		return nil, false, err
	}
	u.Role = role
	return &u, added, tx.Commit(ctx)
}

func (s *Store) SetCollaboratorRole(ctx context.Context, formID, ownerID, userID, role string) error {
	if !shareRoles[role] {
		return ErrInvalid
	}
	if err := s.requireOwner(ctx, formID, ownerID); err != nil {
		return err
	}
	tag, err := s.db.Exec(ctx, `UPDATE form_permissions SET role = $3 WHERE form_id = $1 AND user_id = $2 AND role <> 'owner'`,
		formID, userID, role)
	if err == nil && tag.RowsAffected() == 0 {
		return ErrNotFound
	}
	return err
}

// RemoveCollaborator: pemilik mencabut akses siapa pun; kolaborator boleh keluar sendiri.
func (s *Store) RemoveCollaborator(ctx context.Context, formID, actorID, userID string) error {
	if actorID != userID {
		if err := s.requireOwner(ctx, formID, actorID); err != nil {
			return err
		}
	} else if _, err := s.role(ctx, nil, formID, actorID); err != nil {
		return err
	}
	tag, err := s.db.Exec(ctx, `DELETE FROM form_permissions WHERE form_id = $1 AND user_id = $2 AND role <> 'owner'`, formID, userID)
	if err == nil && tag.RowsAffected() == 0 {
		return ErrNotFound
	}
	if err != nil {
		return err
	}
	// Akses dicabut: keluarkan juga dari folder pribadi orang itu.
	_, err = s.db.Exec(ctx, `DELETE FROM form_placements WHERE form_id = $1 AND user_id = $2`, formID, userID)
	return err
}

func (s *Store) requireOwner(ctx context.Context, formID, userID string) error {
	role, err := s.role(ctx, nil, formID, userID)
	if err != nil {
		return err
	}
	if role != "owner" {
		return ErrForbidden
	}
	return nil
}

// ShareMail adalah isi email undangan kolaborator.
type ShareMail struct {
	Title      string
	ToEmail    string
	InviterNm  string
	InviterEml string
	Role       string
}

func (s *Store) ShareMail(ctx context.Context, formID, userID string) (*ShareMail, error) {
	var m ShareMail
	err := s.db.QueryRow(ctx, `SELECT f.title, u.email, o.name, o.email, p.role
		FROM form_permissions p JOIN forms f ON f.id = p.form_id JOIN users u ON u.id = p.user_id JOIN users o ON o.id = f.owner_id
		WHERE p.form_id = $1 AND p.user_id = $2 AND f.deleted_at IS NULL`, formID, userID).
		Scan(&m.Title, &m.ToEmail, &m.InviterNm, &m.InviterEml, &m.Role)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, ErrNotFound
	}
	return &m, err
}
