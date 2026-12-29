package httpapi

import (
	"context"
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"net/http"
	"regexp"
	"sort"
	"strings"
	"time"

	"tract/server/internal/apierr"
	"tract/server/internal/auth"
	"tract/server/internal/snapshot"
	"tract/server/internal/store"
)

var (
	avatarDataRe = regexp.MustCompile(`(?i)^data:image/(jpeg|png|webp);base64,([A-Za-z0-9+/=]+)$`)
	emailRe      = regexp.MustCompile(`^[^\s@]+@[^\s@]+\.[^\s@]+$`)
	deviceKeyRe  = regexp.MustCompile(`^[A-Za-z0-9+/]{43}=$`)
	deviceIDRe   = regexp.MustCompile(`^[A-Za-z0-9_-]{1,80}$`)
	handleErrMsg = "ID: 3–32 символа, латиница, цифры и подчёркивание"
)

// dispatchAuthed handles every action that requires a session, in the
// same relative order as route.ts.
func (s *Server) dispatchAuthed(ctx context.Context, w http.ResponseWriter, r *http.Request, body map[string]any, action, ip string, policy auth.Policy, u store.User) error {
	switch action {
	case "push-config":
		return s.actionPushConfig(ctx, w)
	case "push-subscribe":
		return s.actionPushSubscribe(ctx, w, body, u)
	case "push-unsubscribe":
		return s.actionPushUnsubscribe(ctx, w, body, u)
	case "typing":
		return s.actionTyping(ctx, w, body, u)
	case "chat-timer":
		return s.actionChatTimer(ctx, w, body, u)
	case "handoff-create":
		return s.actionHandoffCreate(ctx, w, u)
	case "change-password":
		return s.actionChangePassword(ctx, w, r, body, u)
	case "recovery-codes-status":
		return s.actionRecoveryStatus(ctx, w, u)
	case "recovery-codes-generate":
		return s.actionRecoveryGenerate(ctx, w, u)
	case "recovery-codes-revoke":
		if err := s.Store.DeleteAllRecoveryCodes(ctx, u.ID); err != nil {
			return err
		}
		s.writeTractOK(w)
		return nil
	case "profile":
		return s.actionProfile(ctx, w, body, u)
	case "preferences":
		return s.actionPreferences(ctx, w, body, u)
	case "sessions-list":
		return s.actionSessionsList(ctx, w, r, u)
	case "sessions-end-others":
		current := store.Digest(auth.CookieToken(r))
		if err := s.Store.DeleteUserSessions(ctx, u.ID, current); err != nil {
			return err
		}
		s.writeTractOK(w)
		return nil
	case "device-key":
		return s.actionDeviceKey(ctx, w, body, ip, u)
	case "device-revoke":
		return s.actionDeviceRevoke(ctx, w, body, ip, u)
	case "invite-create":
		return s.actionInviteCreate(ctx, w, ip, u)
	case "admin-edit", "admin-delete":
		return s.actionAdminEditOrDelete(ctx, w, body, ip, u, action)
	case "security-overview":
		return s.actionSecurityOverview(ctx, w, ip, u)
	case "ban-add":
		return s.actionBanAdd(ctx, w, body, ip, u)
	case "ban-remove":
		return s.actionBanRemove(ctx, w, body, ip, u)
	case "story-create":
		return s.actionStoryCreate(ctx, w, body, u)
	case "story-delete":
		return s.actionStoryDelete(ctx, w, body, u)
	case "lookup":
		return s.actionLookup(ctx, w, body, u)
	case "search":
		return s.actionSearch(ctx, w, body, u)
	case "notice-current", "notice-list", "notice-save":
		return s.notices(ctx, w, body, action, u)
	case "private-send", "private-fetch", "private-ack":
		return s.privateTransport(ctx, w, body, action, u)
	case "secret-send":
		return s.actionSecretSend(ctx, w, body, u)
	case "secret-fetch":
		return s.actionSecretFetch(ctx, w, body, u)
	case "secret-ack":
		return s.actionSecretAck(ctx, w, body, u)
	case "call-start":
		return s.actionCallStart(ctx, w, body, u)
	case "ice-config":
		return s.actionIceConfig(ctx, w, u)
	case "call-status", "call-answer", "call-end", "call-ice":
		return s.actionCallSignal(ctx, w, body, u, action)
	case "call-delete":
		return s.actionCallDelete(ctx, w, body, u)
	case "create-chat":
		return s.actionCreateChat(ctx, w, body, u)
	case "create-channel":
		return s.actionCreateChannel(ctx, w, body, u)
	case "channel-leave":
		return s.actionChannelLeave(ctx, w, body, u)
	case "channel-join":
		return s.actionChannelJoin(ctx, w, body, u)
	case "add-contact":
		return s.actionAddContact(ctx, w, body, u)
	case "remove-contact":
		return s.actionRemoveContact(ctx, w, body, u)
	case "read", "chat-pin", "chat-mute", "chat-unread":
		return s.actionMemberState(ctx, w, body, u, action)
	case "mark-views":
		return s.actionMarkViews(ctx, w, body, u)
	case "chat-edit":
		return s.actionChatEdit(ctx, w, body, u)
	case "chat-delete":
		return s.actionChatDelete(ctx, w, body, u)
	case "send":
		return s.actionSend(ctx, w, body, u)
	case "edit-message", "delete-message":
		return s.actionEditOrDeleteMessage(ctx, w, body, u, action)
	case "delete-messages":
		return s.actionDeleteMessages(ctx, w, body, u)
	case "react":
		return s.actionReact(ctx, w, body, u)
	case "pin-message":
		return s.actionPinMessage(ctx, w, body, u)
	case "forward-message":
		return s.actionForwardMessage(ctx, w, body, u)
	case "save-message":
		return apierr.Fail("Избранное хранится на устройстве. Обновите Tract", 400)
	}
	return apierr.Api("Действие не найдено", 404)
}

