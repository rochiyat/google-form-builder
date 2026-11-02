-- +goose Up
-- Folder bersifat pribadi per pengguna. Penempatan form ke folder juga per pengguna, sehingga
-- kolaborator bisa merapikan form yang dibagikan kepadanya tanpa mengubah susunan folder pemilik.
-- Menggantikan forms.folder_id (belum pernah dipakai) yang hanya bisa mewakili susunan pemilik.
ALTER TABLE folders ADD COLUMN updated_at timestamptz NOT NULL DEFAULT now();
ALTER TABLE folders ADD CONSTRAINT folders_name_len CHECK (char_length(name) BETWEEN 1 AND 100);
CREATE INDEX folders_owner_idx ON folders (owner_id);

CREATE TABLE form_placements (
    user_id    uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    form_id    uuid NOT NULL REFERENCES forms(id) ON DELETE CASCADE,
    folder_id  uuid NOT NULL REFERENCES folders(id) ON DELETE CASCADE,
    PRIMARY KEY (user_id, form_id)
);
CREATE INDEX form_placements_folder_idx ON form_placements (folder_id);

INSERT INTO form_placements (user_id, form_id, folder_id)
SELECT f.owner_id, f.id, f.folder_id FROM forms f JOIN folders d ON d.id = f.folder_id AND d.owner_id = f.owner_id;
ALTER TABLE forms DROP COLUMN folder_id;

-- +goose Down
ALTER TABLE forms ADD COLUMN folder_id uuid REFERENCES folders(id) ON DELETE SET NULL;
UPDATE forms f SET folder_id = p.folder_id FROM form_placements p WHERE p.form_id = f.id AND p.user_id = f.owner_id;
DROP TABLE form_placements;
DROP INDEX folders_owner_idx;
ALTER TABLE folders DROP CONSTRAINT folders_name_len;
ALTER TABLE folders DROP COLUMN updated_at;
