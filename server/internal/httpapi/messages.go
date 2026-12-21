package httpapi

import (
	"context"
	"encoding/json"
	"net/http"
	"regexp"
	"strconv"
	"strings"
	"time"

	"tract/server/internal/apierr"
	"tract/server/internal/richdoc"
	"tract/server/internal/richtext"
	"tract/server/internal/store"
)

var (
	envelopeRe  = regexp.MustCompile(`^(611\.1\.[A-Za-z0-9+/=]+\.[A-Za-z0-9+/=]+|611\.2\.[A-Za-z0-9+/=]+\.[A-Za-z0-9+/=]+\.[A-Za-z0-9+/=]+)$`)
	mediaDataRe = regexp.MustCompile(`(?i)^data:(image/(png|jpeg|webp|gif)|audio/[a-z0-9.+-]+(;\s*codecs=[a-z0-9.,+-]+)?|application/[a-z0-9.+-]+|text/plain);base64,[A-Za-z0-9+/=]+$`)
	stickerRe   = regexp.MustCompile(`^/(animated-emoji/v1|stickers/claude-code/v1)/[A-Za-z0-9_+/\-]+\.tgs$`)
	messageIDRe = regexp.MustCompile(`^[0-9a-f-]{36}$`)
)

var reactionEmoji = map[string]bool{
	"👍": true, "❤️": true, "🔥": true, "😂": true, "🎉": true, "😍": true,
	"👏": true, "😮": true, "😢": true, "🙏": true, "💯": true, "🤝": true,
	"😎": true, "✨": true, "🤔": true, "🥳": true, "🫶": true,
}

// parseFloat mirrors JS Number("...") for the numeric string cases.
func parseFloat(s string) (float64, bool) {
	if s == "" {
		return 0, false
	}
	f, err := strconv.ParseFloat(s, 64)
	if err != nil {
		return 0, false
	}
	return f, true
}

// accessMessage mirrors TS messageAccess + access: the message must exist,
// not be expired, and its chat must be readable by the caller.
func (s *Server) accessMessage(ctx context.Context, userID string, body map[string]any) (store.MessageRow, store.Chat, store.Member, error) {
	id, err := apierr.FieldValue(body, "id", 160, 1)
	if err != nil {
		return store.MessageRow{}, store.Chat{}, store.Member{}, err
	}
	m, found, err := s.Store.MessageByID(ctx, id)
	if err != nil {
		return store.MessageRow{}, store.Chat{}, store.Member{}, err
	}
	if !found || (m.ExpiresAt != nil && !m.ExpiresAt.After(time.Now())) {
		return store.MessageRow{}, store.Chat{}, store.Member{}, apierr.Fail("Сообщение удалено", 404)
	}
	chat, member, ok, err := s.Store.ChatAccess(ctx, userID, m.ChatID)
	if err != nil {
		return store.MessageRow{}, store.Chat{}, store.Member{}, err
	}
	if !ok {
		return store.MessageRow{}, store.Chat{}, store.Member{}, apierr.Api("Чат недоступен", 403)
	}
	return m, chat, member, nil
}

// mediaData mirrors mediaData(): validated data: URL or 400.
func mediaData(input any) (string, error) {
	media, err := apierr.Value(input, 6000000, 1)
	if err != nil {
		return "", err
	}
	if !mediaDataRe.MatchString(media) {
		return "", apierr.Fail("Формат файла не поддерживается", 400)
	}
	return media, nil
}

func stickerMedia(input any) (string, error) {
	raw := ""
	if s, ok := input.(string); ok {
		raw = strings.TrimSpace(s)
	}
	path := raw
	if !strings.HasPrefix(raw, "/") {
		path = "/" + raw
	}
	if !stickerRe.MatchString(path) || strings.Contains(path, "..") {
		return "", apierr.Fail("Неизвестный стикер", 400)
	}
	return path, nil
}