// vapidPair mirrors vapid() in src/lib/push.ts: env wins, then the
// stored row, generating+persisting a fresh keypair when absent.
func (s *Server) vapidPair(ctx context.Context) (*store.VapidPair, error) {
	if s.Cfg.VapidPublicKey != "" && s.Cfg.VapidPrivateKey != "" {
		return &store.VapidPair{PublicKey: s.Cfg.VapidPublicKey, PrivateKey: s.Cfg.VapidPrivateKey}, nil
	}
	if stored, found, err := s.Store.AppKeyByID(ctx, "web-push-v1"); err != nil {
		return nil, err
	} else if found {
		return stored, nil
	}
	key, err := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	if err != nil {
		return nil, err
	}
	pub := elliptic.Marshal(key.Curve, key.PublicKey.X, key.PublicKey.Y)
	priv := make([]byte, 32)
	key.D.FillBytes(priv)
	pair := &store.VapidPair{
		PublicKey:  base64.RawURLEncoding.EncodeToString(pub),
		PrivateKey: base64.RawURLEncoding.EncodeToString(priv),
	}
	if err := s.Store.InsertAppKeyIfAbsent(ctx, "web-push-v1", pair.PublicKey, pair.PrivateKey); err != nil {
		return nil, err
	}
	if saved, found, err := s.Store.AppKeyByID(ctx, "web-push-v1"); err == nil && found {
		return saved, nil
	}
	return pair, nil
}

func (s *Server) actionPushConfig(ctx context.Context, w http.ResponseWriter) error {
	k, err := s.vapidPair(ctx)
	if err != nil {
		return err
	}
	s.writeTractJSON(w, http.StatusOK, map[string]string{"publicKey": k.PublicKey})
	return nil
}

var handoffAlphabet = "23456789ABCDEFGHJKMNPQRSTUVWXYZ"

