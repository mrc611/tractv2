// Package richtext ports src/lib/rich-text.ts: the small, safe markup
// dialect for channel posts and its plain-text form.
package richtext

import (
	"regexp"
	"strings"
)

var (
	inlineRe  = regexp.MustCompile("(`[^`\\n]+`)|(\\|\\|[\\s\\S]+?\\|\\|)|(\\*\\*[\\s\\S]+?\\*\\*)|(~~[\\s\\S]+?~~)|(<u>[\\s\\S]+?</u>)|(\\*[^*\\n]+?\\*)|(\\[([^\\]]+)]\\((?:https?://[^\\s)]+|mailto:[^\\s)]+)\\))")
	codeFence = regexp.MustCompile(`^\s*` + "```")
	heading   = regexp.MustCompile(`^\s{0,3}#{1,3}\s+`)
	quote     = regexp.MustCompile(`^\s{0,3}>\s?`)
	bullet    = regexp.MustCompile(`^\s*(?:[-•]|\*)\s+`)
	numbered  = regexp.MustCompile(`^\s*\d+[.)]\s+`)
	divider   = regexp.MustCompile(`^\s*-{3,}\s*$`)
)

func stripInline(value string) string {
	return inlineRe.ReplaceAllStringFunc(value, func(m string) string {
		switch {
		case strings.HasPrefix(m, "`"):
			return m[1 : len(m)-1]
		case strings.HasPrefix(m, "||"):
			return stripInline(m[2 : len(m)-2])
		case strings.HasPrefix(m, "**"):
			return stripInline(m[2 : len(m)-2])
		case strings.HasPrefix(m, "~~"):
			return stripInline(m[2 : len(m)-2])
		case strings.HasPrefix(m, "<u>"):
			return stripInline(m[3 : len(m)-4])
		case strings.HasPrefix(m, "*"):
			return stripInline(m[1 : len(m)-1])
		case strings.HasPrefix(m, "["):
			if i := strings.Index(m, "]("); i > 0 {
				return stripInline(m[1:i])
			}
		}
		return m
	})
}

// StripRichText produces the plain-text form used by previews, pins and
// forwards outside rich contexts.
func StripRichText(value string) string {
	value = strings.ReplaceAll(value, "\r\n", "\n")
	value = strings.ReplaceAll(value, "\r", "\n")
	lines := strings.Split(value, "\n")
	out := make([]string, 0, len(lines))
	inCode := false
	for _, line := range lines {
		if codeFence.MatchString(line) {
			inCode = !inCode
			continue
		}
		if inCode {
			out = append(out, line)
			continue
		}
		if divider.MatchString(line) {
			continue
		}
		content := heading.ReplaceAllString(line, "")
		content = quote.ReplaceAllString(content, "")
		content = bullet.ReplaceAllString(content, "")
		content = numbered.ReplaceAllString(content, "")
		out = append(out, stripInline(content))
	}
	joined := strings.Join(out, "\n")
	joined = regexp.MustCompile(`\n{3,}`).ReplaceAllString(joined, "\n\n")
	return strings.TrimSpace(joined)
}
