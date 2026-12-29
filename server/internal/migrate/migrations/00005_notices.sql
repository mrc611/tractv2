-- +goose Up
CREATE TABLE tract_notices (
 id text PRIMARY KEY,
 workspace text NOT NULL,
 title text NOT NULL,
 items jsonb NOT NULL,
 publish_at timestamptz,
 updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX tract_notices_schedule ON tract_notices(workspace,publish_at DESC);
-- +goose Down
DROP TABLE tract_notices;
