package httpapi

import (
	"net/http/httptest"
	"testing"
)

func TestParseRange(t *testing.T) {
	cases := []struct {
		header string
		size   int
		start  int
		end    int
		ok     bool
	}{
		{"bytes=0-3", 19, 0, 3, true},
		{"bytes=5-", 19, 5, 18, true},
		{"bytes=-4", 19, 15, 18, true},
		{"bytes=900-999", 19, -1, 0, false},
		{"bytes=", 19, 0, 0, false},
		{"items=0-3", 19, 0, 0, false},
	}
	for _, c := range cases {
		start, end, ok := parseRange(c.header, c.size)
		if ok != c.ok || (ok && (start != c.start || end != c.end)) {
			t.Errorf("%q: got (%d,%d,%v), want (%d,%d,%v)",
				c.header, start, end, ok, c.start, c.end, c.ok)
		}
	}
}

func TestBotAllowed(t *testing.T) {
	const secret = "phase7-bot-secret-0123456789"
	cases := []struct {
		secret string
		header string
		want   bool
	}{
		{secret, secret, true},
		{secret, "wrong", false},
		{secret, "", false},
		{"short", "short", false},
		{"", secret, false},
	}
	for _, c := range cases {
		r := httptest.NewRequest("POST", "/api/bot/stats", nil)
		if c.header != "" {
			r.Header.Set("x-bot-secret", c.header)
		}
		if got := botAllowed(r, c.secret); got != c.want {
			t.Errorf("botAllowed(secret=%q, header=%q) = %v, want %v",
				c.secret, c.header, got, c.want)
		}
	}
}