// copiedMedia mirrors copiedMedia(): inline payloads travel along, old
// server-side attachments must be re-uploaded by the device.
func copiedMedia(source *string, supplied any) (*string, error) {
	if source == nil {
		return nil, nil
	}
	if strings.HasPrefix(*source, "data:") {
		return source, nil
	}
	if s, ok := supplied.(string); ok {
		media, err := mediaData(s)
		if err != nil {
			return nil, err
		}
		return &media, nil
	}
	return nil, apierr.Fail("Вложение больше не хранится на сервере. Откройте его на устройстве, где оно сохранено, и отправьте заново.", 409)
}

func signatureMode(body map[string]any) any {
	if v, ok := body["authorSignatureMode"]; ok && v != nil {
		return v
	}
	if v, ok := body["signatureMode"]; ok && v != nil {
		return v
	}
	return nil
}

// channelSignature mirrors channelSignature(): the footer label derives
// from the owner's profile, never from client text.
func channelSignature(mode any, author store.User) (string, error) {
	if mode == nil {
		return "", nil
	}
	s, ok := mode.(string)
	if !ok || s == "" || s == "none" {
		return "", nil
	}
	name := strings.TrimSpace(author.Name)
	if len([]rune(name)) > 80 {
		name = string([]rune(name)[:80])
	}
	if s == "name" {
		return name, nil
	}
	if s == "handle" {
		if author.Handle != nil && *author.Handle != "" {
			return "@" + *author.Handle, nil
		}
		return name, nil
	}
	return "", apierr.Fail("Неверная подпись автора", 400)
}

func (s *Server) articleFromBody(input any) (*richdoc.Doc, string, error) {
	var docInput any = input
	if raw, ok := input.(string); ok {
		if len(raw) > richdoc.MAXJSONChars {
			return nil, "", apierr.Fail("Статья слишком большая", 400)
		}
		var parsed any
		if err := json.Unmarshal([]byte(raw), &parsed); err != nil {
			return nil, "", apierr.Fail("Повреждённый документ статьи", 400)
		}
		docInput = parsed
	}
	doc := richdoc.Parse(docInput)
	if doc == nil {
		return nil, "", apierr.Fail("Пустой или повреждённый документ статьи", 400)
	}
	return doc, doc.Text(), nil
}

