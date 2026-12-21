package httpapi

import (
	"context"
	"crypto/rand"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"regexp"
	"strings"
	"time"

	"github.com/jackc/pgx/v5/pgconn"

	"tract/server/internal/apierr"
	"tract/server/internal/auth"
	"tract/server/internal/store"
)

// tractChannelID mirrors TRACT_CHANNEL_ID in src/lib/channels.ts.
const tractChannelID = "61100000-0000-4000-8000-000000000611"

const maxTractBody = 6600000

var handleRe = regexp.MustCompile(`^[a-z0-9_]{3,32}$`)

// mutatingActions mirrors MUTATING in route.ts: every successful one wakes
// the other devices of the workspace through GET /api/events.
var mutatingActions = map[string]bool{
	"profile": true, "preferences": true, "device-key": true,
	"device-revoke": true, "create-chat": true, "create-channel": true,
	"channel-join": true, "channel-leave": true, "add-contact": true,
	"remove-contact": true, "chat-edit": true, "chat-delete": true,
	"chat-pin": true, "chat-mute": true, "chat-timer": true, "send": true,
	"edit-message": true, "delete-message": true, "delete-messages": true,
	"react": true, "pin-message": true, "forward-message": true,
	"save-message": true, "mark-views": true, "read": true, "typing": true,
	"call-start": true, "call-answer": true, "call-end": true,
	"call-delete": true, "push-subscribe": true, "push-unsubscribe": true,
	"admin-edit": true, "admin-delete": true,
	"ban-add": true, "ban-remove": true,
	"story-create": true, "story-delete": true,
}

// ipKey carries the resolved client address to handlers that audit-log.
type ipKey struct{}

func clientIPFrom(ctx context.Context) string {
	v, _ := ctx.Value(ipKey{}).(string)
	return v
}

// originKey carries the public origin (for VAPID subject) to handlers.
type originKey struct{}

func originFrom(ctx context.Context) string {
	v, _ := ctx.Value(originKey{}).(string)
	return v
}

// writeTractJSON mirrors the TS json() helper: Cache-Control header on
// every response of the tract endpoint.
func (s *Server) writeTractJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Cache-Control", "private, no-store")
	writeJSON(w, status, v)
}

// writeApiError mirrors error(e) in route.ts: ApiError keeps its
// message+status, unique violations map to handle/email 409s, anything
// else is the generic 500 (and logged).
func (s *Server) writeApiError(w http.ResponseWriter, err error) {
	var ae *apierr.Error
	if errors.As(err, &ae) {
		s.writeTractJSON(w, ae.Status, map[string]string{"error": ae.Message})
		return
	}
	var pgErr *pgconn.PgError
	if errors.As(err, &pgErr) && pgErr.Code == "23505" {
		msg := "Этот email уже используется"
		if strings.Contains(pgErr.ConstraintName, "handle") {
			msg = "Этот ID уже занят"
		}
		s.writeTractJSON(w, 409, map[string]string{"error": msg})
		return
	}
	s.log().Error("tract request failed", "error", err)
	s.writeTractJSON(w, http.StatusInternalServerError, map[string]string{
		"error": "Не удалось сохранить изменения. Попробуйте ещё раз.",
	})
}

// rateLimit applies store.Limit and converts a block into the TS 429.
func (s *Server) rateLimit(ctx context.Context, key string, max int) error {
	blocked, err := s.Store.Limit(ctx, key, max, time.Now())
	if err != nil {
		return err
	}
	if blocked {
		return apierr.Api("Слишком много попыток. Повторите через 15 минут.", 429)
	}
	return nil
}

// clientIP mirrors route.ts: only a trusted proxy may report the client
// address (first X-Forwarded-For hop), otherwise everyone is "local".
func (s *Server) clientIP(r *http.Request) string {
	if s.Cfg.TrustProxy {
		if xff := r.Header.Get("X-Forwarded-For"); xff != "" {
			first := strings.TrimSpace(strings.Split(xff, ",")[0])
			if first != "" {
				return first
			}
		}
	}
	return "local"
}

