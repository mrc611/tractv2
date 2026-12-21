package secretrelay

import (
	"testing"
	"time"
)

func device(id string) *string { return &id }

func TestPutTakeIsOneShotAndStripsTo(t *testing.T) {
	r := New()
	now := time.Date(2026, 12, 15, 10, 30, 42, 0, time.UTC)
	r.Put(Envelope{ID: "e1", From: "alice", To: "carol", Kind: "invite", ChatID: "chat"}, now)
	r.Put(Envelope{ID: "e2", From: "alice", To: "carol", Kind: "message", ChatID: "chat"}, now)

	items := r.Take("carol", nil, now)
	if len(items) != 2 || items[0].ID != "e1" || items[1].ID != "e2" {
		t.Fatalf("unexpected items: %+v", items)
	}
	if items[0].CreatedAt != "2026-12-15T10:30:00.000Z" {
		t.Errorf("createdAt = %q, want rounded minute", items[0].CreatedAt)
	}
	if again := r.Take("carol", nil, now); len(again) != 0 {
		t.Errorf("second take returned %d items, want 0", len(again))
	}
	if r.Total() != 0 {
		t.Errorf("Total = %d, want 0", r.Total())
	}
}

func TestQueuesArePerDevice(t *testing.T) {
	r := New()
	now := time.Now()
	r.Put(Envelope{ID: "legacy", To: "carol", Kind: "message"}, now)
	r.Put(Envelope{ID: "phone", To: "carol", ToDeviceID: device("phone"), Kind: "message"}, now)

	got := r.Take("carol", []*string{device("phone")}, now)
	if len(got) != 1 || got[0].ID != "phone" {
		t.Fatalf("device queue take = %+v", got)
	}
	rest := r.Take("carol", nil, now)
	if len(rest) != 1 || rest[0].ID != "legacy" {
		t.Fatalf("legacy queue take = %+v", rest)
	}
}

func TestExpiredEnvelopesArePruned(t *testing.T) {
	r := New()
	now := time.Now()
	r.Put(Envelope{ID: "old", To: "carol", Kind: "message"}, now)
	later := now.Add(6 * time.Minute)
	if items := r.Take("carol", nil, later); len(items) != 0 {
		t.Errorf("expired envelope returned: %+v", items)
	}
}

func TestChatDeleteOutlivesMessageTTL(t *testing.T) {
	r := New()
	now := time.Now()
	r.Put(Envelope{ID: "kill", To: "carol", Kind: "chat-delete"}, now)
	if items := r.Take("carol", nil, now.Add(6*time.Minute)); len(items) != 1 {
		t.Errorf("chat-delete should survive the message TTL, got %+v", items)
	}
}
