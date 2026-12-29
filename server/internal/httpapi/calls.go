package httpapi

import (
	"context"
	"crypto/hmac"
	"crypto/sha1"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"net/http"
	"strings"
	"time"

	"tract/server/internal/apierr"
	"tract/server/internal/snapshot"
	"tract/server/internal/store"
)

// sdpOut is the stored offer/answer shape ({type, sdp}).
type sdpOut struct {
	Type string `json:"type"`
	SDP  string `json:"sdp"`
}

type candidateOut struct {
	From string          `json:"from"`
	Data json.RawMessage `json:"data"`
}

// callOut mirrors a full tract_calls row as call-status returns it.
type callOut struct {
	ID         string         `json:"id"`
	Caller     string         `json:"caller"`
	Callee     string         `json:"callee"`
	Video      bool           `json:"video"`
	Status     string         `json:"status"`
	Offer      *sdpOut        `json:"offer"`
	Answer     *sdpOut        `json:"answer"`
	Candidates []candidateOut `json:"candidates"`
	CreatedAt  string         `json:"createdAt"`
	Duration   int            `json:"duration"`
}

func toCallOut(c store.CallRow) callOut {
	out := callOut{
		ID: c.ID, Caller: c.Caller, Callee: c.Callee, Video: c.Video,
		Status: c.Status, CreatedAt: snapshot.ISO(c.CreatedAt),
		Duration: c.Duration, Candidates: []candidateOut{},
	}
	if len(c.Offer) > 0 {
		var offer sdpOut
		if json.Unmarshal(c.Offer, &offer) == nil {
			out.Offer = &offer
		}
	}
	if len(c.Answer) > 0 {
		var answer sdpOut
		if json.Unmarshal(c.Answer, &answer) == nil {
			out.Answer = &answer
		}
	}
	if len(c.Candidates) > 0 {
		_ = json.Unmarshal(c.Candidates, &out.Candidates)
		if out.Candidates == nil {
			out.Candidates = []candidateOut{}
		}
	}
	return out
}

// sessionDescription mirrors sessionDescription(): SDP is a line protocol,
// so CRLF is normalized and the final CRLF is required.
func sessionDescription(input any) (string, error) {
	description, err := apierr.Value(input, 150000, 1)
	if err != nil {
		return "", err
	}
	description = strings.ReplaceAll(description, "\r\n", "\n")
	description = strings.ReplaceAll(description, "\r", "\n")
	if !strings.HasPrefix(description, "v=0\n") {
		return "", apierr.Fail("Некорректные параметры звонка", 400)
	}
	return strings.ReplaceAll(description, "\n", "\r\n") + "\r\n", nil
}

func (s *Server) actionCallStart(ctx context.Context, w http.ResponseWriter, body map[string]any, u store.User) error {
	chat, _, err := s.accessChat(ctx, u.ID, body)
	if err != nil {
		return err
	}
	callee, err := apierr.FieldValue(body, "callee", 160, 1)
	if err != nil {
		return err
	}
	peer, err := s.Store.HasMember(ctx, chat.ID, callee)
	if err != nil {
		return err
	}
	if !peer || callee == u.ID {
		return apierr.Fail("Выберите собеседника из чата", 400)
	}
	if err := s.rateLimit(ctx, "calls:"+u.ID, 40); err != nil {
		return err
	}
	sdp, err := sessionDescription(body["sdp"])
	if err != nil {
		return err
	}
	offer, err := json.Marshal(sdpOut{Type: "offer", SDP: sdp})
	if err != nil {
		return err
	}
	id := newUUID()
	video, _ := body["video"].(bool)
	if err := s.Store.InsertCall(ctx, id, u.ID, callee, video, offer); err != nil {
		return err
	}
	s.scheduleCallPush(ctx, callee, u.Name, video, id)
	s.writeTractJSON(w, http.StatusOK, map[string]string{"id": id})
	return nil
}

type turnServerOut struct {
	URLs       []string `json:"urls"`
	Username   string   `json:"username"`
	Credential string   `json:"credential"`
}

type stunServerOut struct {
	URLs string `json:"urls"`
}

func (s *Server) actionIceConfig(ctx context.Context, w http.ResponseWriter, u store.User) error {
	servers := []any{stunServerOut{URLs: "stun:stun.l.google.com:19302"}}
	if len(s.Cfg.TurnURLs) > 0 {
		username := s.Cfg.TurnUsername
		credential := s.Cfg.TurnCredential
		if s.Cfg.TurnAuthSecret != "" {
			expiry := time.Now().Unix() + 3600
			username = fmt.Sprintf("%d:%s", expiry, newUUID())
			mac := hmac.New(sha1.New, []byte(s.Cfg.TurnAuthSecret))
			mac.Write([]byte(username))
			credential = base64.StdEncoding.EncodeToString(mac.Sum(nil))
		}
		if credential != "" {
			servers = append(servers, turnServerOut{
				URLs: s.Cfg.TurnURLs, Username: username, Credential: credential,
			})
		}
	}
	s.writeTractJSON(w, http.StatusOK, map[string]any{"iceServers": servers})
	return nil
}

