// Block document model for channel «Статья» posts (Telegram's Article /
// Rich Text Editor mechanics): a post is a sequence of blocks — paragraphs,
// headings, quotes, lists, checklists, code blocks, tables and inline
// media — instead of one blob of text. The editor (TipTap) produces and
// consumes this JSON; the feed renders it with React elements only
// (RichBlocks.tsx), never as HTML.
//
// Trust boundary: the JSON arrives from an untrusted client, so
// `sanitizeRichDoc` rebuilds it from an allowlist on the server before it
// is stored — unknown node/mark types and attributes are dropped, links
// and images are scheme-checked, sizes are capped. The plain-text form
// (`richDocToText`) is what chat-list previews, search, pins and forwards
// use, exactly like `stripRichText` for ordinary markup posts.

export type RichMark = {
  type: string;
  attrs?: Record<string, unknown>;
};

export type RichNode = {
  type: string;
  attrs?: Record<string, unknown>;
  content?: RichNode[];
  text?: string;
  marks?: RichMark[];
};

export type RichDoc = {
  type: "doc";
  content: RichNode[];
};

export const MAX_RICH_JSON_CHARS = 8_000_000;
export const MAX_RICH_TEXT_CHARS = 32_768;

const BLOCK_NODES = new Set([
  "paragraph",
  "heading",
  "blockquote",
  "bulletList",
  "orderedList",
  "listItem",
  "taskList",
  "taskItem",
  "codeBlock",
  "horizontalRule",
  "table",
  "tableRow",
  "tableHeader",
  "tableCell",
  "image",
]);

const INLINE_NODES = new Set(["text", "hardBreak", "image"]);

const MARKS = new Set([
  "bold",
  "italic",
  "underline",
  "strike",
  "code",
  "link",
  "spoiler",
]);

function safeUrl(raw: unknown): string | null {
  if (typeof raw !== "string" || !raw.trim()) return null;
  try {
    const url = new URL(raw.trim());
    return ["http:", "https:", "mailto:"].includes(url.protocol)
      ? url.href
      : null;
  } catch {
    return null;
  }
}

const DATA_IMAGE_RE =
  /^data:image\/(png|jpeg|gif|webp);base64,[a-z0-9+/=]+$/i;

function safeImageSrc(raw: unknown): string | null {
  if (typeof raw !== "string" || !raw) return null;
  if (DATA_IMAGE_RE.test(raw)) return raw.length <= 8_000_000 ? raw : null;
  try {
    const url = new URL(raw.trim());
    return ["http:", "https:"].includes(url.protocol) ? url.href : null;
  } catch {
    return null;
  }
}

function intAttr(value: unknown, min: number, max: number): number | undefined {
  const n = typeof value === "number" ? value : Number(value);
  return Number.isInteger(n) && n >= min && n <= max ? n : undefined;
}

