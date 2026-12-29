package httpapi

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/url"
	"regexp"
	"strconv"
	"strings"

	"tract/server/internal/apierr"
	"tract/server/internal/filestore"
	"tract/server/internal/store"
)

const (
	// Chunked uploads keep every request small so nginx/Caddy proxies and the
	// browser never buffer a 4 GB body. The client uses 8 MB chunks; the
	// server accepts up to 24 MB to leave room for retries/proxies.
	uploadChunkSize  = 8 << 20
	uploadChunkLimit = 24 << 20
)

var fileIDRe = regexp.MustCompile(`^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$`)

func sameOrigin(r *http.Request) bool {
	if fs := r.Header.Get("Sec-Fetch-Site"); fs != "" && fs != "same-origin" && fs != "none" {
		return false
	}
	origin := r.Header.Get("Origin")
	if origin == "" {
		return true
	}
	u, err := url.Parse(origin)
	if err != nil {
		return false
	}
	for _, h := range []string{r.Host, r.Header.Get("Host"), r.Header.Get("X-Forwarded-Host")} {
		if h != "" && h == u.Host {
			return true
		}
	}
	return false
}

func (s *Server) uploadUser(w http.ResponseWriter, r *http.Request) (store.User, bool) {
	u, ok, err := s.sessionUser(r)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "Не удалось загрузить файл"})
		return store.User{}, false
	}
	if !ok {
		writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "Требуется вход"})
		return store.User{}, false
	}
	if banned, err := s.banFor(r.Context(), u.ID, ""); err != nil || banned {
		if banned {
			writeJSON(w, http.StatusForbidden, map[string]string{"error": banMessage})
		} else {
			writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "Не удалось загрузить файл"})
		}
		return store.User{}, false
	}
	return u, true
}

func cleanFileName(name string) string {
	name = strings.TrimSpace(name)
	name = strings.Map(func(r rune) rune {
		if r < 32 || r == 0x7f || r == '/' || r == '\\' {
			return -1
		}
		return r
	}, name)
	runes := []rune(name)
	if len(runes) > 255 {
		runes = runes[:255]
	}
	name = strings.TrimSpace(string(runes))
	if name == "" {
		name = "file"
	}
	return name
}

func cleanMime(mime string) string {
	mime = strings.ToLower(strings.TrimSpace(mime))
	if i := strings.IndexByte(mime, ';'); i >= 0 {
		mime = strings.TrimSpace(mime[:i])
	}
	if mime == "" || len(mime) > 127 || strings.ContainsAny(mime, "\r\n") {
		return "application/octet-stream"
	}
	return mime
}

func mediaKind(mime string) string {
	mime = strings.ToLower(mime)
	switch mime {
	case "image/png", "image/jpeg", "image/webp", "image/gif":
		return "photo"
	}
	if strings.HasPrefix(mime, "video/") {
		return "video"
	}
	if strings.HasPrefix(mime, "audio/") {
		return "audio"
	}
	return "file"
}

type uploadInitRequest struct {
	ID       string `json:"id"`
	ChatID   string `json:"chatId"`
	FileName string `json:"fileName"`
	Mime     string `json:"mime"`
	Size     int64  `json:"size"`
}

