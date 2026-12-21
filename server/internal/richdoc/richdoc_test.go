package richdoc

import "testing"

func doc(nodes ...any) map[string]any {
	return map[string]any{"type": "doc", "content": nodes}
}

func text(value string) map[string]any {
	return map[string]any{"type": "text", "text": value}
}

func paragraph(children ...any) map[string]any {
	return map[string]any{"type": "paragraph", "content": children}
}

func TestParseAndText(t *testing.T) {
	input := doc(
		map[string]any{"type": "heading", "attrs": map[string]any{"level": float64(1)}, "content": []any{text("Заголовок")}},
		paragraph(text("Привет, "), map[string]any{
			"type": "text", "text": "мир",
			"marks": []any{map[string]any{"type": "bold"}},
		}),
		map[string]any{"type": "bulletList", "content": []any{
			map[string]any{"type": "listItem", "content": []any{paragraph(text("один"))}},
			map[string]any{"type": "listItem", "content": []any{paragraph(text("два"))}},
		}},
	)
	parsed := Parse(input)
	if parsed == nil {
		t.Fatal("Parse returned nil for a valid document")
	}
	if got, want := parsed.Text(), "Заголовок\n\nПривет, мир\n\n- один\n- два"; got != want {
		t.Errorf("Text() = %q, want %q", got, want)
	}
}

func TestParseDropsUnknownAndUnsafe(t *testing.T) {
	input := doc(
		map[string]any{"type": "script", "content": []any{text("alert(1)")}},
		map[string]any{"type": "image", "attrs": map[string]any{"src": "javascript:alert(1)"}},
		map[string]any{"type": "image", "attrs": map[string]any{"src": "https://example.com/a.png", "alt": "фото"}},
	)
	parsed := Parse(input)
	if parsed == nil {
		t.Fatal("Parse returned nil for a document with one valid image")
	}
	if len(parsed.Content) != 1 || parsed.Content[0].Type != "image" {
		t.Fatalf("unexpected content: %+v", parsed.Content)
	}
	if got, want := parsed.Text(), "фото"; got != want {
		t.Errorf("Text() = %q, want %q", got, want)
	}
}

func TestParseEmpty(t *testing.T) {
	if Parse(doc(map[string]any{"type": "unknown"})) != nil {
		t.Error("a document with no surviving content must be nil")
	}
	if Parse(nil) != nil {
		t.Error("nil input must be nil")
	}
}
