-- +goose Up
CREATE TABLE "tract_stories" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL REFERENCES "tract_users"("id") ON DELETE CASCADE,
	"kind" text NOT NULL,
	"period_hours" integer DEFAULT 24 NOT NULL,
	"text" text DEFAULT '' NOT NULL,
	"mime" text,
	"file" text,
	"bytes" bigint DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);

ALTER TABLE "tract_stories" ADD CONSTRAINT "tract_stories_kind_check"
	CHECK ("kind" in ('photo','text'));

CREATE INDEX "tract_stories_user_created"
	ON "tract_stories" ("user_id","created_at");

CREATE INDEX "tract_stories_created"
	ON "tract_stories" ("created_at");

-- +goose Down
DROP TABLE "tract_stories";
