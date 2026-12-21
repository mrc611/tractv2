// Package richdoc ports src/lib/rich-blocks.ts: the channel «Статья»
// block document, rebuilt from an allowlist on the server before storage.
package richdoc

import (
	"encoding/json"
	"fmt"
	"net/url"
	"regexp"
	"strings"
)

// MAXJSONChars mirrors MAX_RICH_JSON_CHARS.
const MAXJSONChars = 8_000_000

// MAXTextChars mirrors MAX_RICH_TEXT_CHARS.
const MAXTextChars = 32_768

var (
	blockNodes = map[string]bool{
		"paragraph": true, "heading": true, "blockquote": true,
		"bulletList": true, "orderedList": true, "listItem": true,
		"taskList": true, "taskItem": true, "codeBlock": true,
		"horizontalRule": true, "table": true, "tableRow": true,
		"tableHeader": true, "tableCell": true, "image": true,
	}
	inlineNodes = map[string]bool{"text": true, "hardBreak": true, "image": true}
	marks       = map[string]bool{
		"bold": true, "italic": true, "underline": true, "strike": true,
		"code": true, "link": true, "spoiler": true,
	}
	dataImageRe = regexp.MustCompile(`(?i)^data:image/(png|jpeg|gif|webp);base64,[a-z0-9+/=]+$`)
	langRe      = regexp.MustCompile(`(?i)^[a-z0-9#+.\- ]{0,40}$`)
)

// Mark is one sanitized inline mark.
type Mark struct {
	Type  string     `json:"type"`
	Attrs *MarkAttrs `json:"attrs,omitempty"`
}

// MarkAttrs carries the only mark attribute that survives: a safe link.
type MarkAttrs struct {
	Href string `json:"href"`
}

// Attrs is the sanitized attribute set. Field order matches the TS
// construction order per node type.
type Attrs struct {
	Level    *int    `json:"level,omitempty"`
	Start    *int    `json:"start,omitempty"`
	Language *string `json:"language,omitempty"`
	Checked  *bool   `json:"checked,omitempty"`
	Colspan  *int    `json:"colspan,omitempty"`
	Rowspan  *int    `json:"rowspan,omitempty"`
	Src      *string `json:"src,omitempty"`
	Alt      *string `json:"alt,omitempty"`
	Title    *string `json:"title,omitempty"`
}

// Node is one sanitized document node.
type Node struct {
	Type    string  `json:"type"`
	Text    *string `json:"text,omitempty"`
	Marks   []Mark  `json:"marks,omitempty"`
	Attrs   *Attrs  `json:"attrs,omitempty"`
	Content []Node  `json:"content,omitempty"`
}

// Doc is the top-level document.
type Doc struct {
	Type    string `json:"type"`
	Content []Node `json:"content"`
}

type budget struct {
	nodes int
	chars int
}

// Parse rebuilds an untrusted document from the allowlist; nil when the
// value is not a doc or has no surviving content.
func Parse(input any) *Doc {
	if input == nil {
		return nil
	}
	obj, ok := input.(map[string]any)
	if !ok {
		return nil
	}
	if obj["type"] != "doc" {
		return nil
	}
	children, ok := obj["content"].([]any)
	if !ok {
		return nil
	}
	b := &budget{nodes: 4000}
	content := make([]Node, 0, len(children))
	for _, child := range children {
		if clean, ok := sanitizeNode(child, b, 0); ok {
			content = append(content, clean)
		}
	}
	if len(content) == 0 {
		return nil
	}
	return &Doc{Type: "doc", Content: content}
}

