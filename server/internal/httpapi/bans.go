package httpapi

import (
	"context"
	"net/http"
	"strings"

	"tract/server/internal/apierr"
	"tract/server/internal/store"
)

const banMessage = "Доступ приостановлен администратором"

// banFor reports whether an account or a device is blocked. Addresses are
// not blocked: the proxy hides them (everyone would look the same), so a
// block keys on the account id or the secret-chat device id only.
func (s *Server) banFor(ctx context.Context, userID, deviceID string) (bool, error) {
	_, found, err := s.Store.BanFor(ctx, userID, deviceID)
	if err != nil {
		return false, err
	}
	return found, nil
}

// actionBanAdd blocks one account id or device id. Superuser only:
// a moderator watches, but cannot act.
func (s *Server) actionBanAdd(ctx context.Context, w http.ResponseWriter, body map[string]any, ip string, u store.User) error {
	if err := s.allowSuperuser(ctx, ip, "ban-add", u); err != nil {
		return err
	}
	kind, err := apierr.FieldValue(body, "kind", 10, 1)
	if err != nil {
		return err
	}
	if kind != "user" && kind != "device" {
		return apierr.Api("Неизвестный тип блокировки", 400)
	}
	value, err := apierr.FieldValue(body, "value", 160, 1)
	if err != nil {
		return err
	}
	value = strings.TrimSpace(strings.TrimPrefix(value, "#"))
	if kind == "device" && !deviceIDRe.MatchString(value) {
		return apierr.Api("Некорректный идентификатор устройства", 400)
	}
	reason, _ := apierr.StringField(body, "reason")
	reason = strings.TrimSpace(reason)
	if len([]rune(reason)) > 120 {
		reason = string([]rune(reason)[:120])
	}
	if kind == "user" && value == u.ID {
		return apierr.Api("Свой аккаунт блокировать нельзя", 403)
	}
	if err := s.Store.AddBan(ctx, newUUID(), kind, value, reason, u.ID); err != nil {
		return err
	}
	detail := kind + ":" + value
	s.Store.LogSecurity(ctx, "ban_add", &u.ID, ip, &detail)
	s.writeTractOK(w)
	return nil
}

// actionBanRemove lifts one block. Superuser only.
func (s *Server) actionBanRemove(ctx context.Context, w http.ResponseWriter, body map[string]any, ip string, u store.User) error {
	if err := s.allowSuperuser(ctx, ip, "ban-remove", u); err != nil {
		return err
	}
	id, err := apierr.FieldValue(body, "id", 160, 1)
	if err != nil {
		return err
	}
	if err := s.Store.RemoveBan(ctx, id); err != nil {
		return err
	}
	s.Store.LogSecurity(ctx, "ban_remove", &u.ID, ip, &id)
	s.writeTractOK(w)
	return nil
}
