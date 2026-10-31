-- +goose Up
ALTER TABLE users ADD COLUMN google_sub text UNIQUE;

-- Token sesi tidak disimpan mentah: yang disimpan hanya SHA-256-nya,
-- sehingga bocornya isi tabel ini tidak memberi akses login.
CREATE TABLE sessions (
    token_hash  text PRIMARY KEY,
    user_id     uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    user_agent  text NOT NULL DEFAULT '',
    ip          text NOT NULL DEFAULT '',
    created_at  timestamptz NOT NULL DEFAULT now(),
    expires_at  timestamptz NOT NULL
);
CREATE INDEX sessions_user_idx ON sessions (user_id);
CREATE INDEX sessions_expires_idx ON sessions (expires_at);

-- +goose Down
DROP TABLE sessions;
ALTER TABLE users DROP COLUMN google_sub;
