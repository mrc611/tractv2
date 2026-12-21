package httpapi

import (
	"context"
	"net/http"
	"strings"
	"time"

	"tract/server/internal/apierr"
	"tract/server/internal/store"
)

// accessChat mirrors TS access(uid, b.chatId): membership required, else
// 403 «Чат недоступен».
func (s *Server) accessChat(ctx context.Context, userID string, body map[string]any) (store.Chat, store.Member, error) {
	chatID, err := apierr.FieldValue(body, "chatId", 160, 1)
	if err != nil {
		return store.Chat{}, store.Member{}, err
	}
	chat, member, ok, err := s.Store.ChatAccess(ctx, userID, chatID)
	if err != nil {
		return store.Chat{}, store.Member{}, err
	}
	if !ok {
		return store.Chat{}, store.Member{}, apierr.Api("Чат недоступен", 403)
	}
	return chat, member, nil
}

// stringList reads a JSON array of strings (non-strings dropped).
func stringList(v any) []string {
	raw, ok := v.([]any)
	if !ok {
		return nil
	}
	out := make([]string, 0, len(raw))
	for _, item := range raw {
		if s, ok := item.(string); ok {
			out = append(out, s)
		}
	}
	return out
}

func uniqueStrings(in []string) []string {
	seen := map[string]bool{}
	out := make([]string, 0, len(in))
	for _, v := range in {
		if !seen[v] {
			seen[v] = true
			out = append(out, v)
		}
	}
	return out
}

// optionalString maps `b.x ?? ""` before value(): missing/null becomes "".
func optionalString(body map[string]any, key string) any {
	if v, ok := body[key]; ok && v != nil {
		return v
	}
	return ""
}

func (s *Server) actionTyping(ctx context.Context, w http.ResponseWriter, body map[string]any, u store.User) error {
	chat, _, err := s.accessChat(ctx, u.ID, body)
	if err != nil {
		return err
	}
	if chat.Kind == "channel" {
		s.writeTractOK(w)
		return nil
	}
	if err := s.Store.SetTyping(ctx, chat.ID, u.ID, time.Now()); err != nil {
		return err
	}
	s.writeTractOK(w)
	return nil
}

func (s *Server) actionChatTimer(ctx context.Context, w http.ResponseWriter, body map[string]any, u store.User) error {
	chat, _, err := s.accessChat(ctx, u.ID, body)
	if err != nil {
		return err
	}
	sec := int(toNumber(body["seconds"]))
	allowed := sec == 0 || sec == 30 || sec == 300 || sec == 3600 || sec == 86400
	if chat.Kind != "secret" || !allowed {
		return apierr.Fail("Недопустимый таймер", 400)
	}
	if err := s.Store.UpdateChatFields(ctx, chat.ID, map[string]any{"timer_seconds": sec}); err != nil {
		return err
	}
	s.writeTractOK(w)
	return nil
}

func (s *Server) actionCreateChat(ctx context.Context, w http.ResponseWriter, body map[string]any, u store.User) error {
	if err := s.rateLimit(ctx, "chat-create:"+u.ID, 60); err != nil {
		return err
	}
	kind, err := apierr.FieldValue(body, "kind", 12, 1)
	if err != nil {
		return err
	}
	if kind == "secret" {
		return apierr.Fail("Секретные чаты создаются только на устройстве", 400)
	}
	if kind != "group" && kind != "direct" {
		return apierr.Fail("Неверный тип чата", 400)
	}
	ids := []string{}
	for _, id := range uniqueStrings(stringList(body["people"])) {
		if id != u.ID {
			ids = append(ids, id)
		}
	}
	if len(ids) == 0 || len(ids) > 60 || (kind != "group" && len(ids) != 1) {
		return apierr.Fail("Выберите участников чата", 400)
	}
	participants, err := s.Store.UsersByIDs(ctx, ids)
	if err != nil {
		return err
	}
	if len(participants) != len(ids) {
		return apierr.Fail("Участник не найден", 400)
	}
	if kind != "group" {
		if id, found, err := s.Store.ExistingRoomWithPeer(ctx, u.ID, ids[0], kind); err != nil {
			return err
		} else if found {
			s.writeTractJSON(w, http.StatusOK, map[string]string{"id": id})
			return nil
		}
	}
	chatID := newUUID()
	name := participants[0].Name
	avatar := participants[0].Avatar
	description := ""
	if kind == "group" {
		if name, err = apierr.FieldValue(body, "name", 70, 2); err != nil {
			return err
		}
		style := "alpine"
		if v, ok := body["style"].(string); ok && (v == "design" || v == "weekend") {
			style = v
		}
		avatar = "group:" + style
		if description, err = apierr.Value(optionalString(body, "description"), 350, 0); err != nil {
			return err
		}
	}
	chat := store.Chat{
		ID: chatID, Name: name, Kind: kind, Avatar: avatar,
		Description: description, Owner: u.ID,
	}
	members := append([]string{u.ID}, ids...)
	if err := s.Store.InsertChat(ctx, chat, members); err != nil {
		return err
	}
	s.writeTractJSON(w, http.StatusOK, map[string]string{"id": chatID})
	return nil
}

