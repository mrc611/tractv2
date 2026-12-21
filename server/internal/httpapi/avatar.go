package httpapi

import (
	"net/http"
	"strconv"
)

// handleAvatar mirrors GET /api/avatar/[id] in TS: same workspace, contact
// either way or a shared chat (admins see the workspace), hash ETags and a
// one-year private cache.
func (s *Server) handleAvatar(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	u, ok, err := s.sessionUser(r)
	if err != nil {
		w.WriteHeader(http.StatusInternalServerError)
		return
	}
	if !ok {
		plainText(w, http.StatusUnauthorized, "Требуется вход")
		return
	}
	if id != u.ID {
		target, found, err := s.Store.UserByID(r.Context(), id)
		if err != nil {
			w.WriteHeader(http.StatusInternalServerError)
			return
		}
		if !found || target.Workspace != u.Workspace {
			w.WriteHeader(http.StatusNotFound)
			return
		}
		if u.Role != "admin" {
			linked, err := s.Store.ContactLinkExists(r.Context(), u.ID, id)
			if err != nil {
				w.WriteHeader(http.StatusInternalServerError)
				return
			}
			if !linked {
				shared, err := s.Store.SharedChatExists(r.Context(), u.ID, id)
				if err != nil {
					w.WriteHeader(http.StatusInternalServerError)
					return
				}
				if !shared {
					w.WriteHeader(http.StatusNotFound)
					return
				}
			}
		}
	}
	row, found, err := s.Store.AvatarByUserID(r.Context(), id)
	if err != nil {
		w.WriteHeader(http.StatusInternalServerError)
		return
	}
	if !found {
		w.Header().Set("Cache-Control", "private, max-age=60")
		w.WriteHeader(http.StatusNotFound)
		return
	}
	etag := `"` + row.Etag + `"`
	if r.Header.Get("If-None-Match") == etag {
		w.Header().Set("ETag", etag)
		w.WriteHeader(http.StatusNotModified)
		return
	}
	h := w.Header()
	h.Set("Content-Type", row.Mime)
	h.Set("Content-Length", strconv.Itoa(len(row.Data)))
	h.Set("Cache-Control", "private, max-age=31536000, immutable")
	h.Set("ETag", etag)
	h.Set("X-Content-Type-Options", "nosniff")
	w.WriteHeader(http.StatusOK)
	_, _ = w.Write(row.Data)
}