func sanitizeNode(raw any, b *budget, depth int) (Node, bool) {
	if depth > 12 {
		return Node{}, false
	}
	b.nodes--
	if b.nodes < 0 {
		return Node{}, false
	}
	obj, ok := raw.(map[string]any)
	if !ok {
		return Node{}, false
	}
	typ, ok := obj["type"].(string)
	if !ok {
		return Node{}, false
	}
	if typ == "text" {
		text, ok := obj["text"].(string)
		if !ok || text == "" {
			return Node{}, false
		}
		text = truncate(text, 4096)
		b.chars += len(text)
		if b.chars > MAXTextChars {
			return Node{}, false
		}
		out := Node{Type: "text", Text: &text}
		out.Marks = sanitizeMarks(obj["marks"])
		return out, true
	}
	if !blockNodes[typ] && !inlineNodes[typ] {
		return Node{}, false
	}
	out := Node{Type: typ}
	attrs := sanitizeAttrs(typ, obj["attrs"])
	if attrs != nil {
		out.Attrs = attrs
	}
	if typ == "image" {
		if attrs == nil || attrs.Src == nil {
			return Node{}, false
		}
		return out, true
	}
	if typ == "horizontalRule" || typ == "hardBreak" {
		return out, true
	}
	if children, ok := obj["content"].([]any); ok {
		content := make([]Node, 0, len(children))
		for _, child := range children {
			if clean, ok := sanitizeNode(child, b, depth+1); ok {
				content = append(content, clean)
			}
		}
		if len(content) > 0 {
			out.Content = content
		}
	}
	return out, true
}

func sanitizeAttrs(typ string, raw any) *Attrs {
	obj, _ := raw.(map[string]any)
	out := &Attrs{}
	switch typ {
	case "heading":
		out.Level = intAttr(obj["level"], 1, 3)
	case "orderedList":
		out.Start = intAttr(obj["start"], 1, 9999)
	case "codeBlock":
		if lang, ok := obj["language"].(string); ok && langRe.MatchString(lang) {
			out.Language = &lang
		}
	case "taskItem":
		checked := obj["checked"] == true
		out.Checked = &checked
	case "tableCell", "tableHeader":
		out.Colspan = intAttr(obj["colspan"], 1, 10)
		out.Rowspan = intAttr(obj["rowspan"], 1, 10)
	case "image":
		if src := safeImageSrc(obj["src"]); src != nil {
			out.Src = src
		}
		if alt, ok := obj["alt"].(string); ok {
			out.Alt = strPtr(truncate(alt, 300))
		}
		if title, ok := obj["title"].(string); ok {
			out.Title = strPtr(truncate(title, 300))
		}
	}
	if *out == (Attrs{}) {
		return nil
	}
	return out
}

func sanitizeMarks(raw any) []Mark {
	list, ok := raw.([]any)
	if !ok {
		return nil
	}
	out := []Mark{}
	for _, item := range list {
		obj, ok := item.(map[string]any)
		if !ok {
			continue
		}
		typ, ok := obj["type"].(string)
		if !ok || !marks[typ] {
			continue
		}
		if typ == "link" {
			attrs, _ := obj["attrs"].(map[string]any)
			href := safeURL(attrs["href"])
			if href == nil {
				continue
			}
			out = append(out, Mark{Type: "link", Attrs: &MarkAttrs{Href: *href}})
			continue
		}
		out = append(out, Mark{Type: typ})
	}
	if len(out) == 0 {
		return nil
	}
	return out
}

// Text is the plain form used by previews, search, pins and forwards.
func (d *Doc) Text() string {
	parts := make([]string, 0, len(d.Content))
	for _, node := range d.Content {
		parts = append(parts, blockText(node))
	}
	out := strings.Join(parts, "\n\n")
	out = regexp.MustCompile(`\n{3,}`).ReplaceAllString(out, "\n\n")
	out = strings.TrimSpace(out)
	return truncateRunes(out, MAXTextChars)
}

