// A small, safe rich-text dialect for channel posts (Messenger-style).
//
// The stored message text stays plain text — no HTML ever reaches the
// database — and the renderer turns this markup into React elements:
//
//   **bold**        *italic*       ~~strike~~      <u>underline</u>
//   ||spoiler||     `code`         ```code block```
//   [label](https://example.com)
//   # heading       ## subheading  > quote
//   - bullet list   1. numbered list   --- divider
//
// `stripRichText` produces the plain-text form for previews, search,
// pinned banners, copies and forwards outside rich contexts.

const INLINE_SOURCE =
  "(`[^`\\n]+`)|(\\|\\|[\\s\\S]+?\\|\\|)|(\\*\\*[\\s\\S]+?\\*\\*)|(~~[\\s\\S]+?~~)|(<u>[\\s\\S]+?<\\/u>)|(\\*[^*\\n]+?\\*)|(\\[([^\\]]+)]\\((?:https?:\\/\\/[^\\s)]+|mailto:[^\\s)]+)\\))";

function stripInline(value: string): string {
  const re = new RegExp(INLINE_SOURCE, "gi");
  return value.replace(
    re,
    (
      _match,
      code,
      spoiler,
      bold,
      strike,
      underline,
      italic,
      _link,
      label,
    ) => {
      if (typeof code === "string") return code.slice(1, -1);
      if (typeof spoiler === "string") return stripInline(spoiler.slice(2, -2));
      if (typeof bold === "string") return stripInline(bold.slice(2, -2));
      if (typeof strike === "string") return stripInline(strike.slice(2, -2));
      if (typeof underline === "string")
        return stripInline(underline.slice(3, -4));
      if (typeof italic === "string") return stripInline(italic.slice(1, -1));
      if (typeof label === "string") return stripInline(label);
      return _match;
    },
  );
}

export function stripRichText(value: string): string {
  const lines = value.replace(/\r\n?/g, "\n").split("\n");
  const out: string[] = [];
  let inCode = false;
  for (const line of lines) {
    if (/^\s*```/.test(line)) {
      inCode = !inCode;
      continue;
    }
    if (inCode) {
      out.push(line);
      continue;
    }
    if (/^\s*-{3,}\s*$/.test(line)) continue;
    const content = line
      .replace(/^\s{0,3}#{1,3}\s+/, "")
      .replace(/^\s{0,3}>\s?/, "")
      .replace(/^\s*(?:[-•]|\*)\s+/, "")
      .replace(/^\s*\d+[.)]\s+/, "");
    out.push(stripInline(content));
  }
  return out.join("\n").replace(/\n{3,}/g, "\n\n").trim();
}
