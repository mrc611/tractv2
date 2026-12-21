// Package realtime is the in-process fan-out behind GET /api/events.
// It mirrors src/lib/events.ts: one room per workspace, listeners are
// woken after every mutating write.
package realtime

import "sync"

// Hub owns the workspace rooms. One process, like the single Node server.
type Hub struct {
	mu    sync.Mutex
	rooms map[string]map[*Subscription]struct{}
}

// Subscription is one live SSE stream.
type Subscription struct {
	Hub     *Hub
	Room    string
	Wake    chan struct{}
	closed  bool
	closeMu sync.Mutex
}

func New() *Hub {
	return &Hub{rooms: map[string]map[*Subscription]struct{}{}}
}

// Subscribe joins a workspace room. The caller must Close it.
func (h *Hub) Subscribe(room string) *Subscription {
	sub := &Subscription{Hub: h, Room: room, Wake: make(chan struct{}, 1)}
	h.mu.Lock()
	defer h.mu.Unlock()
	if h.rooms[room] == nil {
		h.rooms[room] = map[*Subscription]struct{}{}
	}
	h.rooms[room][sub] = struct{}{}
	return sub
}

// Close leaves the room. It is safe to call more than once.
func (s *Subscription) Close() {
	if s == nil || s.Hub == nil {
		return
	}
	s.closeMu.Lock()
	if s.closed {
		s.closeMu.Unlock()
		return
	}
	s.closed = true
	s.closeMu.Unlock()
	h := s.Hub
	h.mu.Lock()
	defer h.mu.Unlock()
	if room := h.rooms[s.Room]; room != nil {
		delete(room, s)
		if len(room) == 0 {
			delete(h.rooms, s.Room)
		}
	}
}

// Publish wakes every stream in the room. A slow or broken stream must not
// block the write that triggered it, so a full buffer is simply skipped —
// the client re-reads the snapshot anyway.
func (h *Hub) Publish(room string) {
	if h == nil {
		return
	}
	h.mu.Lock()
	subs := make([]*Subscription, 0, len(h.rooms[room]))
	for sub := range h.rooms[room] {
		subs = append(subs, sub)
	}
	h.mu.Unlock()
	for _, sub := range subs {
		select {
		case sub.Wake <- struct{}{}:
		default:
		}
	}
}

// Subscribers reports the number of live streams in a room (tests).
func (h *Hub) Subscribers(room string) int {
	h.mu.Lock()
	defer h.mu.Unlock()
	return len(h.rooms[room])
}