function sanitizeAttrs(node: RichNode): Record<string, unknown> | undefined {
  const attrs = (node.attrs || {}) as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  switch (node.type) {
    case "heading": {
      const level = intAttr(attrs.level, 1, 3);
      if (level) out.level = level;
      break;
    }
    case "orderedList": {
      const start = intAttr(attrs.start, 1, 9999);
      if (start) out.start = start;
      break;
    }
    case "codeBlock": {
      if (
        typeof attrs.language === "string" &&
        /^[a-z0-9#+.\- ]{0,40}$/i.test(attrs.language)
      ) {
        out.language = attrs.language;
      }
      break;
    }
    case "taskItem":
      out.checked = attrs.checked === true;
      break;
    case "tableCell":
    case "tableHeader": {
      const colspan = intAttr(attrs.colspan, 1, 10);
      const rowspan = intAttr(attrs.rowspan, 1, 10);
      if (colspan) out.colspan = colspan;
      if (rowspan) out.rowspan = rowspan;
      break;
    }
    case "image": {
      const src = safeImageSrc(attrs.src);
      if (src) out.src = src;
      if (typeof attrs.alt === "string") out.alt = attrs.alt.slice(0, 300);
      if (typeof attrs.title === "string")
        out.title = attrs.title.slice(0, 300);
      break;
    }
    default:
      break;
  }
  return Object.keys(out).length ? out : undefined;
}

function sanitizeMarks(raw: unknown): RichMark[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const out: RichMark[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const mark = item as RichMark;
    if (!MARKS.has(mark.type)) continue;
    if (mark.type === "link") {
      const href = safeUrl((mark.attrs || {}).href);
      if (!href) continue;
      out.push({ type: "link", attrs: { href } });
    } else {
      out.push({ type: mark.type });
    }
  }
  return out.length ? out : undefined;
}

type Budget = { nodes: number; chars: number };

function sanitizeNode(
  raw: unknown,
  budget: Budget,
  depth: number,
): RichNode | null {
  if (depth > 12 || budget.nodes-- <= 0) return null;
  if (!raw || typeof raw !== "object") return null;
  const node = raw as RichNode;
  if (typeof node.type !== "string") return null;
  if (node.type === "text") {
    if (typeof node.text !== "string" || !node.text) return null;
    const text = node.text.slice(0, 4096);
    budget.chars += text.length;
    if (budget.chars > MAX_RICH_TEXT_CHARS) return null;
    const marks = sanitizeMarks(node.marks);
    return marks ? { type: "text", text, marks } : { type: "text", text };
  }
  if (!BLOCK_NODES.has(node.type) && !INLINE_NODES.has(node.type))
    return null;
  const out: RichNode = { type: node.type };
  const attrs = sanitizeAttrs(node);
  if (attrs) out.attrs = attrs;
  if (node.type === "image") {
    if (!attrs?.src) return null;
    return out;
  }
  if (node.type === "horizontalRule" || node.type === "hardBreak") return out;
  if (Array.isArray(node.content)) {
    const content: RichNode[] = [];
    for (const child of node.content) {
      const clean = sanitizeNode(child, budget, depth + 1);
      if (clean) content.push(clean);
    }
    if (content.length) out.content = content;
  }
  return out;
}

// Rebuilds an untrusted editor document from the allowlist. Returns null
// when the value is not a doc or has no surviving content.
export function sanitizeRichDoc(input: unknown): RichDoc | null {
  if (!input || typeof input !== "object") return null;
  const doc = input as RichNode;
  if (doc.type !== "doc" || !Array.isArray(doc.content)) return null;
  const budget: Budget = { nodes: 4000, chars: 0 };
  const content: RichNode[] = [];
  for (const child of doc.content) {
    const clean = sanitizeNode(child, budget, 0);
    if (clean) content.push(clean);
  }
  if (!content.length) return null;
  return { type: "doc", content };
}

export function parseRichJson(
  json: string | null | undefined,
): RichDoc | null {
  if (!json || json.length > MAX_RICH_JSON_CHARS) return null;
  try {
    return sanitizeRichDoc(JSON.parse(json));
  } catch {
    return null;
  }
}

function nodeText(node: RichNode): string {
  if (node.type === "text") return node.text || "";
  if (node.type === "hardBreak") return "\n";
  if (node.type === "image") {
    const alt = typeof node.attrs?.alt === "string" ? node.attrs.alt : "";
    return alt || "Файл";
  }
  return (node.content || []).map(nodeText).join("");
}

function blockText(node: RichNode): string {
  switch (node.type) {
    case "bulletList":
      return (node.content || [])
        .map((item) => "- " + nodeText(item))
        .join("\n");
    case "taskList":
      return (node.content || [])
        .map(
          (item) =>
            "- [" + (item.attrs?.checked === true ? "x" : " ") + "] " +
            nodeText(item),
        )
        .join("\n");
    case "orderedList": {
      let n = Number(node.attrs?.start) || 1;
      return (node.content || [])
        .map((item) => `${n++}. ` + nodeText(item))
        .join("\n");
    }
    case "table":
      return (node.content || [])
        .map((row) =>
          (row.content || []).map((cell) => nodeText(cell)).join(" | "),
        )
        .join("\n");
    case "horizontalRule":
      return "---";
    case "blockquote":
      return (node.content || [])
        .map((child) => blockText(child))
        .join("\n")
        .split("\n")
        .map((line) => (line ? "> " + line : ">"))
        .join("\n");
    default:
      return nodeText(node);
  }
}

// Plain-text form for previews/search/pins/forwards.
export function richDocToText(doc: RichDoc): string {
  return doc.content
    .map(blockText)
    .join("\n\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim()
    .slice(0, MAX_RICH_TEXT_CHARS);
}

function inlineMarkup(node: RichNode): string {
  if (node.type === "image") {
    const alt = typeof node.attrs?.alt === "string" ? node.attrs.alt : "";
    return alt ? `[${alt}]` : "[файл]";
  }
  if (node.type === "hardBreak") return "\n";
  if (node.type !== "text") {
    return (node.content || []).map(inlineMarkup).join("");
  }
  let text = node.text || "";
  if (!text) return "";
  const marks = node.marks || [];
  const has = (type: string) => marks.some((m) => m.type === type);
  if (has("code")) return "`" + text + "`";
  if (has("bold")) text = "**" + text + "**";
  if (has("italic")) text = "*" + text + "*";
  if (has("underline")) text = "<u>" + text + "</u>";
  if (has("strike")) text = "~~" + text + "~~";
  if (has("spoiler")) text = "||" + text + "||";
  const link = marks.find((m) => m.type === "link");
  const href = link ? safeUrl(link.attrs?.href) : null;
  if (href) text = `[${text}](${href})`;
  return text;
}

function blockMarkup(node: RichNode): string {
  const inline = (n: RichNode) => (n.content || []).map(inlineMarkup).join("");
  switch (node.type) {
    case "heading": {
      const level = intAttr(node.attrs?.level, 1, 3) || 1;
      return "#".repeat(level) + " " + inline(node);
    }
    case "blockquote":
      return (node.content || [])
        .map((child) => blockMarkup(child))
        .join("\n")
        .split("\n")
        .map((line) => (line ? "> " + line : ">"))
        .join("\n");
    case "bulletList":
      return (node.content || []).map((item) => "- " + inline(item)).join("\n");
    case "taskList":
      return (node.content || [])
        .map(
          (item) =>
            "- [" + (item.attrs?.checked === true ? "x" : " ") + "] " +
            inline(item),
        )
        .join("\n");
    case "orderedList": {
      let n = Number(node.attrs?.start) || 1;
      return (node.content || [])
        .map((item) => `${n++}. ` + inline(item))
        .join("\n");
    }
    case "codeBlock":
      return "```\n" + nodeText(node).replace(/\n+$/, "") + "\n```";
    case "horizontalRule":
      return "---";
    case "table":
      return (node.content || [])
        .map((row) =>
          (row.content || [])
            .map((cell) => inline(cell).replace(/\|/g, "\\|").replace(/\n/g, " "))
            .join(" | "),
        )
        .join("\n");
    case "image": {
      const alt = typeof node.attrs?.alt === "string" ? node.attrs.alt : "";
      return alt ? `[${alt}]` : "[файл]";
    }
    default:
      return inline(node);
  }
}

// Markup-dialect form, used when an article is switched back to the plain
// post editor (lossy: tables/media collapse to text lines).
export function richDocToMarkup(doc: RichDoc): string {
  return doc.content
    .map(blockMarkup)
    .join("\n\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}
