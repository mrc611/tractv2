-- +goose Up
-- Keep pre-migration history untouched until device imports are verified.
-- +goose StatementBegin
CREATE FUNCTION tract_channel_history_only() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NOT EXISTS (SELECT 1 FROM tract_chats WHERE id = NEW.chat_id AND kind = 'channel') THEN
   RAISE EXCEPTION 'private messages are device-only';
 END IF;
 RETURN NEW;
END;
$$;
-- +goose StatementEnd
CREATE TRIGGER tract_channel_history_only BEFORE INSERT OR UPDATE OF chat_id, text, media, file_name, rich_json
ON tract_messages FOR EACH ROW EXECUTE FUNCTION tract_channel_history_only();

-- +goose Down
DROP TRIGGER tract_channel_history_only ON tract_messages;
DROP FUNCTION tract_channel_history_only();
