-- +goose Up
ALTER TABLE tract_stories DROP CONSTRAINT tract_stories_kind_check,
 ADD CONSTRAINT tract_stories_kind_check CHECK (kind IN ('photo','text','video'));
-- +goose Down
ALTER TABLE tract_stories DROP CONSTRAINT tract_stories_kind_check,
 ADD CONSTRAINT tract_stories_kind_check CHECK (kind IN ('photo','text'));