func (s *Server) actionCreateChannel(ctx context.Context, w http.ResponseWriter, body map[string]any, u store.User) error {
	// Temporarily disabled in TS as well: channel creation is in
	// development, existing channels keep working.
	return apierr.Fail("Создание каналов пока в разработке", 403)
}

func (s *Server) actionChannelLeave(ctx context.Context, w http.ResponseWriter, body map[string]any, u store.User) error {
	chat, _, err := s.accessChat(ctx, u.ID, body)
	if err != nil {
		return err
	}
	if chat.Kind != "channel" {
		return apierr.Fail("Это не канал", 400)
	}
	if chat.Owner == u.ID {
		return apierr.Fail("Создатель не может покинуть свой канал", 403)
	}
	if err := s.Store.DeleteMember(ctx, chat.ID, u.ID); err != nil {
		return err
	}
	if err := s.Store.AddChannelOptOut(ctx, u.ID, chat.ID); err != nil {
		return err
	}
	s.writeTractOK(w)
	return nil
}

func (s *Server) actionChannelJoin(ctx context.Context, w http.ResponseWriter, body map[string]any, u store.User) error {
	chatID, err := apierr.FieldValue(body, "chatId", 60, 1)
	if err != nil {
		return err
	}
	chat, found, err := s.Store.ChatByID(ctx, chatID)
	if err != nil {
		return err
	}
	if !found || chat.Kind != "channel" {
		return apierr.Fail("Канал не найден", 404)
	}
	if chat.ID != tractChannelID {
		owner, ok, err := s.Store.UserByID(ctx, chat.Owner)
		if err != nil {
			return err
		}
		if !ok || owner.Workspace != u.Workspace {
			return apierr.Fail("Канал не найден", 404)
		}
	}
	if err := s.Store.DeleteChannelOptOut(ctx, u.ID, chatID); err != nil {
		return err
	}
	if err := s.Store.UpsertMembers(ctx, chatID, []string{u.ID}); err != nil {
		return err
	}
	s.writeTractOK(w)
	return nil
}

func (s *Server) actionAddContact(ctx context.Context, w http.ResponseWriter, body map[string]any, u store.User) error {
	if err := s.rateLimit(ctx, "add-contact:"+u.ID, 240); err != nil {
		return err
	}
	userID, err := apierr.FieldValue(body, "userId", 160, 1)
	if err != nil {
		return err
	}
	target, found, err := s.Store.UserByID(ctx, userID)
	if err != nil {
		return err
	}
	if !found || target.ID == u.ID {
		return apierr.Fail("Пользователь не найден", 404)
	}
	if err := s.Store.AddContact(ctx, u.ID, userID); err != nil {
		return err
	}
	s.writeTractOK(w)
	return nil
}

func (s *Server) actionRemoveContact(ctx context.Context, w http.ResponseWriter, body map[string]any, u store.User) error {
	if err := s.rateLimit(ctx, "add-contact:"+u.ID, 240); err != nil {
		return err
	}
	userID, err := apierr.FieldValue(body, "userId", 160, 1)
	if err != nil {
		return err
	}
	if err := s.Store.RemoveContact(ctx, u.ID, userID); err != nil {
		return err
	}
	s.writeTractOK(w)
	return nil
}

