package richtext

import "testing"

// Vectors from src/lib/rich-text.ts behaviour: inline marks are unwrapped,
// block prefixes are dropped, code fences keep their body verbatim.
func TestStripRichText(t *testing.T) {
	cases := []struct{ in, want string }{
		{"**жирный** и *курсив*", "жирный и курсив"},
		{"~~зачёркнуто~~ <u>подчёркнуто</u> ||спойлер||", "зачёркнуто подчёркнуто спойлер"},
		{"`код`", "код"},
		{"```\nблок кода\n```", "блок кода"},
		{"# Заголовок\n> цитата\n- пункт\n1. шаг\n---", "Заголовок\nцитата\nпункт\nшаг"},
		{"[ссылка](https://example.com)", "ссылка"},
		{"простой текст", "простой текст"},
	}
	for _, c := range cases {
		if got := StripRichText(c.in); got != c.want {
			t.Errorf("StripRichText(%q) = %q, want %q", c.in, got, c.want)
		}
	}
}
