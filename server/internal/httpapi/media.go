package httpapi

import (
	"bytes"
	"encoding/base64"
	"net/http"
	"os"
	"os/exec"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"time"

	"tract/server/internal/apierr"
	"tract/server/internal/auth"
	"tract/server/internal/filestore"
	"tract/server/internal/store"
)

// Handlers behind GET /api/media/<id>: byte relay for photos, voice
// messages and generic attachments. Ports src/app/api/media/[id]/route.ts.

var directAudioRe = regexp.MustCompile(`(?i)^audio/(mpeg|mp3|mp4|x-m4a|m4a|aac|wav|x-wav|wave)$`)

const (
	maxConverted = 24 * 1024 * 1024
	cacheLimit   = 32 * 1024 * 1024
	maxConvert   = 2
)

type mediaCache struct {
	mu      sync.Mutex
	entries map[string][]byte
	size    int
	active  int
}

var convertedMedia = &mediaCache{entries: map[string][]byte{}}

// remember keeps a converted MP3 in RAM with the same size cap as TS.
func (c *mediaCache) remember(id string, body []byte) {
	c.mu.Lock()
	defer c.mu.Unlock()
	if len(body) > cacheLimit/2 {
		return
	}
	if _, ok := c.entries[id]; ok {
		return
	}
	c.entries[id] = body
	c.size += len(body)
	for c.size > cacheLimit && len(c.entries) > 1 {
		for key, buf := range c.entries {
			delete(c.entries, key)
			c.size -= len(buf)
			break
		}
	}
}

func (c *mediaCache) get(id string) []byte {
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.entries[id]
}

func ffmpegAvailable() bool {
	path, err := exec.LookPath("ffmpeg")
	if err != nil {
		return false
	}
	return exec.Command(path, "-version").Run() == nil
}

var (
	ffmpegOnce sync.Once
	ffmpegOK   bool
)

func hasFfmpeg() bool {
	ffmpegOnce.Do(func() { ffmpegOK = ffmpegAvailable() })
	return ffmpegOK
}

// toMp3 converts an audio blob to mono 22 kHz MP3.
func toMp3(input []byte) ([]byte, error) {
	cmd := exec.Command("ffmpeg",
		"-hide_banner", "-loglevel", "error",
		"-i", "pipe:0", "-map", "0:a:0", "-vn",
		"-ac", "1", "-ar", "22050",
		"-c:a", "libmp3lame", "-b:a", "64k",
		"-f", "mp3", "pipe:1")
	cmd.Stdin = bytes.NewReader(input)
	var out, errBuf bytes.Buffer
	cmd.Stdout = &out
	cmd.Stderr = &errBuf
	if err := cmd.Start(); err != nil {
		return nil, err
	}
	done := make(chan error, 1)
	go func() { done <- cmd.Wait() }()
	select {
	case err := <-done:
		if err != nil {
			return nil, err
		}
		return out.Bytes(), nil
	case <-time.After(20 * time.Second):
		_ = cmd.Process.Kill()
		<-done
		return nil, apierr.Api("Преобразование аудио заняло слишком много времени", 500)
	}
}

// sessionUser resolves the tract_session cookie like TS currentUser().
func (s *Server) sessionUser(r *http.Request) (store.User, bool, error) {
	u, ok, err := s.Store.UserBySessionToken(r.Context(), auth.CookieToken(r))
	if err != nil {
		return store.User{}, false, err
	}
	return u, ok, nil
}

func plainText(w http.ResponseWriter, status int, body string) {
	w.Header().Set("Content-Type", "text/plain;charset=UTF-8")
	w.WriteHeader(status)
	_, _ = w.Write([]byte(body))
}

