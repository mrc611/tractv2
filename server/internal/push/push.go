// Package push ports src/lib/push.ts: subscription validation, WebPush
// delivery (RFC 8291/8292) and the notification payloads the client's
// service worker expects.
package push

import (
	"context"
	"encoding/json"
	"log/slog"
	"net/http"
	"net/url"
	"regexp"
	"strings"
	"sync"
	"time"

	webpush "github.com/SherClockHolmes/webpush-go"

	"tract/server/internal/apierr"
	"tract/server/internal/store"
)

var (
	authKeyRe   = regexp.MustCompile(`^[A-Za-z0-9_-]{20,32}$`)
	p256dhKeyRe = regexp.MustCompile(`^[A-Za-z0-9_-]{85,90}$`)
)

var allowedHosts = map[string]bool{
	"fcm.googleapis.com":                true,
	"android.googleapis.com":            true,
	"updates.push.services.mozilla.com": true,
	"web.push.apple.com":                true,
}

// Service sends notifications through the shared VAPID keypair kept in
// tract_app_keys (or the env override).
type Service struct {
	Store   *store.Store
	Subject string
	Logger  *slog.Logger
	// Client is replaceable in tests; defaults to a 7s-timeout client.
	Client *http.Client
}

func (s *Service) log() *slog.Logger {
	if s.Logger != nil {
		return s.Logger
	}
	return slog.Default()
}

func (s *Service) client() *http.Client {
	if s.Client != nil {
		return s.Client
	}
	return &http.Client{Timeout: 7 * time.Second}
}

// Subscribe validates and stores one browser subscription exactly like
// the TS handler (including every Russian error message).
func (s *Service) Subscribe(ctx context.Context, userID string, raw any) error {
	obj, ok := raw.(map[string]any)
	if !ok {
		return apierr.Fail("Некорректная push-подписка", 400)
	}
	endpoint, _ := obj["endpoint"].(string)
	keys, _ := obj["keys"].(map[string]any)
	auth, _ := keys["auth"].(string)
	p256dh, _ := keys["p256dh"].(string)
	if endpoint == "" || len(endpoint) > 1800 || auth == "" || p256dh == "" {
		return apierr.Fail("Некорректная push-подписка", 400)
	}
	u, err := url.Parse(endpoint)
	if err != nil {
		return apierr.Fail("Этот сервис push-уведомлений не поддерживается", 400)
	}
	host := strings.ToLower(u.Hostname())
	hostOK := allowedHosts[host] ||
		strings.HasSuffix(host, ".push.services.mozilla.com") ||
		strings.HasSuffix(host, ".notify.windows.com") ||
		strings.HasSuffix(host, ".push.apple.com")
	if u.Scheme != "https" || u.Port() != "" || u.User != nil || !hostOK {
		return apierr.Fail("Этот сервис push-уведомлений не поддерживается", 400)
	}
	if !authKeyRe.MatchString(auth) || !p256dhKeyRe.MatchString(p256dh) {
		return apierr.Fail("Некорректные ключи подписки", 400)
	}
	existing, err := s.Store.PushSubscriptionsByUser(ctx, userID)
	if err != nil {
		return err
	}
	if len(existing) >= 10 {
		same := false
		for _, row := range existing {
			if row.Endpoint == endpoint {
				same = true
				break
			}
		}
		if !same {
			return apierr.Fail("Слишком много устройств с push-уведомлениями", 400)
		}
	}
	encoded, err := json.Marshal(map[string]string{"auth": auth, "p256dh": p256dh})
	if err != nil {
		return err
	}
	return s.Store.UpsertPushSubscription(ctx, endpoint, userID, encoded)
}

