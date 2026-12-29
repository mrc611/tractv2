package httpapi

import (
	"context"
	"net/http"
	"strings"
	"sync"
	"time"
	"tract/server/internal/apierr"
	"tract/server/internal/store"
)

// Only sealed envelopes and short-lived delivery receipts live here. The
// durable outbox belongs to the sending device, including across API restarts.
type address struct{ user, device string }
type packet struct {
	ID     string `json:"id"`
	Chat   string `json:"chat"`
	From   string `json:"from"`
	Device string `json:"device"`
	Cipher string `json:"cipher"`
	target address
	until  time.Time
}
type mailbox struct {
	mu    sync.Mutex
	items []packet
	size  int
}

func (b *mailbox) prune(now time.Time) {
	live := b.items[:0]
	for _, p := range b.items {
		if now.Before(p.until) {
			live = append(live, p)
		} else {
			b.size -= len(p.Cipher)
		}
	}
	clear(b.items[len(live):])
	b.items = live
}
func (s *Server) PruneMailbox(now time.Time) {
	s.mail.mu.Lock()
	defer s.mail.mu.Unlock()
	s.mail.prune(now)
}
func (b *mailbox) send(p packet, now time.Time) bool {
	b.mu.Lock()
	defer b.mu.Unlock()
	b.prune(now)
	used := 0
	for _, q := range b.items {
		// A receipt already awaiting the sender subsumes retries to all devices of this recipient.
		if q.Cipher == "" && q.ID == p.ID && q.From == p.target.user && q.target == (address{p.From, p.Device}) {
			return true
		}
		if q.From == p.From {
			used += len(q.Cipher)
		}
		if q.ID == p.ID && q.From == p.From && q.Device == p.Device && q.target == p.target {
			return true
		}
	}
	if len(b.items) >= 4096 || b.size+len(p.Cipher) > 64<<20 || used+len(p.Cipher) > 16<<20 {
		return false
	}
	p.until = now.Add(7 * 24 * time.Hour)
	b.size += len(p.Cipher)
	b.items = append(b.items, p)
	return true
}
func (b *mailbox) fetch(a address, now time.Time) []packet {
	b.mu.Lock()
	defer b.mu.Unlock()
	b.prune(now)
	out := []packet{}
	size := 0
	for _, p := range b.items {
		if p.target != a {
			continue
		}
		size += len(p.Cipher)
		if size > 8<<20 || len(out) >= 50 {
			break
		}
		out = append(out, p)
	}
	return out
}
func (b *mailbox) ack(a address, id, from, device string, now time.Time) {
	b.mu.Lock()
	defer b.mu.Unlock()
	for i, p := range b.items {
		if p.target != a || p.ID != id || p.From != from || p.Device != device {
			continue
		}
		b.size -= len(p.Cipher)
		if p.Cipher == "" {
			b.items[i] = packet{}
		} else {
			for j, other := range b.items {
				if i != j && other.ID == id && other.From == from && other.Device == device && other.target.user == a.user {
					b.size -= len(other.Cipher)
					b.items[j] = packet{}
				}
			}
			b.items[i] = packet{ID: id, Chat: p.Chat, From: a.user, Device: a.device, target: address{from, device}, until: now.Add(7 * 24 * time.Hour)}
		}
		break
	}
	b.prune(now)
}
func (s *Server) privateTransport(ctx context.Context, w http.ResponseWriter, body map[string]any, action string, u store.User) error {
	if err := s.rateLimit(ctx, action+":"+u.ID, 1200); err != nil {
		return err
	}
	str := func(k string) string { v, _ := body[k].(string); return v }
	validDevice := func(id, d string) bool {
		if !deviceIDPattern.MatchString(d) {
			return false
		}
		_, ok, err := s.Store.UserDeviceByID(ctx, id, d)
		return err == nil && ok
	}
	a := address{u.ID, str("device")}
	if !validDevice(a.user, a.device) {
		return apierr.Fail("Устройство не зарегистрировано", 403)
	}
	now := time.Now()
	if action == "private-fetch" {
		s.writeTractJSON(w, 200, map[string]any{"items": s.mail.fetch(a, now)})
		return nil
	}
	id := str("id")
	if !secretChatIDRe.MatchString(id) {
		return apierr.Fail("Некорректный идентификатор", 400)
	}
	if action == "private-ack" {
		s.mail.ack(a, id, str("from"), str("sourceDevice"), now)
		s.writeTractOK(w)
		return nil
	}
	chat, _, err := s.accessChat(ctx, u.ID, body)
	if err != nil {
		return err
	}
	target := address{str("to"), str("target")}
	if (chat.Kind != "direct" && chat.Kind != "group") || target.user == u.ID || !validDevice(target.user, target.device) {
		return apierr.Fail("Получатель недоступен", 403)
	}
	if _, _, ok, err := s.Store.ChatAccess(ctx, target.user, chat.ID); err != nil || !ok {
		return apierr.Fail("Чат недоступен", 403)
	}
	cipher := str("cipher")
	if len(cipher) > 6000000 || !strings.HasPrefix(cipher, "611.2.") || !envelopeRe.MatchString(cipher) {
		return apierr.Fail("Требуется зашифрованное сообщение", 400)
	}
	if !s.mail.send(packet{ID: id, Chat: chat.ID, From: u.ID, Device: a.device, Cipher: cipher, target: target}, now) {
		return apierr.Fail("Очередь занята", 429)
	}
	s.writeTractOK(w)
	return nil
}