func (s *Server) actionSend(ctx context.Context, w http.ResponseWriter, body map[string]any, u store.User) error {
	if err := s.rateLimit(ctx, "send:"+u.ID, 600); err != nil {
		return err
	}
	chat, _, err := s.accessChat(ctx, u.ID, body)
	if err != nil {
		return err
	}
	if chat.Kind == "secret" {
		return apierr.Fail("Секретные сообщения передаются напрямую между устройствами", 400)
	}
	if chat.Kind == "channel" && chat.Owner != u.ID {
		return apierr.Fail("Только создатель канала может публиковать сообщения", 403)
	}
	messageType := "text"
	if v, ok := body["type"]; ok && v != nil {
		if messageType, err = apierr.Value(v, 20, 1); err != nil {
			return err
		}
	}
	richRaw, hasRich := body["richJson"]
	wantsArticle := hasRich && richRaw != nil
	var article *richdoc.Doc
	if wantsArticle {
		if chat.Kind != "channel" || chat.Owner != u.ID {
			return apierr.Fail("Статья доступна только владельцу канала", 403)
		}
		if messageType != "text" {
			return apierr.Fail("Статья не может иметь отдельный тип вложения", 400)
		}
		var articleText string
		article, articleText, err = s.articleFromBody(richRaw)
		if err != nil {
			return err
		}
		if articleText == "" {
			return apierr.Fail("Статья пустая", 400)
		}
	}
	var text string
	if article != nil {
		text = article.Text()
	} else {
		limit := 6000
		switch chat.Kind {
		case "channel":
			limit = 10000
		case "secret":
			limit = 20000
		}
		if text, err = apierr.Value(optionalString(body, "text"), limit, 0); err != nil {
			return err
		}
	}
	if messageType != "text" && messageType != "photo" && messageType != "file" && messageType != "voice" && messageType != "video" {
		return apierr.Fail("Неверный формат сообщения", 400)
	}
	if messageType != "text" {
		if err := s.rateLimit(ctx, "media-send:"+u.ID, 30); err != nil {
			return err
		}
	}
	if messageType == "text" && text == "" {
		return apierr.Fail("Введите сообщение", 400)
	}
	id := newUUID()
	if rawID, ok := body["id"].(string); ok && messageIDRe.MatchString(rawID) {
		id = rawID
	}
	var media *string
	if messageType != "text" {
		m, err := s.resolveAttachmentMedia(ctx, u.ID, chat.ID, id, messageType, body["media"])
		if err != nil {
			return err
		}
		media = m
	}
	if messageType == "photo" && media != nil && strings.HasPrefix(*media, "data:") && !strings.HasPrefix(*media, "data:image/") {
		return apierr.Fail("Выберите изображение", 400)
	}
	if messageType == "voice" && (media == nil || !strings.HasPrefix(*media, "data:audio/")) {
		return apierr.Fail("Неверная аудиозапись", 400)
	}
	var replyTo *string
	if r, ok := body["replyTo"].(string); ok {
		replyTo = &r
	}
	if replyTo != nil {
		parent, parentChat, _, err := func() (store.MessageRow, store.Chat, store.Member, error) {
			ref := map[string]any{"id": *replyTo}
			return s.accessMessage(ctx, u.ID, ref)
		}()
		if err != nil {
			return err
		}
		if parentChat.ID != chat.ID {
			return apierr.Fail("Сообщение из другого чата", 400)
		}
		_ = parent
	}
	authorSignature := ""
	if chat.Kind == "channel" {
		authorSignature, err = channelSignature(signatureMode(body), u)
		if err != nil {
			return err
		}
	}
	var fileName *string
	if v, ok := body["fileName"]; ok && v != nil {
		name, err := apierr.Value(v, 160, 1)
		if err != nil {
			return err
		}
		fileName = &name
	}
	duration := int(toNumber(body["duration"]))
	if duration < 0 {
		duration = 0
	}
	if duration > 600 {
		duration = 600
	}
	var richJSON *string
	if article != nil {
		encoded, err := article.Marshal()
		if err != nil {
			return err
		}
		richJSON = &encoded
	}
	inserted, err := s.Store.InsertMessage(ctx, store.SendParams{
		ID: id, ChatID: chat.ID, SenderID: u.ID, Text: text, Type: messageType,
		Media: media, FileName: fileName, Duration: duration, ReplyTo: replyTo,
		AuthorSignature: authorSignature, RichJSON: richJSON,
		Encrypted: chat.Kind == "secret",
	})
	if err != nil {
		return err
	}
	if inserted {
		if media != nil && messageType == "file" {
			if err := s.Store.MessageDeliveryAdd(ctx, id, u.ID); err != nil {
				return err
			}
		}
		if chat.Kind == "channel" {
			if err := s.Store.MessageViewAdd(ctx, []string{id}, u.ID); err != nil {
				return err
			}
		}
		if err := s.Store.IncrementUnread(ctx, chat.ID, u.ID); err != nil {
			return err
		}
		// First message in a direct chat makes the peer the sender's
		// contact (idempotent thereafter).
		if chat.Kind == "direct" {
			if peer, found, err := s.Store.DirectPeerOf(ctx, chat.ID, u.ID); err != nil {
				return err
			} else if found {
				if err := s.Store.AddContact(ctx, u.ID, peer); err != nil {
					return err
				}
			}
		}
	}
	if err := s.Store.ClearTyping(ctx, chat.ID, u.ID); err != nil {
		return err
	}
	s.scheduleChatPush(ctx, chat, u)
	s.writeTractJSON(w, http.StatusOK, map[string]string{"id": id})
	return nil
}

