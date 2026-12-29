package httpapi

import (
	"testing"
	"time"
)

func TestPrivateDelivery(t *testing.T) {
	var b mailbox
	now := time.Now()
	alice := address{"alice", "a"}
	bob := address{"bob", "b"}
	other := address{"bob", "other"}
	p := packet{ID: "1", From: alice.user, Device: alice.device, target: bob, Cipher: "sealed"}
	if !b.send(p, now) || !b.send(p, now) {
		t.Fatal("send")
	}
	b.ack(other, "1", "alice", "a", now)
	if len(b.fetch(other, now)) != 0 || len(b.fetch(bob, now)) != 1 || len(b.fetch(bob, now)) != 1 {
		t.Fatal("lost, duplicated, or wrong device")
	}
	b.ack(bob, "1", "alice", "a", now)
	receipt := b.fetch(alice, now)
	if len(receipt) != 1 || receipt[0].Cipher != "" || len(b.fetch(bob, now)) != 0 || b.size != 0 {
		t.Fatal("bad receipt")
	}
	b.ack(alice, "1", "bob", "b", now)
	if len(b.items) != 0 {
		t.Fatal("receipt retained")
	}
	b.send(p, now)
	if len(b.fetch(bob, now.Add(7*24*time.Hour))) != 0 || b.size != 0 {
		t.Fatal("expired payload retained")
	}
}