// handleMedia mirrors GET /api/media/[id].
func (s *Server) handleMedia(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	u, ok, err := s.sessionUser(r)
	if err != nil {
		plainText(w, http.StatusInternalServerError, "Вложение недоступно")
		return
	}
	if !ok {
		plainText(w, http.StatusUnauthorized, "Требуется вход")
		return
	}
	m, found, err := s.Store.MessageByID(r.Context(), id)
	if err != nil {
		plainText(w, http.StatusInternalServerError, "Вложение недоступно")
		return
	}
	if !found || (m.ExpiresAt != nil && !m.ExpiresAt.After(time.Now())) {
		plainText(w, http.StatusNotFound, "Вложение недоступно")
		return
	}

	if _, _, member, err := s.Store.ChatAccess(r.Context(), u.ID, m.ChatID); err != nil {
		plainText(w, http.StatusInternalServerError, "Вложение недоступно")
		return
	} else if !member {
		plainText(w, http.StatusForbidden, "Вложение недоступно")
		return
	}
	// Attachments uploaded through /api/files/* live on the data disk. The
	// message keeps the canonical /api/media/<id> pointer (or nil), so the
	// snapshot rewrite and Content-Range streaming work like inline media.
	if s.Files != nil && (m.Media == nil || !strings.HasPrefix(*m.Media, "data:")) {
		file, meta, err := s.Files.Open(m.ID)
		if err != nil {
			w.WriteHeader(http.StatusNotFound)
			return
		}
		defer file.Close()
		serveStoredMedia(w, r, file, meta, m)
		return
	}
	if m.Media == nil || !strings.HasPrefix(*m.Media, "data:") {
		w.WriteHeader(http.StatusNotFound)
		return
	}
	media := *m.Media
	split := strings.Index(media, ",")
	if split < 0 {
		w.WriteHeader(http.StatusNotFound)
		return
	}
	mime := strings.ToLower(strings.TrimSpace(strings.Split(media[5:split], ";")[0]))
	bytesBody, err := base64.StdEncoding.DecodeString(media[split+1:])
	if err != nil {
		plainText(w, http.StatusInternalServerError, "Вложение недоступно")
		return
	}
	if m.Type == "file" {
		if all, err := s.Store.MarkMediaDelivered(r.Context(), m.ID, u.ID); err == nil && all {
			_ = s.Store.TruncateMessageMedia(r.Context(), m.ID)
		}
	}
	if m.Type == "voice" {
		direct := directAudioRe.MatchString(mime) || !hasFfmpeg()
		if direct {
			if mime == "audio/x-m4a" {
				mime = "audio/mp4"
			}
			if mime == "" {
				mime = "audio/mpeg"
			}
			sendMedia(r, w, bytesBody, mime, "voice", false)
			return
		}
		if cached := convertedMedia.get(m.ID); cached != nil {
			sendMedia(r, w, cached, "audio/mpeg", "voice.mp3", false)
			return
		}
		convertedMedia.mu.Lock()
		busy := convertedMedia.active >= maxConvert
		if !busy {
			convertedMedia.active++
		}
		convertedMedia.mu.Unlock()
		if busy {
			sendMedia(r, w, bytesBody, mime, "voice", false)
			return
		}
		mp3, err := toMp3(bytesBody)
		convertedMedia.mu.Lock()
		convertedMedia.active--
		convertedMedia.mu.Unlock()
		if err != nil || len(mp3) == 0 {
			sendMedia(r, w, bytesBody, mime, "voice", false)
			return
		}
		if len(mp3) <= maxConverted {
			convertedMedia.remember(m.ID, mp3)
		}
		sendMedia(r, w, mp3, "audio/mpeg", "voice.mp3", false)
		return
	}
	if m.Type == "photo" {
		sendMedia(r, w, bytesBody, mime, "photo", false)
		return
	}
	name := "attachment"
	if m.FileName != nil && *m.FileName != "" {
		name = *m.FileName
	}
	sendMedia(r, w, bytesBody, "application/octet-stream", name, true)
}

// serveStoredMedia streams a file-backed attachment with Range support via
// http.ServeContent. Files sent as documents are always served as a download
// with an opaque content type; photos and videos stay inline for the viewer.
func serveStoredMedia(w http.ResponseWriter, r *http.Request, file *os.File, meta filestore.Meta, m store.MessageRow) {
	h := w.Header()
	h.Set("X-Content-Type-Options", "nosniff")
	h.Set("Cache-Control", "private, no-store")
	h.Set("Accept-Ranges", "bytes")
	if m.Type == "file" {
		h.Set("Content-Type", "application/octet-stream")
		name := meta.FileName
		if m.FileName != nil && *m.FileName != "" {
			name = *m.FileName
		}
		h.Set("Content-Disposition",
			"attachment; filename*=UTF-8''"+strings.ReplaceAll(urlEscape(name), "+", "%20"))
	} else {
		mime := meta.Mime
		if m.Type == "photo" {
			if mime == "" {
				mime = "image/jpeg"
			}
		} else if mime == "" {
			mime = "application/octet-stream"
		}
		h.Set("Content-Type", mime)
	}
	http.ServeContent(w, r, meta.FileName, meta.CreatedAt, file)
}

