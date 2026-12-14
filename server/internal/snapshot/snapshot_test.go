package snapshot

import (
	"testing"
	"time"

	"tract/server/internal/store"
)

func TestISOFormat(t *testing.T) {
	got := ISO(time.Date(2026, 12, 14, 10, 20, 30, 123456789, time.UTC))
	want := "2026-12-14T10:20:30.123Z"
	if got != want {
		t.Fatalf("ISO = %s, want %s", got, want)
	}
	if got := ISO(time.Unix(0, 0).UTC()); got != "1970-01-01T00:00:00.000Z" {
		t.Fatalf("epoch ISO = %s", got)
	}
}

func TestChannelReactionRedaction(t *testing.T) {
	m := store.Message{
		ID: "msg1",
		Reactions: map[string][]string{
			"🔥": {"me", "other"},
		},
	}
	out := redactChannelReactions(m, "me", false)
	if out["🔥"][0] != "me" {
		t.Fatalf("own reaction must stay visible, got %v", out["🔥"])
	}
	hidden := out["🔥"][1]
	if len(hidden) != len("hidden:")+16 || hidden[:7] != "hidden:" {
		t.Fatalf("expected hidden:<16hex>, got %q", hidden)
	}
	ownerView := redactChannelReactions(m, "me", true)
	if ownerView["🔥"][1] != "other" {
		t.Fatalf("owner must see real ids, got %v", ownerView["🔥"])
	}
}

func TestUnauthorizedWithoutToken(t *testing.T) {
	svc := &Service{}
	if _, err := svc.SnapshotByToken(t.Context(), ""); err != ErrUnauthorized {
		t.Fatalf("err = %v, want ErrUnauthorized", err)
	}
}