func (s *Server) actionHandoffCreate(ctx context.Context, w http.ResponseWriter, u store.User) error {
	if err := s.rateLimit(ctx, "handoff-create:"+u.ID, 30); err != nil {
		return err
	}
	now := time.Now()
	if err := s.Store.DeleteHandoffsForUserOrExpired(ctx, u.ID, now); err != nil {
		return err
	}
	expiresAt := now.Add(15 * time.Minute)
	for attempt := 0; attempt < 5; attempt++ {
		raw := make([]byte, 32)
		if _, err := rand.Read(raw); err != nil {
			return err
		}
		var sb strings.Builder
		for _, n := range raw {
			if n >= 248 {
				continue
			}
			sb.WriteByte(handoffAlphabet[int(n)%len(handoffAlphabet)])
			if sb.Len() == 6 {
				break
			}
		}
		code := sb.String()
		if len(code) != 6 {
			continue
		}
		inserted, err := s.Store.InsertHandoff(ctx, store.Digest("handoff:"+code), u.ID, expiresAt)
		if err != nil {
			return err
		}
		if inserted {
			s.writeTractJSON(w, http.StatusOK, map[string]string{
				"code":      code,
				"expiresAt": snapshot.ISO(expiresAt),
			})
			return nil
		}
	}
	return apierr.Api("Не удалось создать код, попробуйте ещё раз", 500)
}

func (s *Server) actionChangePassword(ctx context.Context, w http.ResponseWriter, r *http.Request, body map[string]any, u store.User) error {
	if err := s.rateLimit(ctx, "password:"+u.ID, 30); err != nil {
		return err
	}
	next, err := apierr.FieldValue(body, "next", 128, 8)
	if err != nil {
		return err
	}
	if !auth.CheckPassword(body["current"], u.Password) {
		return apierr.Api("Текущий пароль неверен", 403)
	}
	hash, err := auth.HashPassword(next)
	if err != nil {
		return err
	}
	if err := s.Store.UpdatePassword(ctx, u.ID, hash); err != nil {
		return err
	}
	current := store.Digest(auth.CookieToken(r))
	if err := s.Store.DeleteUserSessions(ctx, u.ID, current); err != nil {
		return err
	}
	s.writeTractOK(w)
	return nil
}

func (s *Server) actionRecoveryStatus(ctx context.Context, w http.ResponseWriter, u store.User) error {
	total, unused, err := s.Store.RecoveryCounts(ctx, u.ID)
	if err != nil {
		return err
	}
	s.writeTractJSON(w, http.StatusOK, map[string]int{"total": total, "unused": unused})
	return nil
}

func (s *Server) actionRecoveryGenerate(ctx context.Context, w http.ResponseWriter, u store.User) error {
	if err := s.rateLimit(ctx, "recovery-generate:"+u.ID, 5); err != nil {
		return err
	}
	if err := s.Store.DeleteUnusedRecoveryCodes(ctx, u.ID); err != nil {
		return err
	}
	codes := make([]string, 0, 8)
	for i := 0; i < 8; i++ {
		raw := make([]byte, 6)
		if _, err := rand.Read(raw); err != nil {
			return err
		}
		code := strings.ToUpper(hex.EncodeToString(raw))
		codes = append(codes, code)
		if err := s.Store.InsertRecoveryCode(ctx, newUUID(), u.ID, store.Digest("recovery:"+code)); err != nil {
			return err
		}
	}
	s.writeTractJSON(w, http.StatusOK, map[string][]string{"codes": codes})
	return nil
}