// NotifyChat sends one notification per subscribed device of the chat's
// other, unmuted members whose account has notifications enabled.
func (s *Service) NotifyChat(ctx context.Context, pair *store.VapidPair, chatID, senderID, title string, secret bool, origin string) {
	recipients, err := s.Store.PushRecipientsForChat(ctx, chatID, senderID)
	if err != nil {
		s.log().Error("push recipients failed", "error", err)
		return
	}
	enabled := make([]store.PushRecipient, 0, len(recipients))
	seen := map[string]bool{}
	userIDs := make([]string, 0, len(recipients))
	for _, r := range recipients {
		prefs := map[string]any{}
		if len(r.Preferences) > 0 {
			_ = json.Unmarshal(r.Preferences, &prefs)
		}
		if off, ok := prefs["notifications"].(bool); ok && !off {
			continue
		}
		enabled = append(enabled, r)
		if !seen[r.UserID] {
			seen[r.UserID] = true
			userIDs = append(userIDs, r.UserID)
		}
	}
	if len(enabled) == 0 {
		return
	}
	unread, err := s.Store.UnreadTotals(ctx, userIDs)
	if err != nil {
		// Badge falls back to +1 in the worker, same as TS.
		unread = map[string]int{}
	}
	subject := s.Subject
	if subject == "" {
		subject = origin
	}
	var wg sync.WaitGroup
	for _, r := range enabled {
		wg.Add(1)
		go func(r store.PushRecipient) {
			defer wg.Done()
			payload := map[string]any{
				"title":  title,
				"body":   "Вам отправили новое сообщение",
				"chatId": chatID,
			}
			if secret {
				payload["title"] = "Tract · Секретный чат"
				payload["body"] = "Новое защищённое сообщение"
			}
			if total, ok := unread[r.UserID]; ok {
				payload["unread"] = total
			}
			s.sendOne(ctx, pair, r.PushSubscription, payload, 3600, subject)
		}(r)
	}
	wg.Wait()
}

// NotifyCall rings every subscribed device of the callee (notifyCall in
// push.ts), honoring the notifications preference.
func (s *Service) NotifyCall(ctx context.Context, pair *store.VapidPair, callee, callerName string, video bool, origin, callID string) {
	recipients, err := s.Store.PushRecipientsForUser(ctx, callee)
	if err != nil {
		s.log().Error("call push recipients failed", "error", err)
		return
	}
	subject := s.Subject
	if subject == "" {
		subject = origin
	}
	body := "Входящий звонок"
	if video {
		body = "Видеозвонок"
	}
	var wg sync.WaitGroup
	for _, r := range recipients {
		prefs := map[string]any{}
		if len(r.Preferences) > 0 {
			_ = json.Unmarshal(r.Preferences, &prefs)
		}
		if off, ok := prefs["notifications"].(bool); ok && !off {
			continue
		}
		wg.Add(1)
		go func(r store.PushRecipient) {
			defer wg.Done()
			s.sendOne(ctx, pair, r.PushSubscription, map[string]any{
				"kind": "call", "callId": callID,
				"title": callerName, "body": body,
			}, 60, subject)
		}(r)
	}
	wg.Wait()
}

// sendOne posts one encrypted notification and drops dead subscriptions.
func (s *Service) sendOne(ctx context.Context, pair *store.VapidPair, sub store.PushSubscription, payload map[string]any, ttl int, subject string) {
	var keys store.PushKeys
	if err := json.Unmarshal(sub.Keys, &keys); err != nil {
		return
	}
	body, err := json.Marshal(payload)
	if err != nil {
		return
	}
	resp, err := webpush.SendNotificationWithContext(ctx, body, &webpush.Subscription{
		Endpoint: sub.Endpoint,
		Keys:     webpush.Keys{Auth: keys.Auth, P256dh: keys.P256dh},
	}, &webpush.Options{
		HTTPClient:      s.client(),
		Subscriber:      subject,
		TTL:             ttl,
		VAPIDPublicKey:  pair.PublicKey,
		VAPIDPrivateKey: pair.PrivateKey,
	})
	code := 0
	if resp != nil {
		code = resp.StatusCode
		_ = resp.Body.Close()
	}
	if code == http.StatusNotFound || code == http.StatusGone {
		if err := s.Store.DeletePushSubscription(ctx, sub.Endpoint); err != nil {
			s.log().Error("drop push subscription failed", "error", err)
		}
		return
	}
	if err != nil {
		s.log().Warn("push send failed", "error", err, "status", code)
	}
}
