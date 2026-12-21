package httpapi

import (
	"context"
	"net/http"
	"strings"

	"tract/server/internal/apierr"
	"tract/server/internal/snapshot"
	"tract/server/internal/store"
)

// peopleWithoutWorkspaceFlag keeps lookup/search JSON identical to TS
// publicUsersWithDevices (workspaceMember is a snapshot-only field).
func peopleWithoutWorkspaceFlag(people []snapshot.PersonOut) []snapshot.PersonOut {
	for i := range people {
		people[i].WorkspaceMember = nil
	}
	return people
}

func (s *Server) actionLookup(ctx context.Context, w http.ResponseWriter, body map[string]any, u store.User) error {
	if s.Snapshot == nil {
		return apierr.Api("Не удалось сохранить изменения. Попробуйте ещё раз.", 500)
	}
	if err := s.rateLimit(ctx, "lookup:"+u.ID, 120); err != nil {
		return err
	}
	raw := ""
	if v, ok := body["query"].(string); ok {
		raw = v
	} else if v, ok := body["handle"].(string); ok {
		raw = v
	}
	handle := normalizeID(raw)
	if !handleRe.MatchString(handle) {
		return apierr.Fail("Введите @ID", 400)
	}
	person, found, err := s.Store.DiscoverableUserByHandle(ctx, handle)
	if err != nil {
		return err
	}
	if !found {
		return apierr.Fail("Пользователь с таким ID не найден или скрыт из поиска", 404)
	}
	if person.ID == u.ID {
		return apierr.Fail("Это ваш собственный ID", 400)
	}
	contactIDs, err := s.Store.ContactIDs(ctx, u.ID)
	if err != nil {
		return err
	}
	contactSet := map[string]bool{}
	for _, id := range contactIDs {
		contactSet[id] = true
	}
	people, err := s.Snapshot.People(ctx, []store.User{person}, u, contactSet)
	if err != nil {
		return err
	}
	people = peopleWithoutWorkspaceFlag(people)
	if len(people) == 0 {
		return apierr.Fail("Пользователь с таким ID не найден или скрыт из поиска", 404)
	}
	s.writeTractJSON(w, http.StatusOK, map[string]any{"person": people[0]})
	return nil
}

type channelHit struct {
	ID          string `json:"id"`
	Name        string `json:"name"`
	Avatar      string `json:"avatar"`
	Description string `json:"description"`
	MemberCount int    `json:"memberCount"`
	Joined      bool   `json:"joined"`
}

func (s *Server) actionSearch(ctx context.Context, w http.ResponseWriter, body map[string]any, u store.User) error {
	if s.Snapshot == nil {
		return apierr.Api("Не удалось сохранить изменения. Попробуйте ещё раз.", 500)
	}
	if err := s.rateLimit(ctx, "search:"+u.ID, 600); err != nil {
		return err
	}
	q := ""
	if v, ok := body["query"].(string); ok {
		q = v
	}
	q = strings.ToLower(strings.TrimSpace(strings.TrimLeft(strings.TrimSpace(q), "@")))
	if len([]rune(q)) > 64 {
		q = string([]rune(q)[:64])
	}
	if q == "" {
		s.writeTractJSON(w, http.StatusOK, map[string]any{
			"people": []snapshot.PersonOut{}, "channels": []channelHit{},
		})
		return nil
	}
	userRows, err := s.Store.SearchUsers(ctx, u.ID, q, 8)
	if err != nil {
		return err
	}
	contactIDs, err := s.Store.ContactIDs(ctx, u.ID)
	if err != nil {
		return err
	}
	contactSet := map[string]bool{}
	for _, id := range contactIDs {
		contactSet[id] = true
	}
	people, err := s.Snapshot.People(ctx, userRows, u, contactSet)
	if err != nil {
		return err
	}
	people = peopleWithoutWorkspaceFlag(people)
	channels, err := s.Store.SearchChannels(ctx, u.ID, u.Workspace, tractChannelID, q, 8)
	if err != nil {
		return err
	}
	hits := make([]channelHit, 0, len(channels))
	for _, c := range channels {
		hits = append(hits, channelHit{
			ID: c.ID, Name: c.Name, Avatar: c.Avatar, Description: c.Description,
			MemberCount: c.MemberCount, Joined: c.Joined,
		})
	}
	s.writeTractJSON(w, http.StatusOK, map[string]any{"people": people, "channels": hits})
	return nil
}