func (s *Server) handleFileInit(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "private, no-store")
	if !sameOrigin(r) {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "Запрос с другого сайта запрещён"})
		return
	}
	if s.Files == nil {
		writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": "Загрузка файлов недоступна"})
		return
	}
	u, ok := s.uploadUser(w, r)
	if !ok {
		return
	}
	var body uploadInitRequest
	if err := json.NewDecoder(io.LimitReader(r.Body, 64<<10)).Decode(&body); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "Некорректный запрос"})
		return
	}
	id := strings.ToLower(strings.TrimSpace(body.ID))
	chatID := strings.TrimSpace(body.ChatID)
	if !fileIDRe.MatchString(id) {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "Некорректный идентификатор файла"})
		return
	}
	if body.Size <= 0 {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "Файл пустой"})
		return
	}
	if body.Size > filestore.MaxFileSize {
		writeJSON(w, http.StatusRequestEntityTooLarge, map[string]string{"error": "Размер файла не должен превышать 4 ГБ"})
		return
	}
	chat, _, member, err := s.Store.ChatAccess(r.Context(), u.ID, chatID)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "Не удалось загрузить файл"})
		return
	}
	if !member {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "Чат недоступен"})
		return
	}
	if chat.Kind != "channel" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "Личные вложения передаются только в зашифрованном виде"})
		return
	}
	if chat.Kind == "channel" && chat.Owner != u.ID {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "Только создатель канала может публиковать сообщения"})
		return
	}
	// The id doubles as the future message id; it must not belong to someone
	// else's message (an edit of your own message may replace its media).
	if existing, found, err := s.Store.MessageByID(r.Context(), id); err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "Не удалось загрузить файл"})
		return
	} else if found && (existing.SenderID != u.ID || existing.ChatID != chat.ID) {
		writeJSON(w, http.StatusConflict, map[string]string{"error": "Идентификатор уже занят"})
		return
	}
	if meta, err := s.Files.Meta(id); err == nil && meta.OwnerID != u.ID {
		writeJSON(w, http.StatusConflict, map[string]string{"error": "Идентификатор уже занят"})
		return
	}
	meta := filestore.Meta{
		ID:       id,
		OwnerID:  u.ID,
		ChatID:   chat.ID,
		FileName: cleanFileName(body.FileName),
		Mime:     cleanMime(body.Mime),
		Size:     body.Size,
	}
	if err := s.Files.Init(meta); err != nil {
		if errors.Is(err, filestore.ErrTooLarge) {
			writeJSON(w, http.StatusRequestEntityTooLarge, map[string]string{"error": "Размер файла не должен превышать 4 ГБ"})
			return
		}
		s.log().Error("upload init failed", "error", err)
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "Не удалось загрузить файл"})
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"id":        id,
		"chunkSize": uploadChunkSize,
		"maxSize":   filestore.MaxFileSize,
		"kind":      mediaKind(meta.Mime),
	})
}

func (s *Server) pendingUpload(w http.ResponseWriter, r *http.Request, userID string) (string, filestore.Meta, bool) {
	if s.Files == nil {
		writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": "Загрузка файлов недоступна"})
		return "", filestore.Meta{}, false
	}
	id := strings.ToLower(r.PathValue("id"))
	if !fileIDRe.MatchString(id) {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "Некорректный идентификатор файла"})
		return "", filestore.Meta{}, false
	}
	meta, err := s.Files.Pending(id)
	if err != nil {
		if errors.Is(err, filestore.ErrNotFound) {
			writeJSON(w, http.StatusNotFound, map[string]string{"error": "Загрузка не найдена"})
		} else {
			writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "Не удалось загрузить файл"})
		}
		return "", filestore.Meta{}, false
	}
	if meta.OwnerID != userID {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "Нет доступа к загрузке"})
		return "", filestore.Meta{}, false
	}
	chat, _, member, err := s.Store.ChatAccess(r.Context(), userID, meta.ChatID)
	if err != nil || !member || chat.Kind != "channel" || chat.Owner != userID {
		writeJSON(w, 403, map[string]string{"error": "Загрузка недоступна"})
		return "", filestore.Meta{}, false
	}
	return id, meta, true
}

func (s *Server) handleFileChunk(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "private, no-store")
	if !sameOrigin(r) {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "Запрос с другого сайта запрещён"})
		return
	}
	u, ok := s.uploadUser(w, r)
	if !ok {
		return
	}
	id, meta, ok := s.pendingUpload(w, r, u.ID)
	if !ok {
		return
	}
	offset, err := strconv.ParseInt(strings.TrimSpace(r.URL.Query().Get("offset")), 10, 64)
	if err != nil || offset < 0 || offset > meta.Size {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "Некорректное смещение"})
		return
	}
	if r.ContentLength > uploadChunkLimit {
		writeJSON(w, http.StatusRequestEntityTooLarge, map[string]string{"error": "Слишком большой фрагмент"})
		return
	}
	data, err := io.ReadAll(io.LimitReader(r.Body, uploadChunkLimit+1))
	if err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "Не удалось загрузить фрагмент"})
		return
	}
	if len(data) == 0 {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "Пустой фрагмент"})
		return
	}
	if len(data) > uploadChunkLimit {
		writeJSON(w, http.StatusRequestEntityTooLarge, map[string]string{"error": "Слишком большой фрагмент"})
		return
	}
	received, err := s.Files.WriteChunk(id, offset, data)
	if err != nil {
		switch {
		case errors.Is(err, filestore.ErrBadOffset):
			writeJSON(w, http.StatusConflict, map[string]string{"error": "Фрагмент выходит за размер файла"})
		case errors.Is(err, filestore.ErrNotUploaded):
			writeJSON(w, http.StatusNotFound, map[string]string{"error": "Загрузка не найдена"})
		default:
			s.log().Error("upload chunk failed", "error", err)
			writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "Не удалось загрузить фрагмент"})
		}
		return
	}
	writeJSON(w, http.StatusOK, map[string]int64{"received": received, "size": meta.Size})
}

