package httpapi

import (
	"crypto/sha256"
	"crypto/subtle"
	"encoding/json"
	"io"
	"math"
	"net/http"
	"regexp"
	"strings"
	"time"

	"tract/server/internal/store"
)

// Bot endpoints: POST /api/bot/invite and /api/bot/stats. The External bot
// is not a Tract session; it proves itself with the shared secret header.
// Ports src/app/api/bot/*/route.ts and src/lib/bot.ts.

const botCreatedBy = "telegram-bot"

var (
	telegramIDRe       = regexp.MustCompile(`^\d{1,32}$`)
	telegramUsernameRe = regexp.MustCompile(`^[A-Za-z0-9_]{1,64}$`)
)

// botAllowed mirrors botAllowed(): fixed-length digest comparison so the
// check takes the same time either way.
func botAllowed(r *http.Request, secret string) bool {
	expected := strings.TrimSpace(secret)
	given := strings.TrimSpace(r.Header.Get("x-bot-secret"))
	if len(expected) < 24 || given == "" {
		return false
	}
	a := sha256.Sum256([]byte(given))
	b := sha256.Sum256([]byte(expected))
	return subtle.ConstantTimeCompare(a[:], b[:]) == 1
}

func botJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(v)
}

// handleBotInvite mirrors POST /api/bot/invite.
func (s *Server) handleBotInvite(w http.ResponseWriter, r *http.Request) {
	if !botAllowed(r, s.Cfg.BotSecret) {
		botJSON(w, http.StatusForbidden, map[string]string{"error": "forbidden"})
		return
	}
	base := strings.TrimRight(strings.TrimSpace(s.Cfg.PublicURL), "/")
	if base == "" {
		botJSON(w, http.StatusInternalServerError, map[string]string{"error": "TRACT_PUBLIC_URL is not set"})
		return
	}

	body := map[string]any{}
	if raw, err := io.ReadAll(io.LimitReader(r.Body, 1<<20)); err == nil {
		_ = json.Unmarshal(raw, &body)
	}

	hours := 24
	if asked, ok := body["hours"].(float64); ok && !math.IsNaN(asked) && asked >= 1 && asked <= 168 {
		hours = int(math.Round(asked))
	}

	var telegramID *string
	if raw, ok := body["telegramId"].(string); ok && telegramIDRe.MatchString(raw) {
		telegramID = &raw
	}
	var telegramUsername *string
	if raw, ok := body["username"].(string); ok {
		name := strings.TrimSpace(strings.TrimLeft(raw, "@"))
		if telegramUsernameRe.MatchString(name) {
			telegramUsername = &name
		}
	}
	var telegramName *string
	if raw, ok := body["name"].(string); ok {
		name := strings.TrimSpace(raw)
		if len([]rune(name)) > 120 {
			name = string([]rune(name)[:120])
		}
		if name != "" {
			telegramName = &name
		}
	}

	basePath := strings.TrimRight(s.Cfg.BasePath, "/")
	token := randomToken(24)
	expiresAt := time.Now().Add(time.Duration(hours) * time.Hour)
	workspace := s.Cfg.WorkspaceID
	if workspace == "" {
		workspace = "tract-main"
	}
	if err := s.Store.InsertInvite(r.Context(), store.InviteParams{
		TokenDigest:      store.Digest(token),
		Workspace:        workspace,
		CreatedBy:        botCreatedBy,
		Role:             "user",
		ExpiresAt:        expiresAt,
		TelegramID:       telegramID,
		TelegramUsername: telegramUsername,
		TelegramName:     telegramName,
	}); err != nil {
		s.log().Error("bot invite failed", "error", err)
		botJSON(w, http.StatusInternalServerError, map[string]string{"error": "failed"})
		return
	}
	detail := "telegram-bot"
	s.Store.LogSecurity(r.Context(), "invite_created", nil, "", &detail)

	botJSON(w, http.StatusOK, map[string]any{
		"url":       base + basePath + "/?invite=" + urlEscape(token),
		"expiresAt": isoTime(expiresAt),
		"hours":     hours,
	})
}

type botRecentOut struct {
	TelegramID *string `json:"telegramId"`
	Username   *string `json:"username"`
	Name       *string `json:"name"`
	CreatedAt  string  `json:"createdAt"`
	ExpiresAt  string  `json:"expiresAt"`
	UsedAt     *string `json:"usedAt"`
	UserHandle *string `json:"userHandle"`
	UserName   *string `json:"userName"`
}

// handleBotStats mirrors POST /api/bot/stats.
func (s *Server) handleBotStats(w http.ResponseWriter, r *http.Request) {
	if !botAllowed(r, s.Cfg.BotSecret) {
		botJSON(w, http.StatusForbidden, map[string]string{"error": "forbidden"})
		return
	}
	totals, err := s.Store.BotInviteTotals(r.Context(), botCreatedBy)
	if err != nil {
		s.log().Error("bot stats failed", "error", err)
		botJSON(w, http.StatusInternalServerError, map[string]string{"error": "failed"})
		return
	}
	rows, err := s.Store.RecentBotInvites(r.Context(), botCreatedBy, 15)
	if err != nil {
		s.log().Error("bot stats failed", "error", err)
		botJSON(w, http.StatusInternalServerError, map[string]string{"error": "failed"})
		return
	}
	recent := make([]botRecentOut, 0, len(rows))
	for _, row := range rows {
		out := botRecentOut{
			TelegramID: row.TelegramID,
			Username:   row.Username,
			Name:       row.Name,
			CreatedAt:  isoTime(row.CreatedAt),
			ExpiresAt:  isoTime(row.ExpiresAt),
			UserHandle: row.UserHandle,
			UserName:   row.UserName,
		}
		if row.UsedAt != nil {
			used := isoTime(*row.UsedAt)
			out.UsedAt = &used
		}
		recent = append(recent, out)
	}
	botJSON(w, http.StatusOK, map[string]any{"totals": totals, "recent": recent})
}