func (s *Server) actionProfile(ctx context.Context, w http.ResponseWriter, body map[string]any, u store.User) error {
	uid := u.ID
	fields := map[string]any{}
	if _, isStr := apierr.StringField(body, "name"); isStr {
		v, err := apierr.FieldValue(body, "name", 60, 2)
		if err != nil {
			return err
		}
		fields["name"] = v
	}
	if _, isStr := apierr.StringField(body, "bio"); isStr {
		v, err := apierr.FieldValue(body, "bio", 180, 0)
		if err != nil {
			return err
		}
		fields["bio"] = v
	}
	if rawEmail, isStr := apierr.StringField(body, "email"); isStr {
		raw := strings.TrimSpace(rawEmail)
		if raw != "" {
			if len([]rune(raw)) > 254 {
				return apierr.Api("Некорректный email", 400)
			}
			email := strings.ToLower(raw)
			if !emailRe.MatchString(email) {
				return apierr.Api("Некорректный email", 400)
			}
			clash, err := s.Store.EmailTakenByOther(ctx, email, uid)
			if err != nil {
				return err
			}
			if clash {
				return apierr.Api("Этот email уже используется", 409)
			}
			fields["email"] = email
		} else {
			fields["email"] = nil
		}
	}
	if rawHandle, isStr := apierr.StringField(body, "handle"); isStr {
		handle := normalizeID(rawHandle)
		myHandle := ""
		if u.Handle != nil {
			myHandle = *u.Handle
		}
		if myHandle == "611" && handle != "611" {
			return apierr.Api("ID @611 нельзя изменить", 403)
		}
		if handle == "611" && myHandle != "611" {
			return apierr.Api("Этот ID зарезервирован", 403)
		}
		if handle != "" && !handleRe.MatchString(handle) {
			return apierr.Api(handleErrMsg, 400)
		}
		if handle != "" {
			clash, err := s.Store.HandleTakenByOther(ctx, handle, uid)
			if err != nil {
				return err
			}
			if clash {
				return apierr.Api("Этот ID уже занят", 409)
			}
			fields["handle"] = handle
		} else {
			fields["handle"] = nil
		}
	}
	if dv, ok := body["discoverable"].(bool); ok {
		fields["discoverable"] = dv
	}
	if rawAvatar, isStr := apierr.StringField(body, "avatar"); isStr {
		avatar := strings.TrimSpace(rawAvatar)
		if avatar == "" {
			if err := s.Store.DeleteAvatar(ctx, uid); err != nil {
				return err
			}
			fields["avatar"] = ""
		} else {
			m := avatarDataRe.FindStringSubmatch(avatar)
			if m == nil {
				return apierr.Api("Фото профиля не подходит — выберите другое", 400)
			}
			data, err := base64.StdEncoding.DecodeString(m[2])
			if err != nil {
				data, err = base64.RawStdEncoding.DecodeString(m[2])
			}
			if err != nil || len(data) == 0 || len(data) > 512*1024 {
				return apierr.Api("Фото профиля не подходит — выберите другое", 413)
			}
			mime := "image/" + strings.ToLower(m[1])
			etag := store.Digest(string(data))[:12]
			if err := s.Store.UpsertAvatar(ctx, uid, mime, data, etag); err != nil {
				return err
			}
			fields["avatar"] = "/api/avatar/" + uid + "?v=" + etag
		}
	}
	if len(fields) == 0 {
		return apierr.Api("Нет изменений профиля", 400)
	}
	if err := s.Store.UpdateProfile(ctx, uid, fields); err != nil {
		return err
	}
	s.writeTractOK(w)
	return nil
}

func (s *Server) actionPreferences(ctx context.Context, w http.ResponseWriter, body map[string]any, u store.User) error {
	key, err := apierr.FieldValue(body, "key", 24, 1)
	if err != nil {
		return err
	}
	booleanKeys := map[string]bool{
		"notifications": true, "sounds": true, "animations": true, "onlineStatus": true,
	}
	isBoolKey := booleanKeys[key]
	if !isBoolKey && key != "avatarVisibility" {
		return apierr.Api("Неизвестная настройка", 400)
	}
	if isBoolKey {
		if _, ok := body["enabled"].(bool); !ok {
			return apierr.Api("Неизвестная настройка", 400)
		}
	} else if en, ok := body["enabled"].(string); !ok || (en != "none" && en != "contacts" && en != "everyone") {
		return apierr.Api("Неизвестная настройка", 400)
	}
	merged := map[string]json.RawMessage{}
	if len(u.Preferences) > 0 {
		_ = json.Unmarshal(u.Preferences, &merged)
	}
	enabledRaw, _ := json.Marshal(body["enabled"])
	merged[key] = enabledRaw
	out, _ := json.Marshal(merged)
	if err := s.Store.SetPreferences(ctx, u.ID, out); err != nil {
		return err
	}
	s.writeTractOK(w)
	return nil
}

