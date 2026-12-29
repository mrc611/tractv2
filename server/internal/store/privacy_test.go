package store

import (
	"context"
	"encoding/json"
	"testing"
	"time"
)

func TestEphemeralCallAndLimits(t *testing.T) {
	s := &Store{}
	ctx := context.Background()
	now := time.Now()
	if err := s.InsertCall(ctx, "id", "a", "b", true, json.RawMessage(`{"sdp":"offer"}`)); err != nil {
		t.Fatal(err)
	}
	if _, ok, _ := s.CallByIDForParticipant(ctx, "id", "c"); ok {
		t.Fatal("third party saw call")
	}
	if err := s.AnswerCall(ctx, "id", json.RawMessage(`{"sdp":"answer"}`)); err != nil {
		t.Fatal(err)
	}
	if err := s.AppendCallCandidate(ctx, "id", "b", json.RawMessage(`{"candidate":"fixture"}`)); err != nil {
		t.Fatal(err)
	}
	if c, ok, _ := s.CallByIDForParticipant(ctx, "id", "a"); !ok || !c.Video || len(c.Candidates) == 0 || len(c.Answer) == 0 || c.Status != "connected" {
		t.Fatal("signal missing")
	}
	if err := s.EndCall(ctx, "id", "ended", 12); err != nil {
		t.Fatal(err)
	}
	if c, _, _ := s.CallByIDForParticipant(ctx, "id", "a"); len(c.Candidates)+len(c.Offer)+len(c.Answer) != 0 {
		t.Fatal("signaling retained")
	}
	s.SweepCalls(ctx, now.Add(3*time.Minute))
	if len(s.calls) > 0 {
		t.Fatal("call retained")
	}
	for i, want := range []bool{false, true, false} {
		at := now
		if i == 2 {
			at = now.Add(16 * time.Minute)
		}
		if got, _ := s.Limit(ctx, "login:fixture", 1, at); got != want {
			t.Fatal("incorrect throttle")
		}
	}
}