func blockText(node Node) string {
	switch node.Type {
	case "bulletList":
		lines := make([]string, 0, len(node.Content))
		for _, item := range node.Content {
			lines = append(lines, "- "+nodeText(item))
		}
		return strings.Join(lines, "\n")
	case "taskList":
		lines := make([]string, 0, len(node.Content))
		for _, item := range node.Content {
			checked := item.Attrs != nil && item.Attrs.Checked != nil && *item.Attrs.Checked
			mark := " "
			if checked {
				mark = "x"
			}
			lines = append(lines, "- ["+mark+"] "+nodeText(item))
		}
		return strings.Join(lines, "\n")
	case "orderedList":
		n := 1
		if node.Attrs != nil && node.Attrs.Start != nil {
			n = *node.Attrs.Start
		}
		lines := make([]string, 0, len(node.Content))
		for _, item := range node.Content {
			lines = append(lines, fmt.Sprintf("%d. %s", n, nodeText(item)))
			n++
		}
		return strings.Join(lines, "\n")
	case "table":
		lines := make([]string, 0, len(node.Content))
		for _, row := range node.Content {
			cells := make([]string, 0, len(row.Content))
			for _, cell := range row.Content {
				cells = append(cells, nodeText(cell))
			}
			lines = append(lines, strings.Join(cells, " | "))
		}
		return strings.Join(lines, "\n")
	case "horizontalRule":
		return "---"
	case "blockquote":
		lines := make([]string, 0, len(node.Content))
		for _, child := range node.Content {
			lines = append(lines, strings.Split(blockText(child), "\n")...)
		}
		for i, line := range lines {
			if line != "" {
				lines[i] = "> " + line
			} else {
				lines[i] = ">"
			}
		}
		return strings.Join(lines, "\n")
	default:
		return nodeText(node)
	}
}

func nodeText(node Node) string {
	switch node.Type {
	case "text":
		if node.Text != nil {
			return *node.Text
		}
		return ""
	case "hardBreak":
		return "\n"
	case "image":
		if node.Attrs != nil && node.Attrs.Alt != nil && *node.Attrs.Alt != "" {
			return *node.Attrs.Alt
		}
		return "Файл"
	default:
		parts := make([]string, 0, len(node.Content))
		for _, child := range node.Content {
			parts = append(parts, nodeText(child))
		}
		return strings.Join(parts, "")
	}
}

func safeURL(raw any) *string {
	s, ok := raw.(string)
	if !ok || strings.TrimSpace(s) == "" {
		return nil
	}
	u, err := url.Parse(strings.TrimSpace(s))
	if err != nil {
		return nil
	}
	switch u.Scheme {
	case "http", "https", "mailto":
	default:
		return nil
	}
	href := u.String()
	if (u.Scheme == "http" || u.Scheme == "https") && u.Host != "" && u.Path == "" {
		href += "/"
	}
	return &href
}

func safeImageSrc(raw any) *string {
	s, ok := raw.(string)
	if !ok || s == "" {
		return nil
	}
	if dataImageRe.MatchString(s) {
		if len(s) <= 8_000_000 {
			return &s
		}
		return nil
	}
	u, err := url.Parse(strings.TrimSpace(s))
	if err != nil {
		return nil
	}
	if u.Scheme != "http" && u.Scheme != "https" {
		return nil
	}
	href := u.String()
	if u.Host != "" && u.Path == "" {
		href += "/"
	}
	return &href
}

func intAttr(raw any, min, max int) *int {
	f, ok := raw.(float64)
	if !ok {
		return nil
	}
	n := int(f)
	if float64(n) != f || n < min || n > max {
		return nil
	}
	return &n
}

func strPtr(s string) *string { return &s }

func truncate(s string, max int) string {
	if len(s) <= max {
		return s
	}
	return s[:max]
}

func truncateRunes(s string, max int) string {
	r := []rune(s)
	if len(r) <= max {
		return s
	}
	return string(r[:max])
}

// Marshal renders the doc exactly as the TS JSON.stringify would (no
// HTML escaping differences for our plain text content).
func (d *Doc) Marshal() (string, error) {
	out, err := json.Marshal(d)
	if err != nil {
		return "", err
	}
	return string(out), nil
}