func newUUID() string {
	var b [16]byte
	_, _ = rand.Read(b[:])
	b[6] = (b[6] & 0x0f) | 0x40
	b[8] = (b[8] & 0x3f) | 0x80
	return fmt.Sprintf("%x-%x-%x-%x-%x", b[0:4], b[4:6], b[6:8], b[8:10], b[10:16])
}

func normalizeID(raw string) string {
	return strings.ToLower(strings.TrimLeft(strings.TrimSpace(raw), "@"))
}

// handleTractPost mirrors handlePost's pre-dispatch gauntlet in
// src/app/api/tract/route.ts (origin checks, body cap, JSON, action).
func (s *Server) handleTractPost(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	originHost := r.Header.Get("X-Forwarded-Host")
	if originHost == "" {
		originHost = r.Host
	}
	ctx = context.WithValue(ctx, originKey{}, "https://"+originHost)
	if fs := r.Header.Get("Sec-Fetch-Site"); fs != "" && fs != "same-origin" && fs != "none" {
		s.writeTractJSON(w, 403, map[string]string{"error": "Запрос с другого сайта запрещён"})
		return
	}
	if origin := r.Header.Get("Origin"); origin != "" {
		u, err := url.Parse(origin)
		if err != nil {
			s.writeTractJSON(w, 403, map[string]string{"error": "Некорректный источник запроса"})
			return
		}
		allowed := []string{r.Host, r.Header.Get("Host"), r.Header.Get("X-Forwarded-Host")}
		ok := false
		for _, h := range allowed {
			if h != "" && h == u.Host {
				ok = true
			}
		}
		if !ok {
			s.writeTractJSON(w, 403, map[string]string{"error": "Запрос с другого сайта запрещён"})
			return
		}
	}
	if r.ContentLength > maxTractBody {
		s.writeApiError(w, apierr.Api("Размер файла не должен превышать 4 МБ", 413))
		return
	}
	raw, err := io.ReadAll(io.LimitReader(r.Body, maxTractBody+1))
	if err != nil {
		s.writeApiError(w, apierr.Api("Некорректный запрос", 400))
		return
	}
	if len(raw) > maxTractBody {
		s.writeApiError(w, apierr.Api("Размер файла не должен превышать 4 МБ", 413))
		return
	}
	var parsed any
	if err := json.Unmarshal(raw, &parsed); err != nil {
		s.writeApiError(w, apierr.Api("Некорректный запрос", 400))
		return
	}
	body := map[string]any{}
	if m, ok := parsed.(map[string]any); ok {
		body = m
	}
	action, err := apierr.FieldValue(body, "action", 40, 1)
	if err != nil {
		s.writeApiError(w, err)
		return
	}
	policy := auth.PolicyFromRequest(r, s.Cfg)
	ip := s.clientIP(r)
	ctx = context.WithValue(ctx, ipKey{}, ip)
	workspace, err := s.dispatchPost(ctx, w, r, body, action, ip, policy)
	if err != nil {
		s.writeApiError(w, err)
		return
	}
	if workspace != "" && mutatingActions[action] {
		s.Hub.Publish(workspace)
	}
}

// dispatchPost routes the pre-auth actions, then loads the session user
// and hands off to the authed dispatcher — same order as route.ts. It
// returns the user's workspace so the caller can publish the SSE wake-up.
func (s *Server) dispatchPost(ctx context.Context, w http.ResponseWriter, r *http.Request, body map[string]any, action, ip string, policy auth.Policy) (string, error) {
	switch action {
	case "logout":
		auth.Clear(ctx, w, r, s.Store, policy)
		s.writeTractOK(w)
		return "", nil
	case "handoff-login":
		return "", s.actionHandoffLogin(ctx, w, r, body, ip, policy)
	case "login":
		return "", s.actionLogin(ctx, w, r, body, ip, policy)
	case "register":
		return "", s.actionRegister(ctx, w, r, body, ip, policy)
	case "recovery-redeem":
		return "", s.actionRecoveryRedeem(ctx, w, r, body, ip)
	}
	token := auth.CookieToken(r)
	u, ok, err := s.Store.UserBySessionToken(ctx, token)
	if err != nil {
		return "", err
	}
	if !ok {
		return "", apierr.Api("Сессия завершена. Войдите ещё раз.", 401)
	}
	if banned, err := s.banFor(ctx, u.ID, ""); err != nil {
		return "", err
	} else if banned {
		return "", apierr.Api(banMessage, 403)
	}
	if err := s.dispatchAuthed(ctx, w, r, body, action, ip, policy, u); err != nil {
		return "", err
	}
	return u.Workspace, nil
}