type sessionOut struct {
	Current   bool   `json:"current"`
	Agent     string `json:"agent"`
	CreatedAt string `json:"createdAt"`
}

func (s *Server) actionSessionsList(ctx context.Context, w http.ResponseWriter, r *http.Request, u store.User) error {
	current := store.Digest(auth.CookieToken(r))
	rows, err := s.Store.ListSessions(ctx, u.ID)
	if err != nil {
		return err
	}
	sort.SliceStable(rows, func(i, j int) bool {
		return rows[i].CreatedAt.After(rows[j].CreatedAt)
	})
	out := make([]sessionOut, 0, len(rows))
	for _, row := range rows {
		out = append(out, sessionOut{
			Current:   row.Token == current,
			Agent:     row.Agent,
			CreatedAt: snapshot.ISO(row.CreatedAt),
		})
	}
	s.writeTractJSON(w, http.StatusOK, map[string]any{"sessions": out})
	return nil
}

func (s *Server) actionDeviceKey(ctx context.Context, w http.ResponseWriter, body map[string]any, ip string, u store.User) error {
	publicKey, err := apierr.FieldValue(body, "publicKey", 100, 1)
	if err != nil {
		return err
	}
	if !deviceKeyRe.MatchString(publicKey) {
		return apierr.Api("Некорректный ключ", 400)
	}
	deviceID := "primary"
	if rawID, isStr := apierr.StringField(body, "deviceId"); isStr && strings.TrimSpace(rawID) != "" {
		v, err := apierr.FieldValue(body, "deviceId", 80, 1)
		if err != nil {
			return err
		}
		deviceID = v
	}
	if !deviceIDRe.MatchString(deviceID) {
		return apierr.Api("Некорректный идентификатор устройства", 400)
	}
	if banned, err := s.banFor(ctx, "", deviceID); err != nil {
		return err
	} else if banned {
		return apierr.Api(banMessage, 403)
	}
	deviceName := ""
	if _, isStr := apierr.StringField(body, "name"); isStr {
		v, err := apierr.FieldValue(body, "name", 80, 0)
		if err != nil {
			return err
		}
		deviceName = v
	}
	fresh, found, err := s.Store.UserByID(ctx, u.ID)
	if err != nil {
		return err
	}
	var savedKey *string
	if found {
		savedKey = fresh.PublicKey
	}
	isNew, err := s.Store.RegisterDevice(ctx, u.ID, deviceID, publicKey, deviceName, savedKey)
	if err != nil {
		return err
	}
	if isNew {
		s.Store.LogSecurity(ctx, "device_key", &u.ID, ip, &deviceID)
	}
	s.writeTractJSON(w, http.StatusOK, map[string]any{"ok": true, "deviceId": deviceID})
	return nil
}

func (s *Server) actionDeviceRevoke(ctx context.Context, w http.ResponseWriter, body map[string]any, ip string, u store.User) error {
	deviceID, err := apierr.FieldValue(body, "deviceId", 80, 1)
	if err != nil {
		return err
	}
	if !deviceIDRe.MatchString(deviceID) {
		return apierr.Api("Некорректный идентификатор устройства", 400)
	}
	if err := s.Store.DeleteDevice(ctx, u.ID, deviceID); err != nil {
		return err
	}
	s.Store.LogSecurity(ctx, "device_revoke", &u.ID, ip, &deviceID)
	s.writeTractOK(w)
	return nil
}
