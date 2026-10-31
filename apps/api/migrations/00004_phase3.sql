-- +goose Up
-- Poin per pertanyaan kuis: otomatis saat submit, bisa diubah pemilik (penilaian manual).
ALTER TABLE responses ADD COLUMN grades jsonb NOT NULL DEFAULT '{}';
ALTER TABLE responses ADD COLUMN score_released_at timestamptz;
ALTER TABLE responses ADD COLUMN updated_at timestamptz;

-- Token edit respons kini disimpan sebagai SHA-256 (hex), sama seperti token sesi.
UPDATE responses SET edit_token = encode(sha256(convert_to(edit_token, 'UTF8')), 'hex');

-- +goose Down
ALTER TABLE responses DROP COLUMN updated_at;
ALTER TABLE responses DROP COLUMN score_released_at;
ALTER TABLE responses DROP COLUMN grades;