// actionMemberState covers read, chat-pin, chat-mute and chat-unread.
func (s *Server) actionMemberState(ctx context.Context, w http.ResponseWriter, body map[string]any, u store.User, action string) error {
	chat, member, err := s.accessChat(ctx, u.ID, body)
	if err != nil {
		return err
	}
	if err := s.Store.SetMemberReadState(ctx, chat.ID, u.ID, action, member.Unread); err != nil {
		return err
	}
	s.writeTractOK(w)
	return nil
}

func (s *Server) actionChatEdit(ctx context.Context, w http.ResponseWriter, body map[string]any, u store.User) error {
	if err := s.rateLimit(ctx, "chat-edit:"+u.ID, 120); err != nil {
		return err
	}
	chat, _, err := s.accessChat(ctx, u.ID, body)
	if err != nil {
		return err
	}
	if chat.Owner != u.ID || (chat.Kind != "group" && chat.Kind != "channel") {
		return apierr.Fail("Редактировать может создатель", 403)
	}
	name, err := apierr.FieldValue(body, "name", 70, 2)
	if err != nil {
		return err
	}
	description, err := apierr.Value(optionalString(body, "description"), 350, 0)
	if err != nil {
		return err
	}
	fields := map[string]any{"name": name, "description": description}
	if style, ok := body["style"].(string); ok && (style == "alpine" || style == "design" || style == "weekend") {
		fields["avatar"] = "group:" + style
	}
	if err := s.Store.UpdateChatFields(ctx, chat.ID, fields); err != nil {
		return err
	}
	if _, hasPeople := body["people"].([]any); hasPeople {
		personIDs := []string{}
		for _, id := range uniqueStrings(stringList(body["people"])) {
			if id != u.ID {
				personIDs = append(personIDs, id)
			}
		}
		if len(personIDs) > 60 {
			return apierr.Fail("Слишком много участников", 400)
		}
		if chat.Kind == "group" {
			ids := uniqueStrings(append([]string{u.ID}, personIDs...))
			found, err := s.Store.UsersByIDs(ctx, ids)
			if err != nil {
				return err
			}
			if len(found) != len(ids) {
				return apierr.Fail("Участник не найден", 400)
			}
			old, err := s.Store.ChatMemberIDs(ctx, chat.ID)
			if err != nil {
				return err
			}
			keep := map[string]bool{}
			for _, id := range ids {
				keep[id] = true
			}
			removed := []string{}
			for _, id := range old {
				if !keep[id] {
					removed = append(removed, id)
				}
			}
			if err := s.Store.DeleteMembers(ctx, chat.ID, removed); err != nil {
				return err
			}
			if err := s.Store.UpsertMembers(ctx, chat.ID, ids); err != nil {
				return err
			}
		}
	}
	s.writeTractOK(w)
	return nil
}

func (s *Server) actionChatDelete(ctx context.Context, w http.ResponseWriter, body map[string]any, u store.User) error {
	chat, _, err := s.accessChat(ctx, u.ID, body)
	if err != nil {
		return err
	}
	if chat.Kind == "saved" {
		return apierr.Fail("Избранное нельзя удалить", 400)
	}
	if chat.Kind == "direct" || chat.Owner == u.ID {
		if err := s.Store.DeleteChat(ctx, chat.ID); err != nil {
			return err
		}
	} else {
		if err := s.Store.DeleteMember(ctx, chat.ID, u.ID); err != nil {
			return err
		}
		if chat.Kind == "channel" {
			if err := s.Store.AddChannelOptOut(ctx, u.ID, chat.ID); err != nil {
				return err
			}
		}
	}
	s.writeTractOK(w)
	return nil
}

// toNumber mirrors JS Number(v): numeric strings parse, everything else 0.
func toNumber(v any) float64 {
	switch n := v.(type) {
	case nil:
		return 0
	case float64:
		return n
	case string:
		var f float64
		var parsed bool
		f, parsed = parseFloat(strings.TrimSpace(n))
		if parsed {
			return f
		}
	}
	return 0
}
