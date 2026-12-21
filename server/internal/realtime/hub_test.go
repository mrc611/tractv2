package realtime

import "testing"

func TestPublishWakesOnlyRoom(t *testing.T) {
	hub := New()
	main1 := hub.Subscribe("tract-main")
	main2 := hub.Subscribe("tract-main")
	other := hub.Subscribe("other")

	hub.Publish("tract-main")

	for name, sub := range map[string]*Subscription{"main1": main1, "main2": main2} {
		select {
		case <-sub.Wake:
		default:
			t.Errorf("%s was not woken", name)
		}
	}
	select {
	case <-other.Wake:
		t.Error("a stream in another room was woken")
	default:
	}

	if got := hub.Subscribers("tract-main"); got != 2 {
		t.Errorf("Subscribers = %d, want 2", got)
	}
	main1.Close()
	main1.Close() // idempotent
	if got := hub.Subscribers("tract-main"); got != 1 {
		t.Errorf("after close Subscribers = %d, want 1", got)
	}
}

func TestPublishDoesNotBlockOnIdleStream(t *testing.T) {
	hub := New()
	sub := hub.Subscribe("room")
	// Fill the one-slot buffer; the next publish must return anyway.
	sub.Wake <- struct{}{}
	hub.Publish("room")
	hub.Publish("room")
}