func (s *Server) writeTractOK(w http.ResponseWriter) {
	s.writeTractJSON(w, http.StatusOK, map[string]bool{"ok": true})
}

func strPtrOrNil(s string) *string {
	if s == "" {
		return nil
	}
	return &s
}

func (s *Server) actionHandoffLogin(ctx context.Context, w http.ResponseWriter, r *http.Request, body map[string]any, ip string, policy auth.Policy) error {
	if err := s.rateLimit(ctx, "handoff:"+ip, 20); err != nil {
		return err
	}
	if err := s.rateLimit(ctx, "handoff-global", 300); err != nil {
		return err
	}
	rawCode, err := apierr.FieldValue(body, "code", 20, 1)
	if err != nil {
		return err
	}
	code := strings.Map(func(c rune) rune {
		if (c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9') {
			return c
		}
		return -1
	}, strings.ToUpper(rawCode))
	if len([]rune(code)) != 6 {
		return apierr.Api("Введите 6 символов кода", 400)
	}
	userID, expires, found, err := s.Store.ClaimHandoff(ctx, store.Digest("handoff:"+code))
	if err != nil {
		return err
	}
	if !found || !expires.After(time.Now()) {
		return apierr.Api("Код неверный или устарел", 401)
	}
	auth.Clear(ctx, w, r, s.Store, policy)
	if err := auth.Issue(ctx, w, r, s.Store, userID, policy); err != nil {
		return err
	}
	s.writeTractOK(w)
	return nil
}

func (s *Server) actionLogin(ctx context.Context, w http.ResponseWriter, r *http.Request, body map[string]any, ip string, policy auth.Policy) error {
	rawLogin, _ := apierr.StringField(body, "login")
	if rawLogin == "" {
		rawLogin, _ = apierr.StringField(body, "handle")
	}
	login := normalizeID(rawLogin)
	if err := s.rateLimit(ctx, "login:"+ip, 65); err != nil {
		return err
	}
	if err := s.rateLimit(ctx, "account:"+(loginOrUnknown(login)), 20); err != nil {
		return err
	}
	var user store.User
	found := false
	if login != "" {
		var err error
		user, found, err = s.Store.UserByHandle(ctx, login)
		if err != nil {
			return err
		}
	}
	storedHash := auth.DummyPasswordHash
	if found && user.Password != nil && *user.Password != "" {
		storedHash = *user.Password
	}
	if !found || !auth.CheckPassword(body["password"], &storedHash) {
		var uid *string
		if found {
			uid = &user.ID
		}
		s.Store.LogSecurity(ctx, "login_failed", uid, ip, strPtrOrNil(login))
		return apierr.Api("Неверный логин или пароль", 401)
	}
	if banned, err := s.banFor(ctx, user.ID, ""); err != nil {
		return err
	} else if banned {
		return apierr.Api(banMessage, 403)
	}
	s.Store.LogSecurity(ctx, "login_ok", &user.ID, ip, strPtrOrNil(login))
	auth.Clear(ctx, w, r, s.Store, policy)
	if err := auth.Issue(ctx, w, r, s.Store, user.ID, policy); err != nil {
		return err
	}
	s.writeTractOK(w)
	return nil
}

func loginOrUnknown(login string) string {
	if login == "" {
		return "unknown"
	}
	return login
}