func (s *Server) actionEditOrDeleteMessage(ctx context.Context, w http.ResponseWriter, body map[string]any, u store.User, action string) error {
	m, chat, _, err := s.accessMessage(ctx, u.ID, body)
	if err != nil {
		return err
	}
	if action == "delete-message" {
		if chat.Kind == "channel" && chat.Owner != u.ID {
			return apierr.Fail("Только создатель канала управляет его сообщениями", 403)
		}
		if err := s.Store.DeleteMessage(ctx, m.ID); err != nil {
			return err
		}
		if chat.PinID != nil && *chat.PinID == m.ID {
			if err := s.Store.SetChatPin(ctx, chat.ID, nil, ""); err != nil {
				return err
			}
		}
		s.writeTractOK(w)
		return nil
	}
	if m.SenderID != u.ID {
		return apierr.Fail("Можно изменять только свои сообщения", 403)
	}
	mediaRaw, hasMedia := body["media"].(string)
	replacesMedia := hasMedia && mediaRaw != ""
	richRaw, hasRich := body["richJson"]
	wantsArticle := hasRich && richRaw != nil
	var article *richdoc.Doc
	if wantsArticle {
		if chat.Kind != "channel" || chat.Owner != u.ID {
			return apierr.Fail("Статья доступна только владельцу канала", 403)
		}
		var articleText string
		article, articleText, err = s.articleFromBody(richRaw)
		if err != nil {
			return err
		}
		if articleText == "" && !replacesMedia && m.Media == nil {
			return apierr.Fail("Статья пустая", 400)
		}
	}
	var text string
	if article != nil {
		text = article.Text()
	} else {
		limit := 6000
		switch chat.Kind {
		case "channel":
			limit = 10000
		case "secret":
			limit = 20000
		}
		min := 0
		if chat.Kind == "secret" || (!replacesMedia && m.Media == nil) {
			min = 1
		}
		raw := ""
		if v, ok := body["text"].(string); ok {
			raw = v
		}
		if text, err = apierr.Value(raw, limit, min); err != nil {
			return err
		}
	}
	if chat.Kind == "secret" && !envelopeRe.MatchString(text) {
		return apierr.Fail("Требуется шифрование", 400)
	}
	params := store.EditParams{Text: text}
	if hasRich {
		params.RichJSONSet = true
		if article != nil {
			encoded, err := article.Marshal()
			if err != nil {
				return err
			}
			params.RichJSON = &encoded
		}
	} else if m.RichJSON != nil {
		params.RichJSONSet = true
		params.RichJSON = nil
	}
	if mode := signatureMode(body); chat.Kind == "channel" && mode != nil {
		sig, err := channelSignature(mode, u)
		if err != nil {
			return err
		}
		params.AuthorSignature = &sig
	}
	if hasMedia && mediaRaw != "" {
		nextType := "text"
		if v, ok := body["type"]; ok && v != nil {
			if nextType, err = apierr.Value(v, 20, 1); err != nil {
				return err
			}
		}
		if nextType != "photo" && nextType != "file" && nextType != "video" {
			return apierr.Fail("Недопустимый тип вложения", 400)
		}
		media, err := s.resolveAttachmentMedia(ctx, u.ID, chat.ID, m.ID, nextType, mediaRaw)
		if err != nil {
			return err
		}
		params.Media = media
		params.Type = nextType
		if v, ok := body["fileName"]; ok && v != nil {
			name, err := apierr.Value(v, 300, 1)
			if err != nil {
				return err
			}
			params.FileName = &name
		}
		params.MediaVersionBump = true
		if err := s.Store.MessageDeliveriesDrop(ctx, m.ID); err != nil {
			return err
		}
	}
	if err := s.Store.EditMessage(ctx, m.ID, params); err != nil {
		return err
	}
	s.writeTractOK(w)
	return nil
}

