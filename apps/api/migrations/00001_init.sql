-- +goose Up
CREATE TABLE users (
    id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    email       text NOT NULL UNIQUE,
    name        text NOT NULL DEFAULT '',
    avatar_url  text NOT NULL DEFAULT '',
    created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE folders (
    id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    owner_id    uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name        text NOT NULL,
    created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE forms (
    id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    owner_id            uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    folder_id           uuid REFERENCES folders(id) ON DELETE SET NULL,
    title               text NOT NULL DEFAULT 'Form tanpa judul',
    description         text NOT NULL DEFAULT '',
    slug                text NOT NULL UNIQUE,
    status              text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'published')),
    draft_schema        jsonb NOT NULL,
    settings            jsonb NOT NULL DEFAULT '{}',
    theme               jsonb NOT NULL DEFAULT '{}',
    revision            integer NOT NULL DEFAULT 1,      -- optimistic locking untuk autosave
    current_version_id  uuid,
    ydoc                bytea,                           -- fase 3: snapshot Yjs
    created_at          timestamptz NOT NULL DEFAULT now(),
    updated_at          timestamptz NOT NULL DEFAULT now(),
    deleted_at          timestamptz
);
CREATE INDEX forms_owner_idx ON forms (owner_id, updated_at DESC) WHERE deleted_at IS NULL;

CREATE TABLE form_versions (
    id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    form_id       uuid NOT NULL REFERENCES forms(id) ON DELETE CASCADE,
    version       integer NOT NULL,
    title         text NOT NULL,
    description   text NOT NULL,
    schema        jsonb NOT NULL,
    settings      jsonb NOT NULL,
    theme         jsonb NOT NULL,
    published_at  timestamptz NOT NULL DEFAULT now(),
    UNIQUE (form_id, version)
);
ALTER TABLE forms ADD CONSTRAINT forms_current_version_fk
    FOREIGN KEY (current_version_id) REFERENCES form_versions(id) ON DELETE SET NULL;

CREATE TABLE form_permissions (
    form_id  uuid NOT NULL REFERENCES forms(id) ON DELETE CASCADE,
    user_id  uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    role     text NOT NULL CHECK (role IN ('owner', 'editor', 'viewer')),
    PRIMARY KEY (form_id, user_id)
);

CREATE TABLE responses (
    id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    form_id        uuid NOT NULL REFERENCES forms(id) ON DELETE CASCADE,
    version_id     uuid NOT NULL REFERENCES form_versions(id),
    respondent_id  uuid REFERENCES users(id) ON DELETE SET NULL,
    email          text,
    answers        jsonb NOT NULL,
    score          integer,
    max_score      integer,
    status         text NOT NULL DEFAULT 'submitted',
    edit_token     text NOT NULL,
    submitted_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX responses_form_idx ON responses (form_id, submitted_at DESC);
CREATE UNIQUE INDEX responses_one_per_user ON responses (form_id, respondent_id)
    WHERE respondent_id IS NOT NULL;

CREATE TABLE response_answers (
    response_id    uuid NOT NULL REFERENCES responses(id) ON DELETE CASCADE,
    question_id    text NOT NULL,
    value_text     text,
    value_num      double precision,
    value_options  text[],
    PRIMARY KEY (response_id, question_id)
);
CREATE INDEX response_answers_question_idx ON response_answers (question_id);

CREATE TABLE response_files (
    id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    response_id  uuid NOT NULL REFERENCES responses(id) ON DELETE CASCADE,
    question_id  text NOT NULL,
    s3_key       text NOT NULL,
    size         bigint NOT NULL,
    mime         text NOT NULL
);

-- Agregat untuk tab Summary. option_id = '' untuk jumlah total jawaban pertanyaan itu.
CREATE TABLE question_stats (
    form_id      uuid NOT NULL REFERENCES forms(id) ON DELETE CASCADE,
    question_id  text NOT NULL,
    option_id    text NOT NULL,
    count        bigint NOT NULL DEFAULT 0,
    PRIMARY KEY (form_id, question_id, option_id)
);

-- +goose Down
DROP TABLE question_stats, response_files, response_answers, responses,
    form_permissions, form_versions, forms, folders, users CASCADE;