func (s *Server) actionCallSignal(ctx context.Context, w http.ResponseWriter, body map[string]any, u store.User, action string) error {
	id, err := apierr.FieldValue(body, "id", 160, 1)
	if err != nil {
		return err
	}
	call, found, err := s.Store.CallByIDForParticipant(ctx, id, u.ID)
	if err != nil {
		return err
	}
	if !found {
		return apierr.Fail("Звонок не найден", 404)
	}
	switch action {
	case "call-status":
		s.writeTractJSON(w, http.StatusOK, toCallOut(call))
		return nil
	case "call-answer":
		if call.Callee != u.ID || call.Status != "ringing" ||
			time.Since(call.CreatedAt) > 65*time.Second {
			return apierr.Fail("Звонок уже завершён", 409)
		}
		sdp, err := sessionDescription(body["sdp"])
		if err != nil {
			return err
		}
		answer, err := json.Marshal(sdpOut{Type: "answer", SDP: sdp})
		if err != nil {
			return err
		}
		if err := s.Store.AnswerCall(ctx, id, answer); err != nil {
			return err
		}
		s.writeTractOK(w)
		return nil
	case "call-end":
		if call.Status == "ended" || call.Status == "declined" ||
			call.Status == "missed" || call.Status == "cancelled" {
			s.writeTractOK(w)
			return nil
		}
		status := ""
		duration := 0
		if call.Status == "connected" {
			status = "ended"
			d := toNumber(body["duration"])
			if d < 0 {
				d = 0
			}
			if d > 86400 {
				d = 86400
			}
			duration = int(d)
		} else if u.ID == call.Caller {
			status = "cancelled"
		} else if decline, _ := body["decline"].(bool); decline {
			status = "declined"
		} else {
			status = "missed"
		}
		if err := s.Store.EndCall(ctx, id, status, duration); err != nil {
			return err
		}
		s.writeTractOK(w)
		return nil
	case "call-ice":
		if call.Status != "ringing" && call.Status != "connected" {
			return apierr.Fail("Звонок уже завершён", 409)
		}
		candidate, ok := body["candidate"]
		if !ok || candidate == nil {
			return apierr.Fail("Неверный ICE-кандидат", 400)
		}
		encoded, err := json.Marshal(candidate)
		if err != nil || len(encoded) > 3000 {
			return apierr.Fail("Неверный ICE-кандидат", 400)
		}
		var existing []json.RawMessage
		if len(call.Candidates) > 0 {
			_ = json.Unmarshal(call.Candidates, &existing)
		}
		if len(existing) > 300 {
			return apierr.Fail("Неверный ICE-кандидат", 400)
		}
		if err := s.Store.AppendCallCandidate(ctx, id, u.ID, encoded); err != nil {
			return err
		}
		s.writeTractOK(w)
		return nil
	}
	return apierr.Api("Действие не найдено", 404)
}

func (s *Server) actionCallDelete(ctx context.Context, w http.ResponseWriter, body map[string]any, u store.User) error {
	if err := s.rateLimit(ctx, "call-delete:"+u.ID, 60); err != nil {
		return err
	}
	clearAll, _ := body["all"].(bool)
	ids := []string{}
	if raw, ok := body["ids"].([]any); ok {
		for _, id := range uniqueStrings(stringList(raw)) {
			if len(id) > 0 && len(id) <= 160 {
				ids = append(ids, id)
			}
		}
		if len(ids) > 200 {
			ids = ids[:200]
		}
	}
	if !clearAll && len(ids) == 0 {
		return apierr.Fail("Нечего удалять", 400)
	}
	if err := s.Store.DeleteFinishedCalls(ctx, u.ID, ids, clearAll, time.Now()); err != nil {
		return err
	}
	s.writeTractOK(w)
	return nil
}

// scheduleCallPush mirrors after(() => notifyCall(...)) in call-start.
func (s *Server) scheduleCallPush(ctx context.Context, callee, callerName string, video bool, callID string) {
	if s.Push == nil {
		return
	}
	origin := originFrom(ctx)
	go func() {
		bg, cancel := context.WithTimeout(context.Background(), 30*time.Second)
		defer cancel()
		pair, err := s.vapidPair(bg)
		if err != nil {
			s.log().Error("call push: vapid pair failed", "error", err)
			return
		}
		s.Push.NotifyCall(bg, pair, callee, callerName, video, origin, callID)
	}()
}