func (s *Server) actionDeleteMessages(ctx context.Context, w http.ResponseWriter, body map[string]any, u store.User) error {
	if err := s.rateLimit(ctx, "delete-many:"+u.ID, 120); err != nil {
		return err
	}
	chat, _, err := s.accessChat(ctx, u.ID, body)
	if err != nil {
		return err
	}
	if chat.Kind == "secret" {
		return apierr.Fail("Секретные сообщения удаляются только на устройстве", 400)
	}
	scope := "everyone"
	if v, ok := body["scope"].(string); ok && v == "me" {
		scope = "me"
	}
	var ids []string
	if raw, ok := body["ids"].([]any); ok {
		ids = []string{}
		for _, id := range uniqueStrings(stringList(raw)) {
			ids = append(ids, id)
		}
		if len(ids) > 500 {
			ids = ids[:500]
		}
	}
	if scope == "me" {
		rows, err := s.Store.MessageIDsInChat(ctx, chat.ID, ids, 20000)
		if err != nil {
			return err
		}
		if err := s.Store.HideMessages(ctx, u.ID, rows); err != nil {
			return err
		}
		s.writeTractJSON(w, http.StatusOK, map[string]any{"ok": true, "removed": len(rows)})
		return nil
	}
	if chat.Kind == "channel" && chat.Owner != u.ID {
		return apierr.Fail("Только создатель канала управляет его сообщениями", 403)
	}
	if err := s.Store.DeleteMessagesInChat(ctx, chat.ID, ids); err != nil {
		return err
	}
	if chat.PinID != nil {
		exists, err := s.Store.PinStillExists(ctx, *chat.PinID)
		if err != nil {
			return err
		}
		if !exists {
			if err := s.Store.SetChatPin(ctx, chat.ID, nil, ""); err != nil {
				return err
			}
		}
	}
	s.writeTractOK(w)
	return nil
}

func (s *Server) actionReact(ctx context.Context, w http.ResponseWriter, body map[string]any, u store.User) error {
	m, _, _, err := s.accessMessage(ctx, u.ID, body)
	if err != nil {
		return err
	}
	emoji, err := apierr.FieldValue(body, "emoji", 12, 1)
	if err != nil {
		return err
	}
	if !reactionEmoji[emoji] {
		return apierr.Fail("Неизвестная реакция", 400)
	}
	found, err := s.Store.ToggleReaction(ctx, m.ID, u.ID, emoji)
	if err != nil {
		return err
	}
	if !found {
		return apierr.Fail("Сообщение удалено", 404)
	}
	s.writeTractOK(w)
	return nil
}

func (s *Server) actionPinMessage(ctx context.Context, w http.ResponseWriter, body map[string]any, u store.User) error {
	m, chat, _, err := s.accessMessage(ctx, u.ID, body)
	if err != nil {
		return err
	}
	if (chat.Kind == "group" || chat.Kind == "channel") && chat.Owner != u.ID {
		return apierr.Fail("Только создатель чата может закреплять сообщения", 403)
	}
	var text string
	if m.Encrypted {
		text = "Секретное сообщение"
	} else {
		base := m.Text
		if chat.Kind == "channel" || chat.Kind == "saved" {
			base = richtext.StripRichText(m.Text)
		}
		text = base
		if text == "" && m.FileName != nil {
			text = *m.FileName
		}
		if text == "" {
			text = "Вложение"
		}
	}
	if r := []rune(text); len(r) > 180 {
		text = string(r[:180])
	}
	if err := s.Store.SetChatPin(ctx, chat.ID, &m.ID, text); err != nil {
		return err
	}
	s.writeTractOK(w)
	return nil
}

