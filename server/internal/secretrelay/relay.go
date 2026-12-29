// Package secretrelay is the RAM-only transport for secret-chat envelopes,
// ported from src/lib/secret-relay.ts. Nothing here touches PostgreSQL:
// envelopes are one-shot, expire, and vanish on restart by design.
package secretrelay

import (
	"fmt"
	"sort"
	"sync"
	"time"
)

const (
	ttlMs         = 5 * 60 * 1000
	chatDeleteTTL = 7 * 24 * 60 * 60 * 1000
	maxPerQueue   = 200
	maxTotal      = 5000
)

// Envelope is one stored secret event.
type Envelope struct {
	ID           string  `json:"id"`
	From         string  `json:"from"`
	FromDeviceID *string `json:"fromDeviceId"`
	To           string  `json:"to"`
	ToDeviceID   *string `json:"toDeviceId"`
	Kind         string  `json:"kind"`
	ChatID       string  `json:"chatId"`
	MessageID    *string `json:"messageId"`
	Text         string  `json:"text"`
	// CreatedAt is an ISO string rounded to the minute.
	CreatedAt string `json:"createdAt"`
}

type stored struct {
	Envelope
	expiresAt time.Time
	seq       uint64
}

// Relay owns the queues. One process, like the single Node server.
type Relay struct {
	mu     sync.Mutex
	queues map[string][]stored
	total  int
	seq    uint64
}

func New() *Relay {
	return &Relay{queues: map[string][]stored{}}
}

func queueKey(userID string, deviceID *string) string {
	device := ""
	if deviceID != nil {
		device = *deviceID
	}
	return userID + "\x00" + device
}

// Put stores a copy in the recipient's (user, device) queue. The stored
// timestamp is rounded to the minute to reduce metadata precision.
func (r *Relay) Put(env Envelope, now time.Time) {
	r.mu.Lock()
	defer r.mu.Unlock()
	r.pruneLocked(now)
	env.CreatedAt = ISO(time.Unix(now.Unix()/60*60, 0))
	expiry := ttlMs
	if env.Kind == "chat-delete" {
		expiry = chatDeleteTTL
	}
	key := queueKey(env.To, env.ToDeviceID)
	r.seq++
	r.queues[key] = append(r.queues[key], stored{
		Envelope:  env,
		expiresAt: now.Add(time.Duration(expiry) * time.Millisecond),
		seq:       r.seq,
	})
	r.total++
	items := r.queues[key]
	for len(items) > maxPerQueue {
		items[0] = stored{}
		items = items[1:]
		r.total--
	}
	r.queues[key] = items
	r.trimTotalLocked()
}

// Item is one envelope as secret-fetch returns it: TS strips "to" from
// every item because the recipient already knows it.
type Item struct {
	ID           string  `json:"id"`
	From         string  `json:"from"`
	FromDeviceID *string `json:"fromDeviceId"`
	ToDeviceID   *string `json:"toDeviceId"`
	Kind         string  `json:"kind"`
	ChatID       string  `json:"chatId"`
	MessageID    *string `json:"messageId"`
	Text         string  `json:"text"`
	CreatedAt    string  `json:"createdAt"`
}

// Take removes and returns the envelopes of the requested queues, ordered
// by global creation sequence like TS.
func (r *Relay) Take(userID string, deviceIDs []*string, now time.Time) []Item {
	return r.fetch(userID, deviceIDs, now, true)
}

// Peek leaves messages available after a network failure or a full device.
func (r *Relay) Peek(userID string, deviceIDs []*string, now time.Time) []Item {
	return r.fetch(userID, deviceIDs, now, false)
}
func (r *Relay) Ack(userID string, deviceIDs []*string, ids []string) {
	r.mu.Lock()
	defer r.mu.Unlock()
	remove := map[string]bool{}
	for _, id := range ids {
		remove[id] = true
	}
	for _, d := range deviceIDs {
		key := queueKey(userID, d)
		items := r.queues[key]
		keep := items[:0]
		for _, item := range items {
			if remove[item.ID] {
				r.total--
			} else {
				keep = append(keep, item)
			}
		}
		clear(items[len(keep):])
		if len(keep) == 0 {
			delete(r.queues, key)
		} else {
			r.queues[key] = keep
		}
	}
}
func (r *Relay) fetch(userID string, deviceIDs []*string, now time.Time, consume bool) []Item {
	r.mu.Lock()
	defer r.mu.Unlock()
	r.pruneLocked(now)
	if len(deviceIDs) == 0 {
		deviceIDs = []*string{nil}
	}
	taken := []stored{}
	for _, deviceID := range deviceIDs {
		key := queueKey(userID, deviceID)
		items := r.queues[key]
		if consume {
			delete(r.queues, key)
			r.total -= len(items)
		}
		taken = append(taken, items...)
	}
	sort.SliceStable(taken, func(i, j int) bool { return taken[i].seq < taken[j].seq })
	out := make([]Item, 0, len(taken))
	for _, item := range taken {
		out = append(out, Item{
			ID: item.ID, From: item.From, FromDeviceID: item.FromDeviceID,
			ToDeviceID: item.ToDeviceID, Kind: item.Kind, ChatID: item.ChatID,
			MessageID: item.MessageID, Text: item.Text, CreatedAt: item.CreatedAt,
		})
	}
	return out
}

// Total reports the number of stored envelopes (tests).
func (r *Relay) Total() int {
	r.mu.Lock()
	defer r.mu.Unlock()
	return r.total
}

// Prune releases expired envelopes even when no clients are polling.
func (r *Relay) Prune(now time.Time) {
	r.mu.Lock()
	defer r.mu.Unlock()
	r.pruneLocked(now)
}

func (r *Relay) pruneLocked(now time.Time) {
	removed := 0
	for key, items := range r.queues {
		alive := items[:0]
		for _, item := range items {
			if item.expiresAt.After(now) {
				alive = append(alive, item)
			}
		}
		clear(items[len(alive):])
		removed += len(items) - len(alive)
		if len(alive) > 0 {
			r.queues[key] = alive
		} else {
			delete(r.queues, key)
		}
	}
	r.total -= removed
	if r.total < 0 {
		r.total = 0
	}
}

func (r *Relay) trimTotalLocked() {
	for r.total > maxTotal {
		oldestKey := ""
		oldest := ^uint64(0)
		for key, items := range r.queues {
			if len(items) > 0 && items[0].seq < oldest {
				oldest = items[0].seq
				oldestKey = key
			}
		}
		if oldestKey == "" {
			return
		}
		r.queues[oldestKey][0] = stored{}
		items := r.queues[oldestKey][1:]
		r.total--
		if len(items) == 0 {
			delete(r.queues, oldestKey)
		} else {
			r.queues[oldestKey] = items
		}
	}
}

// ISO renders the rounded timestamp like JS Date.toISOString().
func ISO(t time.Time) string {
	return fmt.Sprintf("%s", t.UTC().Format("2006-01-02T15:04:05.000Z"))
}
