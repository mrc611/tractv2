package httpapi

import (
	"context"
	"crypto/rand"
	"encoding/base64"
	"fmt"
	"net/http"
	"strings"
	"time"

	"tract/server/internal/apierr"
	"tract/server/internal/auth"
	"tract/server/internal/store"
)

const adminID = "611"

// isoTime formats a time like JS Date#toISOString (millisecond precision).
func isoTime(t time.Time) string {
	return t.UTC().Format("2006-01-02T15:04:05.000Z")
}

// randomToken mirrors randomBytes(n).toString("base64url").
func randomToken(n int) string {
	buf := make([]byte, n)
	_, _ = rand.Read(buf)
	return base64.RawURLEncoding.EncodeToString(buf)
}

// isSuperuser mirrors src/lib/server.ts isSuperuser: only @611 with the
// admin role may create accounts, edit or delete them.
func isSuperuser(u store.User) bool {
	return u.Handle != nil && *u.Handle == adminID && u.Role == "admin"
}

// allowSuperuser mirrors allowSuperuser() in route.ts.
func (s *Server) allowSuperuser(ctx context.Context, ip, action string, u store.User) error {
	if isSuperuser(u) {
		return nil
	}
	s.Store.LogSecurity(ctx, "admin_forbidden", &u.ID, ip, &action)
	return apierr.Api("Только суперюзер @611 может выполнять это действие", 403)
}

// actionInviteCreate mirrors the admin invite action.
func (s *Server) actionInviteCreate(ctx context.Context, w http.ResponseWriter, ip string, u store.User) error {
	if u.Role != "admin" {
		action := "invite-create"
		s.Store.LogSecurity(ctx, "admin_forbidden", &u.ID, ip, &action)
		return apierr.Api("Нужны права администратора", 403)
	}
	if err := s.rateLimit(ctx, "invite:"+u.ID, 40); err != nil {
		return err
	}
	token := randomToken(24)
	expiresAt := time.Now().Add(7 * 24 * time.Hour)
	if err := s.Store.InsertInvite(ctx, store.InviteParams{
		TokenDigest: store.Digest(token),
		Workspace:   u.Workspace,
		CreatedBy:   u.ID,
		Role:        "user",
		ExpiresAt:   expiresAt,
	}); err != nil {
		return err
	}
	s.Store.LogSecurity(ctx, "invite_created", &u.ID, ip, nil)
	s.writeTractJSON(w, http.StatusOK, map[string]any{
		"token":     token,
		"expiresAt": isoTime(expiresAt),
	})
	return nil
}

// actionAdminEditOrDelete ports admin-edit / admin-delete.
func (s *Server) actionAdminEditOrDelete(ctx context.Context, w http.ResponseWriter, body map[string]any, ip string, u store.User, action string) error {
	if err := s.allowSuperuser(ctx, ip, action, u); err != nil {
		return err
	}
	id, err := apierr.FieldValue(body, "id", 160, 1)
	if err != nil {
		return err
	}
	p, found, err := s.Store.UserByID(ctx, id)
	if err != nil {
		return err
	}
	if !found || p.Workspace != u.Workspace || id == u.ID {
		return apierr.Api("Свой профиль изменяйте в настройках", 403)
	}
	if action == "admin-delete" {
		if p.Handle != nil && *p.Handle == adminID {
			return apierr.Api("Этот аккаунт защищён", 403)
		}
		detail := p.Name
		if p.Handle != nil && *p.Handle != "" {
			detail = *p.Handle
		}
		s.Store.LogSecurity(ctx, "admin_delete", &id, ip, &detail)
		if err := s.Store.AdminDeleteUser(ctx, id, u.ID); err != nil {
			return err
		}
		s.writeTractOK(w)
		return nil
	}

	targetHandle := p.Handle
	if raw, ok := apierr.StringField(body, "handle"); ok {
		h := strings.ToLower(strings.TrimLeft(strings.TrimSpace(raw), "@"))
		targetHandle = &h
	}
	if targetHandle != nil && *targetHandle == adminID &&
		(p.Handle == nil || *p.Handle != adminID) {
		return apierr.Api("Этот ID зарезервирован", 403)
	}
	newRole := "user"
	if p.Handle != nil && *p.Handle == adminID {
		newRole = "admin"
	} else {
		switch r, _ := body["role"].(string); r {
		case "admin":
			newRole = "admin"
		case "moderator":
			// Moderators read the security console and nothing else.
			newRole = "moderator"
		}
	}
	name, err := apierr.FieldValue(body, "name", 60, 2)
	if err != nil {
		return err
	}
	var handleArg *string
	if targetHandle != nil && handleRe.MatchString(*targetHandle) {
		handleArg = targetHandle
	}
	var passwordArg *string
	if pw, ok := body["password"].(string); ok && pw != "" {
		hash, err := auth.HashPassword(pw)
		if err != nil {
			return err
		}
		passwordArg = &hash
	}
	if err := s.Store.AdminUpdateUser(ctx, id, name, newRole, handleArg, passwordArg); err != nil {
		return err
	}
	dash := func(s string) string {
		if s == "" {
			return "-"
		}
		return s
	}
	from, to := "", ""
	if p.Handle != nil {
		from = *p.Handle
	}
	if targetHandle != nil {
		to = *targetHandle
	}
	detail := fmt.Sprintf("%s->%s:%s", dash(from), dash(to), newRole)
	s.Store.LogSecurity(ctx, "admin_edit", &id, ip, &detail)
	s.writeTractOK(w)
	return nil
}