func (s *Server) actionForwardMessage(ctx context.Context, w http.ResponseWriter, body map[string]any, u store.User) error {
	if err := s.rateLimit(ctx, "forward:"+u.ID, 300); err != nil {
		return err
	}
	m, source, _, err := s.accessMessage(ctx, u.ID, body)
	if err != nil {
		return err
	}
	dest, _, err := s.accessChat(ctx, u.ID, body)
	if err != nil {
		return err
	}
	if m.Encrypted || dest.Kind == "secret" {
		return apierr.Fail("Секретные сообщения нельзя пересылать", 400)
	}
	var media *string
	if m.Type == "sticker" {
		path, err := stickerMedia(m.Media)
		if err != nil {
			return err
		}
		media = &path
	} else if media, err = copiedMedia(m.Media, body["media"]); err != nil {
		return err
	}
	senderName := ""
	if sender, ok, err := s.Store.UserByID(ctx, m.SenderID); err != nil {
		return err
	} else if ok {
		senderName = sender.Name
	}
	text := m.Text
	if source.Kind == "channel" && dest.Kind != "channel" && dest.Kind != "saved" {
		text = richtext.StripRichText(m.Text)
	}
	var richJSON *string
	if dest.Kind == "channel" {
		richJSON = m.RichJSON
	}
	forwardedFrom := senderName
	if m.ForwardedFrom != nil && *m.ForwardedFrom != "" {
		forwardedFrom = *m.ForwardedFrom
	}
	if forwardedFrom == "" {
		forwardedFrom = "Пользователь"
	}
	authorSignature := ""
	if dest.Kind == "channel" {
		authorSignature, err = channelSignature(signatureMode(body), u)
		if err != nil {
			return err
		}
	}
	id := newUUID()
	inserted, err := s.Store.InsertMessage(ctx, store.SendParams{
		ID: id, ChatID: dest.ID, SenderID: u.ID, Text: text, Type: m.Type,
		Media: media, FileName: m.FileName, Duration: m.Duration,
		ForwardedFrom: &forwardedFrom, AuthorSignature: authorSignature,
		RichJSON: richJSON,
	})
	if err != nil {
		return err
	}
	if inserted {
		if media != nil {
			if err := s.Store.MessageDeliveryAdd(ctx, id, u.ID); err != nil {
				return err
			}
		}
		if dest.Kind == "channel" {
			if err := s.Store.MessageViewAdd(ctx, []string{id}, u.ID); err != nil {
				return err
			}
		}
		if err := s.Store.IncrementUnread(ctx, dest.ID, u.ID); err != nil {
			return err
		}
	}
	s.scheduleChatPush(ctx, dest, u)
	s.writeTractJSON(w, http.StatusOK, map[string]string{"id": id})
	return nil
}

func (s *Server) actionSaveMessage(ctx context.Context, w http.ResponseWriter, body map[string]any, u store.User) error {
	if err := s.rateLimit(ctx, "save:"+u.ID, 300); err != nil {
		return err
	}
	m, _, _, err := s.accessMessage(ctx, u.ID, body)
	if err != nil {
		return err
	}
	if m.Encrypted {
		return apierr.Fail("Секретные сообщения нельзя пересылать", 400)
	}
	savedID, found, err := s.Store.SavedChatID(ctx, u.ID)
	if err != nil {
		return err
	}
	if !found {
		return apierr.Fail("Избранное не найдено", 404)
	}
	var media *string
	if m.Type == "sticker" {
		path, err := stickerMedia(m.Media)
		if err != nil {
			return err
		}
		media = &path
	} else if media, err = copiedMedia(m.Media, body["media"]); err != nil {
		return err
	}
	if _, err := s.Store.InsertMessage(ctx, store.SendParams{
		ID: newUUID(), ChatID: savedID, SenderID: u.ID, Text: m.Text,
		Type: m.Type, Media: media, FileName: m.FileName, Duration: m.Duration,
		RichJSON: m.RichJSON, Edited: m.Edited, ForwardedFrom: m.ForwardedFrom,
	}); err != nil {
		return err
	}
	s.writeTractOK(w)
	return nil
}

func (s *Server) actionMarkViews(ctx context.Context, w http.ResponseWriter, body map[string]any, u store.User) error {
	if err := s.rateLimit(ctx, "views:"+u.ID, 3000); err != nil {
		return err
	}
	requested := []string{}
	for _, id := range stringList(body["ids"]) {
		if len(id) <= 160 {
			requested = append(requested, id)
		}
	}
	if single, ok := body["id"].(string); ok && len(single) <= 160 {
		requested = append(requested, single)
	}
	ids := uniqueStrings(requested)
	if len(ids) > 100 {
		ids = ids[:100]
	}
	if len(ids) == 0 {
		s.writeTractJSON(w, http.StatusOK, map[string]any{"ok": true, "ids": []string{}})
		return nil
	}
	valid, err := s.Store.ChannelMessagesVisible(ctx, u.ID, ids)
	if err != nil {
		return err
	}
	if err := s.Store.MessageViewAdd(ctx, valid, u.ID); err != nil {
		return err
	}
	s.writeTractJSON(w, http.StatusOK, map[string]any{"ok": true, "ids": valid})
	return nil
}
