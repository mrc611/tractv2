package channels

import (
	"regexp"
	"strings"
	"testing"
)

func TestPostsShape(t *testing.T) {
	posts := Posts()
	if len(posts) != 6 {
		t.Fatalf("want 6 posts (5 changelog + welcome), got %d", len(posts))
	}
	if posts[0].Seed != "tract-changelog-2026-12-ios-native-1" {
		t.Fatalf("first post must be the oldest changelog entry, got %s", posts[0].Seed)
	}
	if posts[len(posts)-1].Seed != "tract-channel-welcome" {
		t.Fatalf("last post must be the welcome post, got %s", posts[len(posts)-1].Seed)
	}
	uuid := regexp.MustCompile(`^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-8[0-9a-f]{3}-[0-9a-f]{12}$`)
	seen := map[string]bool{}
	for _, p := range posts {
		if !uuid.MatchString(p.ID) {
			t.Errorf("%s: id %q is not UUID-shaped", p.Seed, p.ID)
		}
		if seen[p.ID] {
			t.Errorf("%s: duplicate id %q", p.Seed, p.ID)
		}
		seen[p.ID] = true
		if !strings.Contains(p.Text, "\n\n") && p.Seed != "tract-channel-welcome" {
			t.Errorf("%s: changelog text must separate title and items", p.Seed)
		}
	}
	if !strings.HasPrefix(posts[len(posts)-1].Text, "Добро пожаловать в официальный канал Tract.") {
		t.Errorf("unexpected welcome text: %q", posts[len(posts)-1].Text)
	}
}
