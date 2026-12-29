package httpapi

import (
	"context"
	"encoding/base64"
	"io"
	"net/http"
	"strconv"
	"strings"
	"time"

	"tract/server/internal/apierr"
	"tract/server/internal/store"
)

// Stories: short photo or text posts that expire after 6, 12 or 24 hours
// (Telegram terms). The snapshot carries metadata only; photo bytes come
// from GET /api/story/<id> and live on the data disk, not in Postgres.

const (
	maxStoryPhoto = 4500000 // 4.5 MB, same cap as the TS route
	maxStoryText  = 200     // Telegram caption limit
)

var storyMimes = map[string]bool{
	"image/png":  true,
	"image/jpeg": true,
	"image/webp": true,
	"image/gif":  true,
}

// actionStoryCreate publishes the caller's story. Photos are decoded from a
// data URL, written to disk, and the row keeps only the metadata.
func (s *Server) actionStoryCreate(ctx context.Context, w http.ResponseWriter, body map[string]any, u store.User) error {
	if err := s.rateLimit(ctx, "story-create:"+u.ID, 60); err != nil {
		return err
	}
	kind, _ := apierr.StringField(body, "kind")
	if kind != "photo" && kind != "text" {
		return apierr.Api("Неверный тип сторис", 400)
	}
	periodHours := 24
	if n, ok := body["periodHours"].(float64); ok && (n == 6 || n == 12 || n == 24) {
		periodHours = int(n)
	}
	text := ""
	if raw, ok := apierr.StringField(body, "text"); ok {
		text = strings.TrimSpace(raw)
		if runes := []rune(text); len(runes) > maxStoryText {
			text = string(runes[:maxStoryText])
		}
	}
	var mime string
	var data []byte
	if kind == "photo" {
		media, _ := apierr.StringField(body, "media")
		comma := strings.Index(media, ",")
		if !strings.HasPrefix(media, "data:") || comma < 0 {
			return apierr.Api("Формат файла не поддерживается", 400)
		}
		head := media[5:comma]
		if !strings.HasSuffix(strings.ToLower(head), ";base64") {
			return apierr.Api("Формат файла не поддерживается", 400)
		}
		mime = strings.ToLower(strings.TrimSuffix(head, ";base64"))
		if !storyMimes[mime] {
			return apierr.Api("Формат файла не поддерживается", 400)
		}
		decoded, err := base64.StdEncoding.DecodeString(media[comma+1:])
		if err != nil {
			return apierr.Api("Формат файла не поддерживается", 400)
		}
		if len(decoded) == 0 || len(decoded) > maxStoryPhoto {
			return apierr.Api("Фото слишком большое", 400)
		}
		data = decoded
	} else if text == "" {
		return apierr.Api("Введите текст сторис", 400)
	}
	if s.StoryFiles == nil {
		return apierr.Api("Не удалось сохранить сторис. Попробуйте ещё раз.", 500)
	}
	id := newUUID()
	st := store.Story{
		ID: id, UserID: u.ID, Kind: kind, PeriodHours: periodHours, Text: text,
	}
	if kind == "photo" {
		if err := s.StoryFiles.Save(id, data); err != nil {
			s.log().Error("story photo write failed", "error", err)
			return apierr.Api("Не удалось сохранить сторис. Попробуйте ещё раз.", 500)
		}
		mimeCopy, fileCopy := mime, id
		st.Mime, st.File, st.Bytes = &mimeCopy, &fileCopy, int64(len(data))
	}
	if err := s.Store.InsertStory(ctx, st); err != nil {
		if st.File != nil {
			_ = s.StoryFiles.Delete(id)
		}
		return err
	}
	s.writeTractJSON(w, http.StatusOK, map[string]string{"id": id})
	return nil
}

// actionStoryDelete removes the author's own story and its photo.
func (s *Server) actionStoryDelete(ctx context.Context, w http.ResponseWriter, body map[string]any, u store.User) error {
	if err := s.rateLimit(ctx, "story-delete:"+u.ID, 60); err != nil {
		return err
	}
	id, err := apierr.FieldValue(body, "id", 160, 1)
	if err != nil {
		return err
	}
	file, err := s.Store.DeleteStory(ctx, id, u.ID)
	if err != nil {
		return err
	}
	if file != "" && s.StoryFiles != nil {
		if err := s.StoryFiles.Delete(file); err != nil {
			s.log().Error("story photo delete failed", "error", err)
		}
	}
	s.writeTractOK(w)
	return nil
}