func (s *Server) handleFileComplete(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "private, no-store")
	if !sameOrigin(r) {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "Запрос с другого сайта запрещён"})
		return
	}
	u, ok := s.uploadUser(w, r)
	if !ok {
		return
	}
	id, _, ok := s.pendingUpload(w, r, u.ID)
	if !ok {
		return
	}
	meta, err := s.Files.Complete(id)
	if err != nil {
		switch {
		case errors.Is(err, filestore.ErrNotUploaded):
			writeJSON(w, http.StatusNotFound, map[string]string{"error": "Загрузка не найдена"})
		case errors.Is(err, filestore.ErrIncomplete):
			writeJSON(w, http.StatusConflict, map[string]string{"error": "Файл загружен не полностью"})
		default:
			s.log().Error("upload complete failed", "error", err)
			writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "Не удалось сохранить файл"})
		}
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"id":       meta.ID,
		"url":      "/api/media/" + meta.ID,
		"size":     meta.Size,
		"sha256":   meta.SHA256,
		"fileName": meta.FileName,
		"mime":     meta.Mime,
		"kind":     mediaKind(meta.Mime),
	})
}

func (s *Server) handleFileCancel(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "private, no-store")
	if !sameOrigin(r) {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "Запрос с другого сайта запрещён"})
		return
	}
	u, ok := s.uploadUser(w, r)
	if !ok {
		return
	}
	id, _, ok := s.pendingUpload(w, r, u.ID)
	if !ok {
		return
	}
	_ = s.Files.Cancel(id)
	writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
}

// resolveAttachmentMedia validates the "media" field of send/edit-message.
// It accepts either a legacy inline data: URL (photos/voice/small files) or
// the canonical pointer /api/media/<messageId> for a file uploaded through
// /api/files/*. The pointer is verified against the uploader and chat so one
// user cannot attach another user's upload to a chat.
func (s *Server) resolveAttachmentMedia(ctx context.Context, userID, chatID, messageID, messageType string, input any) (*string, error) {
	raw, isString := input.(string)
	if !isString || raw == "" {
		return nil, apierr.Fail("Поле обязательно", 400)
	}
	if strings.HasPrefix(raw, "data:") {
		if messageType == "video" {
			return nil, apierr.Fail("Выберите видео", 400)
		}
		media, err := mediaData(raw)
		if err != nil {
			return nil, err
		}
		return &media, nil
	}
	pointer := "/api/media/" + messageID
	if strings.TrimSpace(raw) != pointer {
		return nil, apierr.Fail("Формат файла не поддерживается", 400)
	}
	if s.Files == nil {
		return nil, apierr.Fail("Загрузка файлов недоступна", 503)
	}
	meta, err := s.Files.Meta(messageID)
	if err != nil {
		return nil, apierr.Fail("Вложение не найдено. Загрузите файл заново.", 400)
	}
	if meta.OwnerID != userID {
		return nil, apierr.Fail("Чат недоступен", 403)
	}
	if meta.ChatID != chatID {
		return nil, apierr.Fail("Вложение из другого чата", 403)
	}
	kind := mediaKind(meta.Mime)
	switch messageType {
	case "photo":
		if kind != "photo" {
			return nil, apierr.Fail("Выберите изображение", 400)
		}
	case "video":
		if kind != "video" {
			return nil, apierr.Fail("Выберите видео", 400)
		}
	case "file":
		// Any file type is allowed, including images and videos sent as
		// documents.
	case "voice":
		return nil, apierr.Fail("Неверная аудиозапись", 400)
	default:
		return nil, apierr.Fail("Неверный формат сообщения", 400)
	}
	media := pointer
	return &media, nil
}
