package httpapi

import (
	"context"
	"net/http"
	"regexp"
	"strings"
	"time"

	"tract/server/internal/apierr"
	"tract/server/internal/secretrelay"
	"tract/server/internal/snapshot"
	"tract/server/internal/store"
)

var (
	deviceIDPattern = regexp.MustCompile(`^[A-Za-z0-9_-]{1,80}$`)
	secretChatIDRe  = regexp.MustCompile(`^[0-9a-f-]{36}$`)
	inviteTextRe    = regexp.MustCompile(`^[A-Za-z0-9-]{1,160}$`)
	secretKinds     = map[string]bool{
		"invite": true, "message": true, "edit": true, "delete": true, "chat-delete": true,
	}
)

// optionalDeviceID reads an optional trimmed device id (null when absent).
func optionalDeviceID(body map[string]any, key string) (*string, error) {
	raw, ok := body[key].(string)
	if !ok || strings.TrimSpace(raw) == "" {
		return nil, nil
	}
	id, err := apierr.Value(strings.TrimSpace(raw), 80, 1)
	if err != nil {
		return nil, err
	}
	if !deviceIDPattern.MatchString(id) {
		return nil, apierr.Fail("Некорректный идентификатор устройства", 400)
	}
	return &id, nil
}

// actionSecretSend validates the envelope addressing and stores it in the
// RAM-only relay. Nothing about a secret chat reaches PostgreSQL.
func (s *Server) actionSecretSend(ctx context.Context, w http.ResponseWriter, body map[string]any, u store.User) error {
	if err := s.rateLimit(ctx, "secret-send:"+u.ID, 1800); err != nil {
		return err
	}
	toUser, err := apierr.FieldValue(body, "toUser", 160, 1)
	if err != nil {
		return err
	}
	kind, err := apierr.FieldValue(body, "kind", 12, 1)
	if err != nil {
		return err
	}
	chatID, err := apierr.FieldValue(body, "chatId", 60, 1)
	if err != nil {
		return err
	}
	var messageID *string
	if raw, ok := body["messageId"].(string); ok && raw != "" {
		id, err := apierr.Value(raw, 60, 1)
		if err != nil {
			return err
		}
		messageID = &id
	}
	text := ""
	if raw, ok := body["text"].(string); ok {
		if text, err = apierr.Value(raw, 20000, 0); err != nil {
			return err
		}
	}
	toDeviceID, err := optionalDeviceID(body, "toDeviceId")
	if err != nil {
		return err
	}
	fromDeviceID, err := optionalDeviceID(body, "fromDeviceId")
	if err != nil {
		return err
	}
	if !secretKinds[kind] {
		return apierr.Fail("Неверный тип секретного события", 400)
	}
	if !secretChatIDRe.MatchString(chatID) {
		return apierr.Fail("Неверный секретный чат", 400)
	}
	if (kind == "message" || kind == "edit") && !envelopeRe.MatchString(text) {
		s.Store.LogSecurity(ctx, "secret_bad_envelope", &u.ID, clientIPFrom(ctx), &kind)
		return apierr.Fail("Секретное сообщение должно быть зашифровано", 400)
	}
	if (kind == "edit" || kind == "delete") && messageID == nil {
		return apierr.Fail("Не указано сообщение", 400)
	}
	if kind == "invite" && text != "" && !inviteTextRe.MatchString(text) {
		return apierr.Fail("Неверное приглашение в секретный чат", 400)
	}
	target, found, err := s.Store.UserByID(ctx, toUser)
	if err != nil {
		return err
	}
	if !found {
		return apierr.Fail("Получатель не найден", 404)
	}
	if toDeviceID != nil {
		addressed := false
		if *toDeviceID == "primary" {
			addressed = target.PublicKey != nil && *target.PublicKey != ""
		} else {
			_, addressed, err = s.Store.UserDeviceByID(ctx, target.ID, *toDeviceID)
			if err != nil {
				return err
			}
		}
		if !addressed {
			return apierr.Fail("Получатель не найден", 404)
		}
	}
	if s.Relay == nil {
		return apierr.Api("Не удалось сохранить изменения. Попробуйте ещё раз.", 500)
	}
	s.Relay.Put(secretrelay.Envelope{
		ID: newUUID(), From: u.ID, FromDeviceID: fromDeviceID, To: toUser,
		ToDeviceID: toDeviceID, Kind: kind, ChatID: chatID,
		MessageID: messageID, Text: text,
	}, time.Now())
	s.Hub.Publish(u.Workspace)
	s.writeTractOK(w)
	return nil
}

func (s *Server) actionSecretFetch(ctx context.Context, w http.ResponseWriter, body map[string]any, u store.User) error {
	if err := s.rateLimit(ctx, "secret-fetch:"+u.ID, 1800); err != nil {
		return err
	}
	queueIDs, err := s.secretQueues(ctx, body, u)
	if err != nil {
		return err
	}
	if s.Relay == nil {
		return apierr.Api("Не удалось сохранить изменения. Попробуйте ещё раз.", 500)
	}
	fetch := s.Relay.Take
	if body["durable"] == true {
		fetch = s.Relay.Peek
	}
	items := fetch(u.ID, queueIDs, time.Now())
	senderIDs := make([]string, 0, len(items))
	seen := map[string]bool{}
	for _, item := range items {
		if !seen[item.From] {
			seen[item.From] = true
			senderIDs = append(senderIDs, item.From)
		}
	}
	senders := []snapshot.PersonOut{}
	if len(senderIDs) > 0 {
		rows, err := s.Store.UsersByIDs(ctx, senderIDs)
		if err != nil {
			return err
		}
		senders, err = s.Snapshot.People(ctx, rows, u, map[string]bool{})
		if err != nil {
			return err
		}
		for i := range senders {
			senders[i].WorkspaceMember = nil
		}
	}
	if items == nil {
		items = []secretrelay.Item{}
	}
	s.writeTractJSON(w, http.StatusOK, map[string]any{"items": items, "senders": senders})
	return nil
}

func (s *Server) actionSecretAck(ctx context.Context, w http.ResponseWriter, body map[string]any, u store.User) error {
	if err := s.rateLimit(ctx, "secret-ack:"+u.ID, 600); err != nil {
		return err
	}
	if s.Relay != nil && body["durable"] == true {
		queues, err := s.secretQueues(ctx, body, u)
		if err != nil {
			return err
		}
		s.Relay.Ack(u.ID, queues, stringList(body["ids"]))
	}
	s.writeTractOK(w)
	return nil
}

func stringPtr(v string) *string { return &v }

func (s *Server) secretQueues(ctx context.Context, body map[string]any, u store.User) ([]*string, error) {
	deviceID, err := optionalDeviceID(body, "deviceId")
	if err != nil {
		return nil, err
	}
	var queueIDs []*string
	switch {
	case deviceID == nil:
		queueIDs = []*string{nil, stringPtr("primary")}
	case *deviceID == "primary":
		queueIDs = []*string{stringPtr("primary"), nil}
	default:
		queueIDs = []*string{deviceID}
		// The device that owns the legacy primary key also drains the
		// legacy queues so pre-upgrade envelopes are not stranded.
		ownKey, found, err := s.Store.UserDeviceByID(ctx, u.ID, *deviceID)
		if err != nil {
			return nil, err
		}
		if found && u.PublicKey != nil && ownKey == *u.PublicKey {
			queueIDs = append(queueIDs, stringPtr("primary"), nil)
		}
	}
	return queueIDs, nil
}
