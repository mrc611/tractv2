-- +goose Up
CREATE TABLE "tract_bans" (
	"id" text PRIMARY KEY NOT NULL,
	"kind" text NOT NULL,
	"value" text NOT NULL,
	"reason" text DEFAULT '' NOT NULL,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE UNIQUE INDEX "tract_bans_kind_value" ON "tract_bans" ("kind","value");

ALTER TABLE "tract_bans" ADD CONSTRAINT "tract_bans_kind_check"
	CHECK ("kind" in ('user','device'));

-- +goose Down
DROP TABLE "tract_bans";