// sendMedia ports send() in the TS media route, including Range handling.
func sendMedia(r *http.Request, w http.ResponseWriter, body []byte, mime, filename string, attachment bool) {
	size := len(body)
	h := w.Header()
	h.Set("Content-Type", mime)
	h.Set("Content-Length", strconv.Itoa(size))
	h.Set("Accept-Ranges", "bytes")
	h.Set("X-Content-Type-Options", "nosniff")
	h.Set("Cache-Control", "private, no-store")
	if attachment {
		h.Set("Content-Disposition",
			"attachment; filename*=UTF-8''"+strings.ReplaceAll(urlEscape(filename), "+", "%20"))
	}
	if rangeHeader := r.Header.Get("Range"); rangeHeader != "" {
		if start, end, ok := parseRange(strings.TrimSpace(rangeHeader), size); ok {
			h.Set("Content-Range", "bytes "+strconv.Itoa(start)+"-"+strconv.Itoa(end)+"/"+strconv.Itoa(size))
			h.Set("Content-Length", strconv.Itoa(end-start+1))
			w.WriteHeader(http.StatusPartialContent)
			_, _ = w.Write(body[start : end+1])
			return
		} else if start < 0 {
			// TS builds a fresh Response here, so the content headers of the
			// full object are absent; keep only the range hint.
			for _, key := range []string{"Content-Type", "Content-Length",
				"Accept-Ranges", "Cache-Control", "Content-Disposition"} {
				h.Del(key)
			}
			w.Header().Set("Content-Range", "bytes */"+strconv.Itoa(size))
			w.WriteHeader(http.StatusRequestedRangeNotSatisfiable)
			return
		}
	}
	w.WriteHeader(http.StatusOK)
	_, _ = w.Write(body)
}

// parseRange mirrors the single-range parser in TS. A negative start means
// "unsatisfiable".
func parseRange(header string, size int) (int, int, bool) {
	if !strings.HasPrefix(header, "bytes=") {
		return 0, 0, false
	}
	parts := strings.SplitN(header[len("bytes="):], "-", 2)
	if len(parts) != 2 {
		return 0, 0, false
	}
	first, second := strings.TrimSpace(parts[0]), strings.TrimSpace(parts[1])
	if first == "" && second == "" {
		return 0, 0, false
	}
	var start, end int
	if first == "" {
		suffix, err := strconv.Atoi(second)
		if err != nil {
			return 0, 0, false
		}
		start = size - suffix
		if start < 0 {
			start = 0
		}
		end = size - 1
	} else {
		var err error
		start, err = strconv.Atoi(first)
		if err != nil {
			return -1, 0, false
		}
		if second == "" {
			end = size - 1
		} else {
			end, err = strconv.Atoi(second)
			if err != nil || end >= size {
				end = size - 1
			}
		}
	}
	if start < 0 || start >= size || start > end {
		return -1, 0, false
	}
	return start, end, true
}

// urlEscape percent-encodes a filename for Content-Disposition
// (encodeURIComponent equivalent).
func urlEscape(s string) string {
	const hex = "0123456789ABCDEF"
	var b strings.Builder
	for i := 0; i < len(s); i++ {
		c := s[i]
		if (c >= 'A' && c <= 'Z') || (c >= 'a' && c <= 'z') ||
			(c >= '0' && c <= '9') || strings.ContainsRune("-_.!~*'()", rune(c)) {
			b.WriteByte(c)
			continue
		}
		b.WriteByte('%')
		b.WriteByte(hex[c>>4])
		b.WriteByte(hex[c&0x0f])
	}
	return b.String()
}