func (s *Server) actionRegister(ctx context.Context, w http.ResponseWriter, r *http.Request, body map[string]any, ip string, policy auth.Policy) error {
	if err := s.rateLimit(ctx, "register:"+ip, 35); err != nil {
		return err
	}
	inviteRaw, _ := apierr.StringField(body, "invite")
	inviteRaw = strings.TrimSpace(inviteRaw)
	var invite store.Invite
	haveInvite := false
	if inviteRaw != "" {
		var err error
		invite, haveInvite, err = s.Store.InviteByTokenDigest(ctx, store.Digest(inviteRaw))
		if err != nil {
			return err
		}
		if !haveInvite || invite.UsedAt != nil || !invite.ExpiresAt.After(time.Now()) {
			s.Store.LogSecurity(ctx, "invite_failed", nil, ip, strPtrOrNil("bad-or-used-invite"))
			return apierr.Api("Приглашение недействительно или уже использовано", 403)
		}
	}
	// Accounts are created by an administrator; an invite link is the
	// only self-service path (same rule as TS).
	if !haveInvite {
		return apierr.Api("Самостоятельная регистрация закрыта: аккаунт создаёт администратор", 403)
	}
	handleRaw, _ := apierr.StringField(body, "login")
	if strings.TrimSpace(handleRaw) == "" {
		handleRaw, _ = apierr.StringField(body, "handle")
	}
	handle := normalizeID(handleRaw)
	if !handleRe.MatchString(handle) {
		return apierr.Api("ID: 3–32 символа, латиница, цифры и подчёркивание", 400)
	}
	if handle == "611" {
		return apierr.Api("Этот ID зарезервирован", 403)
	}
	passwordStr, _ := body["password"].(string)
	passwordHash, err := auth.HashPassword(passwordStr)
	if err != nil {
		return err
	}
	name, err := apierr.FieldValue(body, "name", 60, 2)
	if err != nil {
		return err
	}
	prefs, _ := json.Marshal(map[string]any{
		"notifications": false,
		"sounds":        false,
		"enterSend":     true,
		"animations":    true,
	})
	userID := newUUID()
	if _, err := s.Store.RegisterUser(ctx, store.RegisterParams{
		UserID:            userID,
		Workspace:         invite.Workspace,
		Name:              name,
		Handle:            handle,
		PasswordHash:      passwordHash,
		PreferencesJSON:   prefs,
		InviteTokenDigest: invite.Token,
		InviteRole:        invite.Role,
		TractChannelID:    tractChannelID,
		SavedChatID:       newUUID(),
	}); err != nil {
		return err
	}
	auth.Clear(ctx, w, r, s.Store, policy)
	if err := auth.Issue(ctx, w, r, s.Store, userID, policy); err != nil {
		return err
	}
	s.Store.LogSecurity(ctx, "register_ok", &userID, ip, &handle)
	s.writeTractOK(w)
	return nil
}

func (s *Server) actionRecoveryRedeem(ctx context.Context, w http.ResponseWriter, r *http.Request, body map[string]any, ip string) error {
	if err := s.rateLimit(ctx, "recovery-redeem:"+ip, 20); err != nil {
		return err
	}
	rawLogin, _ := apierr.StringField(body, "login")
	if rawLogin == "" {
		rawLogin, _ = apierr.StringField(body, "handle")
	}
	login := normalizeID(rawLogin)
	code := strings.Join(strings.Fields(strings.ToUpper(apierr.Stringify(body["code"]))), "")
	nextPassword, err := apierr.FieldValue(body, "password", 128, 8)
	if err != nil {
		return err
	}
	if login == "" || len([]rune(code)) < 8 {
		return apierr.Api("Введите ID и код восстановления", 400)
	}
	user, found, err := s.Store.UserByHandle(ctx, login)
	if err != nil {
		return err
	}
	if !found {
		return apierr.Api("Пользователь не найден", 404)
	}
	if err := s.rateLimit(ctx, "recovery-account:"+user.ID, 10); err != nil {
		return err
	}
	codeID, codeFound, err := s.Store.RecoveryCodeByHash(ctx, user.ID, store.Digest("recovery:"+code))
	if err != nil {
		return err
	}
	if !codeFound {
		s.Store.LogSecurity(ctx, "recovery_failed", &user.ID, ip, strPtrOrNil(login))
		return apierr.Api("Код восстановления недействителен", 401)
	}
	newHash, err := auth.HashPassword(nextPassword)
	if err != nil {
		return err
	}
	claimed, err := s.Store.RedeemRecovery(ctx, codeID, user.ID, newHash)
	if err != nil {
		return err
	}
	if !claimed {
		return apierr.Api("Код восстановления недействителен", 401)
	}
	s.Store.LogSecurity(ctx, "recovery_ok", &user.ID, ip, strPtrOrNil(login))
	s.writeTractOK(w)
	return nil
}