// handleStory serves story photos with the TS visibility rules: your own
// stories, your contacts' stories, and everything in the workspace for an
// admin. Anything else is a 404, as if the story did not exist.
func (s *Server) handleStory(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	u, ok, err := s.sessionUser(r)
	if err != nil {
		plainText(w, http.StatusInternalServerError, "Сторис недоступна")
		return
	}
	if !ok {
		plainText(w, http.StatusUnauthorized, "Требуется вход")
		return
	}
	st, found, err := s.Store.StoryByID(r.Context(), id)
	if err != nil {
		plainText(w, http.StatusInternalServerError, "Сторис недоступна")
		return
	}
	if !found || (st.Kind != "photo" && st.Kind != "video") || st.File == nil || st.Mime == nil ||
		!st.ExpiresAt().After(time.Now()) {
		w.WriteHeader(http.StatusNotFound)
		return
	}
	if st.UserID != u.ID {
		author, found, err := s.Store.UserByID(r.Context(), st.UserID)
		if err != nil {
			plainText(w, http.StatusInternalServerError, "Сторис недоступна")
			return
		}
		if !found || author.Workspace != u.Workspace {
			w.WriteHeader(http.StatusNotFound)
			return
		}
		if u.Role != "admin" {
			linked, err := s.Store.ContactLinkExists(r.Context(), u.ID, st.UserID)
			if err != nil {
				plainText(w, http.StatusInternalServerError, "Сторис недоступна")
				return
			}
			if !linked {
				w.WriteHeader(http.StatusNotFound)
				return
			}
		}
	}
	if s.StoryFiles == nil {
		w.WriteHeader(http.StatusNotFound)
		return
	}
	file, err := s.StoryFiles.Open(*st.File)
	if err != nil {
		w.WriteHeader(http.StatusNotFound)
		return
	}
	defer file.Close()
	info, err := file.Stat()
	if err != nil {
		w.WriteHeader(http.StatusNotFound)
		return
	}
	etag := `"story-` + st.ID + `"`
	if r.Header.Get("If-None-Match") == etag {
		w.Header().Set("ETag", etag)
		w.WriteHeader(http.StatusNotModified)
		return
	}
	h := w.Header()
	h.Set("Content-Type", *st.Mime)
	h.Set("Cache-Control", "private, no-store")
	h.Set("ETag", etag)
	h.Set("X-Content-Type-Options", "nosniff")
	http.ServeContent(w, r, st.ID, info.ModTime(), file)
}

func (s *Server) uploadVideoStory(w http.ResponseWriter, r *http.Request) {
	fail := func(code int, msg string) { writeJSON(w, code, map[string]string{"error": msg}) }
	if !sameOrigin(r) {
		fail(403, "Недопустимый источник")
		return
	}
	u, ok := s.uploadUser(w, r)
	if !ok {
		return
	}
	if s.StoryFiles == nil {
		fail(503, "Сторис недоступны")
		return
	}
	if err := s.rateLimit(r.Context(), "story-create:"+u.ID, 60); err != nil {
		fail(429, "Повторите позже")
		return
	}
	const limit = 25 << 20
	r.Body = http.MaxBytesReader(w, r.Body, limit+(64<<10))
	if err := r.ParseMultipartForm(limit + (64 << 10)); err != nil {
		fail(400, "Проверьте файл и размер видео")
		return
	}
	defer r.MultipartForm.RemoveAll()
	f, head, err := r.FormFile("file")
	if err != nil {
		fail(400, "Нет видео")
		return
	}
	defer f.Close()
	if head.Size > limit {
		fail(413, "Видео больше 25 МБ")
		return
	}
	data, err := io.ReadAll(io.LimitReader(f, limit+1))
	mime := http.DetectContentType(data)
	if err != nil || len(data) > limit || (mime != "video/mp4" && mime != "video/webm") {
		fail(400, "Выберите MP4 или WebM")
		return
	}
	period, _ := strconv.Atoi(r.PostFormValue("periodHours"))
	if period != 6 && period != 12 && period != 24 {
		period = 24
	}
	caption := []rune(strings.TrimSpace(r.PostFormValue("text")))
	if len(caption) > maxStoryText {
		caption = caption[:maxStoryText]
	}
	id := newUUID()
	st := store.Story{ID: id, UserID: u.ID, Kind: "video", PeriodHours: period, Text: string(caption), Mime: &mime, File: &id, Bytes: int64(len(data))}
	if err := s.StoryFiles.Save(id, data); err != nil {
		fail(500, "Ошибка записи видео")
		return
	}
	if err := s.Store.InsertStory(r.Context(), st); err != nil {
		_ = s.StoryFiles.Delete(id)
		fail(500, "Ошибка публикации")
		return
	}
	if s.Hub != nil {
		s.Hub.Publish(u.Workspace)
	}
	s.writeTractJSON(w, 200, map[string]string{"id": id})
}
