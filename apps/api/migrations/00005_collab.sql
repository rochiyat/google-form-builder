-- +goose Up
-- Kolaborasi real-time: dokumen Yjs per form disimpan layanan collab bersama draft JSON-nya.
-- collab_epoch naik setiap draft diubah di luar layanan collab (PATCH biasa); state Yjs dari
-- epoch lama tidak dipakai lagi dan klien yang masih memegangnya diminta memuat ulang.
ALTER TABLE forms ADD COLUMN collab_epoch int NOT NULL DEFAULT 1;

CREATE TABLE form_collab (
  form_id    uuid PRIMARY KEY REFERENCES forms(id) ON DELETE CASCADE,
  epoch      int NOT NULL,
  state      bytea NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- +goose Down
DROP TABLE form_collab;
ALTER TABLE forms DROP COLUMN collab_epoch;
