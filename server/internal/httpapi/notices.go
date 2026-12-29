package httpapi

import (
	"context"
	"encoding/json"
	"net/http"
	"time"
	"tract/server/internal/apierr"
	"tract/server/internal/store"
)

type noticeItem struct {
	Icon  string `json:"icon"`
	Title string `json:"title"`
	Text  string `json:"text"`
}

func parseNotice(body map[string]any) (store.Notice, error) {
	var n store.Notice
	var err error
	n.Title, err = apierr.FieldValue(body, "title", 90, 1)
	if err != nil {
		return n, err
	}
	n.ID, _ = body["id"].(string)
	if n.ID != "" && !secretChatIDRe.MatchString(n.ID) {
		return n, apierr.Fail("Неверный ID", 400)
	}
	if body["publishAt"] != nil {
		raw, _ := body["publishAt"].(string)
		at, err := time.Parse(time.RFC3339, raw)
		if err != nil {
			return n, apierr.Fail("Проверьте дату публикации", 400)
		}
		n.PublishAt = &at
	}
	list, _ := body["items"].([]any)
	if len(list) < 1 || len(list) > 6 {
		return n, apierr.Fail("Добавьте от 1 до 6 пунктов", 400)
	}
	items := []noticeItem{}
	for _, raw := range list {
		obj, _ := raw.(map[string]any)
		title, err := apierr.FieldValue(obj, "title", 80, 1)
		if err != nil {
			return n, err
		}
		text, err := apierr.FieldValue(obj, "text", 400, 1)
		if err != nil {
			return n, err
		}
		icon, _ := obj["icon"].(string)
		switch icon {
		case "vibrate", "badge", "sparkles", "bell", "keyboard", "menu":
		default:
			return n, apierr.Fail("Выберите значок", 400)
		}
		items = append(items, noticeItem{icon, title, text})
	}
	n.Items, err = json.Marshal(items)
	return n, err
}
func (s *Server) notices(ctx context.Context, w http.ResponseWriter, body map[string]any, action string, u store.User) error {
	if action != "notice-current" && u.Role != "admin" {
		return apierr.Fail("Только для администратора", 403)
	}
	if action != "notice-save" {
		rows, err := s.Store.Notices(ctx, u.Workspace, action == "notice-list")
		if err != nil {
			return err
		}
		s.writeTractJSON(w, 200, map[string]any{"notices": rows})
		return nil
	}
	if err := s.rateLimit(ctx, "notice-save:"+u.ID, 60); err != nil {
		return err
	}
	n, err := parseNotice(body)
	if err != nil {
		return err
	}
	create := n.ID == ""
	if create {
		n.ID = newUUID()
	}
	ok, err := s.Store.SaveNotice(ctx, u.Workspace, n, create)
	if err != nil {
		return err
	}
	if !ok {
		return apierr.Fail("Объявление не найдено", 404)
	}
	s.writeTractJSON(w, 200, n)
	return nil
}
