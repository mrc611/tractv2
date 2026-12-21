package httpapi

import (
	"context"
	"net/http"
	"time"

	"tract/server/internal/apierr"
	"tract/server/internal/store"
)

func (s *Server) actionPushSubscribe(ctx context.Context, w http.ResponseWriter, body map[string]any, u store.User) error {
	if err := s.rateLimit(ctx, "push:"+u.ID, 30); err != nil {
		return err
	}
	if s.Push == nil {
		return apierr.Api("Не удалось сохранить изменения. Попробуйте ещё раз.", 500)
	}
	if err := s.Push.Subscribe(ctx, u.ID, body["subscription"]); err != nil {
		return err
	}
	s.writeTractOK(w)
	return nil
}

func (s *Server) actionPushUnsubscribe(ctx context.Context, w http.ResponseWriter, body map[string]any, u store.User) error {
	endpoint, err := apierr.FieldValue(body, "endpoint", 1800, 1)
	if err != nil {
		return err
	}
	if err := s.Store.DeletePushSubscriptionForUser(ctx, u.ID, endpoint); err != nil {
		return err
	}
	s.writeTractOK(w)
	return nil
}

// scheduleChatPush mirrors push(chat) in route.ts: it runs after the write
// succeeds, on its own context, so a slow push service never delays the
// response and a finished request does not cancel the delivery.
func (s *Server) scheduleChatPush(ctx context.Context, chat store.Chat, u store.User) {
	if s.Push == nil {
		return
	}
	origin := originFrom(ctx)
	title := u.Name
	if chat.Kind == "group" || chat.Kind == "channel" {
		title = chat.Name
	}
	go func() {
		bg, cancel := context.WithTimeout(context.Background(), 30*time.Second)
		defer cancel()
		pair, err := s.vapidPair(bg)
		if err != nil {
			s.log().Error("push: vapid pair failed", "error", err)
			return
		}
		s.Push.NotifyChat(bg, pair, chat.ID, u.ID, title, chat.Kind == "secret", origin)
	}()
}
