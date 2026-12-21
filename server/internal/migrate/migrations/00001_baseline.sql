-- +goose Up
CREATE TABLE "tract_app_keys" (
	"id" text PRIMARY KEY NOT NULL,
	"public_key" text NOT NULL,
	"private_key" text NOT NULL
);

CREATE TABLE "tract_avatars" (
	"user_id" text PRIMARY KEY NOT NULL,
	"mime" text NOT NULL,
	"etag" text NOT NULL,
	"data" "bytea" NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE "tract_calls" (
	"id" text PRIMARY KEY NOT NULL,
	"caller" text NOT NULL,
	"callee" text NOT NULL,
	"video" boolean NOT NULL,
	"status" text DEFAULT 'ringing' NOT NULL,
	"offer" jsonb,
	"answer" jsonb,
	"candidates" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"duration" integer DEFAULT 0 NOT NULL
);

CREATE TABLE "tract_channel_optouts" (
	"user_id" text NOT NULL,
	"chat_id" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "tract_channel_optouts_user_id_chat_id_pk" PRIMARY KEY("user_id","chat_id")
);

CREATE TABLE "tract_chats" (
	"id" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"kind" text NOT NULL,
	"avatar" text NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"owner" text NOT NULL,
	"timer_seconds" integer DEFAULT 0 NOT NULL,
	"pin_text" text DEFAULT '' NOT NULL,
	"pin_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE "tract_contact_removals" (
	"owner_id" text NOT NULL,
	"contact_id" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "tract_contact_removals_owner_id_contact_id_pk" PRIMARY KEY("owner_id","contact_id")
);

CREATE TABLE "tract_contacts" (
	"owner_id" text NOT NULL,
	"contact_id" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "tract_contacts_owner_id_contact_id_pk" PRIMARY KEY("owner_id","contact_id")
);

CREATE TABLE "tract_invites" (
	"token" text PRIMARY KEY NOT NULL,
	"workspace" text NOT NULL,
	"created_by" text NOT NULL,
	"telegram_id" text,
	"telegram_username" text,
	"telegram_name" text,
	"role" text DEFAULT 'user' NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"used_at" timestamp with time zone,
	"used_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE "tract_login_handoffs" (
	"code" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE "tract_media_deliveries" (
	"message_id" text NOT NULL,
	"user_id" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "tract_media_deliveries_message_id_user_id_pk" PRIMARY KEY("message_id","user_id")
);

CREATE TABLE "tract_members" (
	"chat_id" text NOT NULL,
	"user_id" text NOT NULL,
	"pinned" boolean DEFAULT false NOT NULL,
	"muted" boolean DEFAULT false NOT NULL,
	"unread" integer DEFAULT 0 NOT NULL,
	"read_at" timestamp with time zone DEFAULT now() NOT NULL,
	"typing_at" timestamp with time zone,
	CONSTRAINT "tract_members_chat_id_user_id_pk" PRIMARY KEY("chat_id","user_id")
);

CREATE TABLE "tract_message_hidden" (
	"message_id" text NOT NULL,
	"user_id" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "tract_message_hidden_message_id_user_id_pk" PRIMARY KEY("message_id","user_id")
);

CREATE TABLE "tract_message_views" (
	"message_id" text NOT NULL,
	"user_id" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "tract_message_views_message_id_user_id_pk" PRIMARY KEY("message_id","user_id")
);

CREATE TABLE "tract_messages" (
	"id" text PRIMARY KEY NOT NULL,
	"chat_id" text NOT NULL,
	"sender_id" text NOT NULL,
	"text" text DEFAULT '' NOT NULL,
	"type" text DEFAULT 'text' NOT NULL,
	"media" text,
	"file_name" text,
	"duration" integer DEFAULT 0 NOT NULL,
	"reply_to" text,
	"expires_at" timestamp with time zone,
	"forwarded_from" text,
	"author_signature" text DEFAULT '' NOT NULL,
	"rich_json" text,
	"encrypted" boolean DEFAULT false NOT NULL,
	"edited" boolean DEFAULT false NOT NULL,
	"media_version" integer DEFAULT 0 NOT NULL,
	"reactions" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE "tract_push_subscriptions" (
	"endpoint" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"keys" jsonb NOT NULL
);

CREATE TABLE "tract_rate_limits" (
	"key" text PRIMARY KEY NOT NULL,
	"count" integer DEFAULT 1 NOT NULL,
	"starts" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE "tract_recovery_codes" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"code_hash" text NOT NULL,
	"used_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE "tract_security_events" (
	"id" text PRIMARY KEY NOT NULL,
	"kind" text NOT NULL,
	"user_id" text,
	"ip_hash" text,
	"detail" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE "tract_seed_posts" (
	"seed" text PRIMARY KEY NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE "tract_sessions" (
	"token" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"expires" timestamp with time zone NOT NULL,
	"agent" text DEFAULT '' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE "tract_user_devices" (
	"user_id" text NOT NULL,
	"device_id" text NOT NULL,
	"public_key" text NOT NULL,
	"name" text DEFAULT '' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "tract_user_devices_user_id_device_id_pk" PRIMARY KEY("user_id","device_id")
);

CREATE TABLE "tract_users" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace" text NOT NULL,
	"name" text NOT NULL,
	"email" text,
	"handle" text,
	"discoverable" boolean DEFAULT true NOT NULL,
	"password" text,
	"avatar" text DEFAULT '' NOT NULL,
	"bio" text DEFAULT '' NOT NULL,
	"role" text DEFAULT 'user' NOT NULL,
	"demo" boolean DEFAULT false NOT NULL,
	"public_key" text,
	"last_seen" timestamp with time zone DEFAULT now() NOT NULL,
	"preferences" jsonb DEFAULT '{}'::jsonb NOT NULL
);

ALTER TABLE "tract_avatars" ADD CONSTRAINT "tract_avatars_user_id_tract_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."tract_users"("id") ON DELETE cascade ON UPDATE no action;

ALTER TABLE "tract_calls" ADD CONSTRAINT "tract_calls_caller_tract_users_id_fk" FOREIGN KEY ("caller") REFERENCES "public"."tract_users"("id") ON DELETE cascade ON UPDATE no action;

ALTER TABLE "tract_calls" ADD CONSTRAINT "tract_calls_callee_tract_users_id_fk" FOREIGN KEY ("callee") REFERENCES "public"."tract_users"("id") ON DELETE cascade ON UPDATE no action;

ALTER TABLE "tract_channel_optouts" ADD CONSTRAINT "tract_channel_optouts_user_id_tract_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."tract_users"("id") ON DELETE cascade ON UPDATE no action;

ALTER TABLE "tract_channel_optouts" ADD CONSTRAINT "tract_channel_optouts_chat_id_tract_chats_id_fk" FOREIGN KEY ("chat_id") REFERENCES "public"."tract_chats"("id") ON DELETE cascade ON UPDATE no action;

ALTER TABLE "tract_contact_removals" ADD CONSTRAINT "tract_contact_removals_owner_id_tract_users_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."tract_users"("id") ON DELETE cascade ON UPDATE no action;

ALTER TABLE "tract_contact_removals" ADD CONSTRAINT "tract_contact_removals_contact_id_tract_users_id_fk" FOREIGN KEY ("contact_id") REFERENCES "public"."tract_users"("id") ON DELETE cascade ON UPDATE no action;

ALTER TABLE "tract_contacts" ADD CONSTRAINT "tract_contacts_owner_id_tract_users_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."tract_users"("id") ON DELETE cascade ON UPDATE no action;

ALTER TABLE "tract_contacts" ADD CONSTRAINT "tract_contacts_contact_id_tract_users_id_fk" FOREIGN KEY ("contact_id") REFERENCES "public"."tract_users"("id") ON DELETE cascade ON UPDATE no action;

ALTER TABLE "tract_login_handoffs" ADD CONSTRAINT "tract_login_handoffs_user_id_tract_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."tract_users"("id") ON DELETE cascade ON UPDATE no action;

ALTER TABLE "tract_media_deliveries" ADD CONSTRAINT "tract_media_deliveries_message_id_tract_messages_id_fk" FOREIGN KEY ("message_id") REFERENCES "public"."tract_messages"("id") ON DELETE cascade ON UPDATE no action;

ALTER TABLE "tract_media_deliveries" ADD CONSTRAINT "tract_media_deliveries_user_id_tract_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."tract_users"("id") ON DELETE cascade ON UPDATE no action;

ALTER TABLE "tract_members" ADD CONSTRAINT "tract_members_chat_id_tract_chats_id_fk" FOREIGN KEY ("chat_id") REFERENCES "public"."tract_chats"("id") ON DELETE cascade ON UPDATE no action;

ALTER TABLE "tract_members" ADD CONSTRAINT "tract_members_user_id_tract_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."tract_users"("id") ON DELETE cascade ON UPDATE no action;

ALTER TABLE "tract_message_hidden" ADD CONSTRAINT "tract_message_hidden_message_id_tract_messages_id_fk" FOREIGN KEY ("message_id") REFERENCES "public"."tract_messages"("id") ON DELETE cascade ON UPDATE no action;

ALTER TABLE "tract_message_hidden" ADD CONSTRAINT "tract_message_hidden_user_id_tract_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."tract_users"("id") ON DELETE cascade ON UPDATE no action;

ALTER TABLE "tract_message_views" ADD CONSTRAINT "tract_message_views_message_id_tract_messages_id_fk" FOREIGN KEY ("message_id") REFERENCES "public"."tract_messages"("id") ON DELETE cascade ON UPDATE no action;

ALTER TABLE "tract_message_views" ADD CONSTRAINT "tract_message_views_user_id_tract_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."tract_users"("id") ON DELETE cascade ON UPDATE no action;

ALTER TABLE "tract_messages" ADD CONSTRAINT "tract_messages_chat_id_tract_chats_id_fk" FOREIGN KEY ("chat_id") REFERENCES "public"."tract_chats"("id") ON DELETE cascade ON UPDATE no action;

ALTER TABLE "tract_push_subscriptions" ADD CONSTRAINT "tract_push_subscriptions_user_id_tract_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."tract_users"("id") ON DELETE cascade ON UPDATE no action;

ALTER TABLE "tract_recovery_codes" ADD CONSTRAINT "tract_recovery_codes_user_id_tract_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."tract_users"("id") ON DELETE cascade ON UPDATE no action;

ALTER TABLE "tract_sessions" ADD CONSTRAINT "tract_sessions_user_id_tract_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."tract_users"("id") ON DELETE cascade ON UPDATE no action;

ALTER TABLE "tract_user_devices" ADD CONSTRAINT "tract_user_devices_user_id_tract_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."tract_users"("id") ON DELETE cascade ON UPDATE no action;

CREATE INDEX "tract_channel_optouts_chat" ON "tract_channel_optouts" USING btree ("chat_id");

CREATE INDEX "tract_contact_removals_contact" ON "tract_contact_removals" USING btree ("contact_id");

CREATE INDEX "tract_contacts_contact" ON "tract_contacts" USING btree ("contact_id");

CREATE INDEX "tract_invites_workspace" ON "tract_invites" USING btree ("workspace");

CREATE INDEX "tract_invites_telegram" ON "tract_invites" USING btree ("telegram_id");

CREATE INDEX "tract_media_deliveries_message" ON "tract_media_deliveries" USING btree ("message_id");

CREATE INDEX "tract_members_user" ON "tract_members" USING btree ("user_id");

CREATE INDEX "tract_message_views_user" ON "tract_message_views" USING btree ("user_id");

CREATE INDEX "tract_messages_chat_date" ON "tract_messages" USING btree ("chat_id","created_at");

CREATE INDEX "tract_recovery_codes_user" ON "tract_recovery_codes" USING btree ("user_id");

CREATE INDEX "tract_security_events_created" ON "tract_security_events" USING btree ("created_at");

CREATE INDEX "tract_security_events_kind" ON "tract_security_events" USING btree ("kind");

CREATE INDEX "tract_user_devices_user" ON "tract_user_devices" USING btree ("user_id");

CREATE INDEX "tract_users_workspace" ON "tract_users" USING btree ("workspace");

CREATE UNIQUE INDEX "tract_users_handle_unique" ON "tract_users" USING btree ("handle") WHERE "tract_users"."handle" is not null;

CREATE UNIQUE INDEX "tract_users_email_unique" ON "tract_users" USING btree ("email") WHERE "tract_users"."email" is not null;

-- +goose Down
-- Baseline: dropping the schema is a manual operation.
