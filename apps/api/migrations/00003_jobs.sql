-- +goose Up
-- Agregasi question_stats kini dikerjakan worker; kolom ini membuatnya idempoten (retry aman).
ALTER TABLE responses ADD COLUMN aggregated_at timestamptz;
UPDATE responses SET aggregated_at = submitted_at; -- respons lama sudah diagregasi saat submit

-- Notifikasi email ke pemilik dikirim sebagai ringkasan: semua respons sejak notified_at.
ALTER TABLE forms ADD COLUMN notified_at timestamptz;

CREATE TABLE exports (
    id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    form_id       uuid NOT NULL REFERENCES forms(id) ON DELETE CASCADE,
    requested_by  uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    status        text NOT NULL DEFAULT 'pending', -- pending | done | failed
    s3_key        text,
    row_count     integer,
    error         text,
    created_at    timestamptz NOT NULL DEFAULT now(),
    finished_at   timestamptz
);
CREATE INDEX exports_form_idx ON exports (form_id, created_at DESC);

-- +goose Down
DROP TABLE exports;
ALTER TABLE forms DROP COLUMN notified_at;
ALTER TABLE responses DROP COLUMN aggregated_at;
