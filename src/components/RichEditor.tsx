"use client";

import {
  forwardRef,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
  type ClipboardEvent,
  type KeyboardEvent as ReactKeyboardEvent,
} from "react";
import { createPortal } from "react-dom";
import {
  Bold,
  Code,
  EyeOff,
  Italic,
  Link,
  Strikethrough,
  Underline,
} from "lucide-react";

// WYSIWYG editor for channel posts. The stored/transmitted form stays the
// safe markup dialect from src/lib/rich-text.ts (**bold**, *italic*, …),
// but the author edits rendered rich text directly: bold looks bold while
// typing, with no markers and no preview pane. DOM → markup serialization
// runs on every input; markup → HTML rendering only happens when the
// value changes from outside (opening the editor, restoring a draft), so
// the caret never jumps while typing.

export type RichFormat =
  | "bold"
  | "italic"
  | "underline"
  | "strike"
  | "spoiler"
  | "code"
  | "codeBlock"
  | "link"
  | "heading1"
  | "heading2"
  | "quote"
  | "bullet"
  | "ordered";

export type RichEditorHandle = {
  applyFormat: (format: RichFormat) => void;
  focus: () => void;
  focusEnd: () => void;
  undo: () => void;
  redo: () => void;
  insertText: (text: string) => void;
};

const INLINE_SOURCE =
  "(`[^`\\n]+`)|(\\|\\|[\\s\\S]+?\\|\\|)|(\\*\\*[\\s\\S]+?\\*\\*)|(~~[\\s\\S]+?~~)|(<u>[\\s\\S]+?<\\/u>)|(\\*[^*\\n]+?\\*)|(\\[([^\\]]+)]\\((https?:\\/\\/[^\\s)]+|mailto:[^\\s)]+)\\))";

function escapeHtml(text: string) {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function escapeAttr(text: string) {
  return escapeHtml(text).replace(/"/g, "&quot;");
}

function safeUrl(raw: string): string | null {
  try {
    const url = new URL(raw.trim());
    return ["http:", "https:", "mailto:"].includes(url.protocol)
      ? url.href
      : null;
  } catch {
    return null;
  }
}

function inlineToHtml(text: string): string {
  const re = new RegExp(INLINE_SOURCE, "gi");
  let out = "";
  let last = 0;
  for (const match of text.matchAll(re)) {
    out += escapeHtml(text.slice(last, match.index));
    const [whole, code, spoiler, bold, strike, underline, italic, , label, url] =
      match;
    if (code) out += `<code>${escapeHtml(code.slice(1, -1))}</code>`;
    else if (spoiler)
      out += `<span class="editor-spoiler">${inlineToHtml(spoiler.slice(2, -2))}</span>`;
    else if (bold) out += `<strong>${inlineToHtml(bold.slice(2, -2))}</strong>`;
    else if (strike) out += `<s>${inlineToHtml(strike.slice(2, -2))}</s>`;
    else if (underline)
      out += `<u>${inlineToHtml(underline.slice(3, -4))}</u>`;
    else if (italic) out += `<em>${inlineToHtml(italic.slice(1, -1))}</em>`;
    else if (label && url) {
      const href = safeUrl(url);
      out += href
        ? `<a href="${escapeAttr(href)}">${inlineToHtml(label)}</a>`
        : inlineToHtml(label);
    } else out += escapeHtml(whole);
    last = match.index + whole.length;
  }
  out += escapeHtml(text.slice(last));
  return out;
}

const HEADING = /^\s{0,3}(#{1,3})\s+(.+)$/;
const QUOTE = /^\s{0,3}>\s?(.*)$/;
const BULLET = /^\s*(?:[-•]|\*)\s+(.*)$/;
const ORDERED = /^\s*\d+[.)]\s+(.*)$/;
const FENCE = /^\s*```/;
const HR = /^\s*-{3,}\s*$/;

function startsSpecial(line: string) {
  return (
    FENCE.test(line) ||
    HEADING.test(line) ||
    HR.test(line) ||
    QUOTE.test(line) ||
    BULLET.test(line) ||
    ORDERED.test(line)
  );
}

function markupToHtml(markup: string): string {
  const lines = markup.replace(/\r\n?/g, "\n").split("\n");
  const blocks: string[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) {
      i++;
      continue;
    }
    if (FENCE.test(line)) {
      const code: string[] = [];
      i++;
      while (i < lines.length && !FENCE.test(lines[i])) code.push(lines[i++]);
      i++;
      blocks.push(`<pre>${escapeHtml(code.join("\n"))}</pre>`);
      continue;
    }
    const heading = line.match(HEADING);
    if (heading) {
      const tag = heading[1].length === 1 ? "h3" : heading[1].length === 2 ? "h4" : "h5";
      blocks.push(`<${tag}>${inlineToHtml(heading[2])}</${tag}>`);
      i++;
      continue;
    }
    if (HR.test(line)) {
      blocks.push("<hr>");
      i++;
      continue;
    }
    if (QUOTE.test(line)) {
      const quoted: string[] = [];
      while (i < lines.length && QUOTE.test(lines[i])) {
        quoted.push(lines[i++].match(QUOTE)![1]);
      }
      blocks.push(`<blockquote>${quoted.map(inlineToHtml).join("<br>")}</blockquote>`);
      continue;
    }
    if (BULLET.test(line)) {
      const items: string[] = [];
      while (i < lines.length && BULLET.test(lines[i])) {
        items.push(lines[i++].match(BULLET)![1]);
      }
      blocks.push(
        `<ul>${items.map((item) => `<li>${inlineToHtml(item)}</li>`).join("")}</ul>`,
      );
      continue;
    }
    if (ORDERED.test(line)) {
      const items: string[] = [];
      while (i < lines.length && ORDERED.test(lines[i])) {
        items.push(lines[i++].match(ORDERED)![1]);
      }
      blocks.push(
        `<ol>${items.map((item) => `<li>${inlineToHtml(item)}</li>`).join("")}</ol>`,
      );
      continue;
    }
    const paragraph: string[] = [];
    while (i < lines.length && lines[i].trim() && !startsSpecial(lines[i])) {
      paragraph.push(lines[i++]);
    }
    blocks.push(`<p>${paragraph.map(inlineToHtml).join("<br>")}</p>`);
  }
  return blocks.join("");
}

// --- DOM → markup -----------------------------------------------------------

function serializeInline(node: Node): string {
  if (node.nodeType === Node.TEXT_NODE) return node.textContent || "";
  if (node.nodeType !== Node.ELEMENT_NODE) return "";
  const el = node as HTMLElement;
  const tag = el.tagName;
  if (tag === "BR") return "\n";
  const inner = [...el.childNodes].map(serializeInline).join("");
  const wrap = (before: string, after: string) =>
    inner ? before + inner + after : "";
  switch (tag) {
    case "STRONG":
    case "B":
      return wrap("**", "**");
    case "EM":
    case "I":
      return wrap("*", "*");
    case "U":
      return wrap("<u>", "</u>");
    case "S":
    case "STRIKE":
      return wrap("~~", "~~");
    case "CODE":
      return wrap("`", "`");
    case "A": {
      const href = safeUrl(el.getAttribute("href") || "");
      return href && inner ? `[${inner}](${href})` : inner;
    }
    case "SPAN":
      if (el.classList.contains("editor-spoiler") || el.classList.contains("rich-spoiler"))
        return wrap("||", "||");
      return inner;
    default:
      return inner;
  }
}

const BLOCK_TAGS = new Set([
  "P", "DIV", "H1", "H2", "H3", "H4", "H5", "H6",
  "BLOCKQUOTE", "PRE", "UL", "OL", "LI", "HR",
]);

function hasBlockChild(el: Element) {
  return [...el.childNodes].some(
    (n) => n.nodeType === Node.ELEMENT_NODE && BLOCK_TAGS.has((n as HTMLElement).tagName),
  );
}

function serializeBlocks(container: Node): string[] {
  const lines: string[] = [];
  let inlineBuffer = "";
  const flushInline = () => {
    if (inlineBuffer) {
      lines.push(inlineBuffer);
      inlineBuffer = "";
    }
  };
  for (const node of container.childNodes) {
    if (node.nodeType === Node.TEXT_NODE) {
      inlineBuffer += node.textContent || "";
      continue;
    }
    if (node.nodeType !== Node.ELEMENT_NODE) continue;
    const el = node as HTMLElement;
    const tag = el.tagName;
    if (!BLOCK_TAGS.has(tag)) {
      inlineBuffer += serializeInline(el);
      continue;
    }
    flushInline();
    if (tag === "HR") lines.push("---");
    else if (tag === "PRE") {
      const text = (el.textContent || "").replace(/\n+$/, "");
      lines.push("```\n" + text + "\n```");
    } else if (tag === "UL" || tag === "OL") {
      let index = 0;
      for (const child of el.childNodes) {
        if (child.nodeType !== Node.ELEMENT_NODE) continue;
        const li = child as HTMLElement;
        if (li.tagName !== "LI") continue;
        index++;
        const prefix = tag === "UL" ? "- " : `${index}. `;
        lines.push(prefix + [...li.childNodes].map(serializeInline).join(""));
        // Nested lists under an item serialize as their own lines.
        for (const sub of li.childNodes) {
          if (
            sub.nodeType === Node.ELEMENT_NODE &&
            ((sub as HTMLElement).tagName === "UL" ||
              (sub as HTMLElement).tagName === "OL")
          ) {
            lines.push(...serializeBlocks(sub));
          }
        }
      }
    } else if (tag === "BLOCKQUOTE") {
      const inner = serializeBlocks(el).join("\n");
      lines.push(
        inner
          ? inner.split("\n").map((l) => (l ? `> ${l}` : ">")).join("\n")
          : ">",
      );
    } else if (tag === "H1" || tag === "H2" || tag === "H3") {
      lines.push("# " + [...el.childNodes].map(serializeInline).join(""));
    } else if (tag === "H4") {
      lines.push("## " + [...el.childNodes].map(serializeInline).join(""));
    } else if (tag === "H5" || tag === "H6") {
      lines.push("### " + [...el.childNodes].map(serializeInline).join(""));
    } else if (hasBlockChild(el)) {
      lines.push(...serializeBlocks(el));
    } else {
      lines.push([...el.childNodes].map(serializeInline).join(""));
    }
  }
  flushInline();
  return lines;
}

function domToMarkup(root: HTMLElement): string {
  return serializeBlocks(root)
    .join("\n")
    .replace(/^\n+/, "")
    .replace(/\n+$/, "")
    .replace(/\n{3,}/g, "\n\n");
}

// --- caret helpers (plain visible-text offsets) -----------------------------

function plainOffsets(
  root: HTMLElement,
  startNode: Node,
  startOffset: number,
  endNode: Node,
  endOffset: number,
) {
  let start = -1;
  let end = -1;
  let count = 0;
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let node: Node | null;
  while ((node = walker.nextNode())) {
    if (node === startNode && start < 0) start = count + startOffset;
    if (node === endNode && end < 0) end = count + endOffset;
    count += node.textContent?.length || 0;
  }
  if (start < 0) start = count;
  if (end < 0) end = count;
  return { start, end, total: count };
}

function setSelectionByPlainOffset(root: HTMLElement, wantedStart: number, wantedEnd: number) {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let count = 0;
  let startNode: Node | null = null;
  let startOff = 0;
  let endNode: Node | null = null;
  let endOff = 0;
  let last: Node | null = null;
  let node: Node | null;
  while ((node = walker.nextNode())) {
    last = node;
    const len = node.textContent?.length || 0;
    if (!startNode && wantedStart <= count + len) {
      startNode = node;
      startOff = Math.max(0, wantedStart - count);
    }
    if (!endNode && wantedEnd <= count + len) {
      endNode = node;
      endOff = Math.max(0, wantedEnd - count);
    }
    count += len;
  }
  const selection = window.getSelection();
  if (!selection) return;
  const range = document.createRange();
  if (!startNode) {
    if (!last) {
      range.selectNodeContents(root);
      range.collapse(true);
    } else {
      range.setStart(last, last.textContent?.length || 0);
      range.collapse(true);
    }
  } else {
    range.setStart(startNode, startOff);
    range.setEnd(endNode || startNode, endNode ? endOff : startOff);
  }
  selection.removeAllRanges();
  selection.addRange(range);
}

// --- component --------------------------------------------------------------

export const RichEditor = forwardRef<
  RichEditorHandle,
  {
    value: string;
    onChange: (markup: string) => void;
    placeholder?: string;
    ariaLabel?: string;
    className?: string;
    maxLength?: number;
    onKeyDown?: (event: ReactKeyboardEvent<HTMLDivElement>) => void;
    onPasteFile?: (file: File) => void;
  }
>(function RichEditor(
  { value, onChange, placeholder, ariaLabel, className, maxLength, onKeyDown, onPasteFile },
  ref,
) {
  const [bubble, setBubble] = useState<{ left: number; top: number } | null>(
    null,
  );
  const rootRef = useRef<HTMLDivElement | null>(null);
  const lastEmitted = useRef<string | null>(null);
  const savedRange = useRef<Range | null>(null);
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;

  const emit = () => {
    const root = rootRef.current;
    if (!root) return;
    const markup = domToMarkup(root);
    lastEmitted.current = markup;
    onChangeRef.current(markup);
  };

  // External value changes (mount, draft restored, emoji appended from the
  // composer) re-render the DOM; our own keystrokes are skipped because the
  // parent echoes back exactly what we emitted.
  useEffect(() => {
    const root = rootRef.current;
    if (!root || value === lastEmitted.current) return;
    const selection = window.getSelection();
    const inside =
      selection && selection.rangeCount > 0 &&
      root.contains(selection.anchorNode);
    const range = inside && selection ? selection.getRangeAt(0) : null;
    const offsets = range
      ? plainOffsets(root, range.startContainer, range.startOffset, range.endContainer, range.endOffset)
      : null;
    root.innerHTML = markupToHtml(value);
    lastEmitted.current = value;
    if (offsets) {
      setSelectionByPlainOffset(
        root,
        Math.min(offsets.start, offsets.total),
        Math.min(offsets.end, offsets.total),
      );
    }
  }, [value]);

  useEffect(() => {
    const updateBubble = (range: Range) => {
      if (range.collapsed) {
        setBubble(null);
        return;
      }
      const rect = range.getBoundingClientRect();
      if (!rect.width && !rect.height) {
        setBubble(null);
        return;
      }
      const center = rect.left + rect.width / 2;
      const left = Math.min(
        Math.max(center, 150),
        window.innerWidth - 150,
      );
      // Near the top of the viewport (e.g. the first line of the post
      // sheet, under its header) the bubble goes below the selection
      // instead of covering the sheet header — same choice established messengers make.
      const top = rect.top > 130 ? rect.top - 54 : rect.bottom + 10;
      setBubble({ left, top });
    };
    const onSelectionChange = () => {
      const root = rootRef.current;
      const selection = window.getSelection();
      if (!root || !selection || selection.rangeCount === 0) {
        setBubble(null);
        return;
      }
      const range = selection.getRangeAt(0);
      if (range.commonAncestorContainer instanceof Node && root.contains(range.commonAncestorContainer)) {
        savedRange.current = range.cloneRange();
        updateBubble(range);
      } else {
        setBubble(null);
      }
    };
    const onScrollOrResize = () => setBubble(null);
    document.addEventListener("selectionchange", onSelectionChange);
    window.addEventListener("resize", onScrollOrResize);
    document.addEventListener("scroll", onScrollOrResize, true);
    return () => {
      document.removeEventListener("selectionchange", onSelectionChange);
      window.removeEventListener("resize", onScrollOrResize);
      document.removeEventListener("scroll", onScrollOrResize, true);
    };
  }, []);

  const restoreSelection = (): Range | null => {
    const root = rootRef.current;
    if (!root) return null;
    root.focus();
    const selection = window.getSelection();
    if (!selection) return null;
    const current =
      selection.rangeCount > 0 ? selection.getRangeAt(0) : null;
    if (current && root.contains(current.commonAncestorContainer)) return current;
    if (savedRange.current) {
      selection.removeAllRanges();
      selection.addRange(savedRange.current.cloneRange());
      return selection.getRangeAt(0);
    }
    const range = document.createRange();
    range.selectNodeContents(root);
    range.collapse(false);
    selection.removeAllRanges();
    selection.addRange(range);
    return range;
  };

  const findAncestor = (node: Node, tag: string): HTMLElement | null => {
    let current: Node | null = node;
    const root = rootRef.current;
    while (current && current !== root) {
      if (current.nodeType === Node.ELEMENT_NODE && (current as HTMLElement).tagName === tag) {
        return current as HTMLElement;
      }
      current = current.parentNode;
    }
    return null;
  };

  const toggleInline = (make: () => HTMLElement, tag: string) => {
    const root = rootRef.current;
    if (!root) return;
    const range = restoreSelection();
    if (!range) return;
    const offsets = plainOffsets(root, range.startContainer, range.startOffset, range.endContainer, range.endOffset);
    const existing = findAncestor(range.startContainer, tag);
    if (existing) {
      const parent = existing.parentNode;
      if (!parent) return;
      while (existing.firstChild) parent.insertBefore(existing.firstChild, existing);
      parent.removeChild(existing);
      root.normalize();
      if (offsets.end > offsets.total) offsets.end = offsets.start;
      setSelectionByPlainOffset(root, offsets.start, Math.min(offsets.end, offsets.start + (offsets.end - offsets.start)));
      return;
    }
    const el = make();
    if (range.collapsed) {
      el.textContent = "текст";
      range.insertNode(el);
      const inner = document.createRange();
      inner.selectNodeContents(el);
      const selection = window.getSelection();
      selection?.removeAllRanges();
      selection?.addRange(inner);
    } else {
      el.appendChild(range.extractContents());
      range.insertNode(el);
      const inner = document.createRange();
      inner.selectNodeContents(el);
      const selection = window.getSelection();
      selection?.removeAllRanges();
      selection?.addRange(inner);
    }
    root.normalize();
  };

  const applyFormat = (format: RichFormat) => {
    const root = rootRef.current;
    if (!root) return;
    const range = restoreSelection();
    if (!range) return;
    const exec = (command: string, arg?: string) =>
      document.execCommand(command, false, arg);
    switch (format) {
      case "bold":
        exec("bold");
        break;
      case "italic":
        exec("italic");
        break;
      case "underline":
        exec("underline");
        break;
      case "strike":
        exec("strikeThrough");
        break;
      case "code": {
        const text = range.toString();
        if (text.includes("\n")) {
          applyCodeBlock();
          return;
        }
        toggleInline(() => document.createElement("code"), "CODE");
        break;
      }
      case "spoiler":
        toggleInline(() => {
          const span = document.createElement("span");
          span.className = "editor-spoiler";
          span.dataset.tgSwipeIgnore = "";
          return span;
        }, "SPAN");
        break;
      case "link": {
        const input = window.prompt("Ссылка (URL)", "https://");
        if (!input) return;
        const withScheme = /^[a-z][a-z0-9+.-]*:/i.test(input.trim())
          ? input.trim()
          : "https://" + input.trim();
        const href = safeUrl(withScheme);
        if (!href) return;
        if (range.collapsed) {
          const anchor = document.createElement("a");
          anchor.href = href;
          anchor.textContent = "текст ссылки";
          range.insertNode(anchor);
          const inner = document.createRange();
          inner.selectNodeContents(anchor);
          const selection = window.getSelection();
          selection?.removeAllRanges();
          selection?.addRange(inner);
        } else {
          exec("createLink", href);
        }
        break;
      }
      case "heading1":
        toggleBlock("H3");
        break;
      case "heading2":
        toggleBlock("H4");
        break;
      case "quote":
        toggleBlock("BLOCKQUOTE");
        break;
      case "bullet":
        exec("insertUnorderedList");
        break;
      case "ordered":
        exec("insertOrderedList");
        break;
      case "codeBlock":
        applyCodeBlock();
        break;
    }
    root.normalize();
    emit();
  };

  const toggleBlock = (target: string) => {
    const range = restoreSelection();
    if (!range) return;
    const existing = findAncestor(range.startContainer, target);
    document.execCommand("formatBlock", false, existing ? "P" : target);
  };

  const applyCodeBlock = () => {
    const root = rootRef.current;
    if (!root) return;
    const range = restoreSelection();
    if (!range) return;
    const offsets = plainOffsets(root, range.startContainer, range.startOffset, range.endContainer, range.endOffset);
    const existingPre = findAncestor(range.startContainer, "PRE");
    if (existingPre) {
      const paragraph = document.createElement("p");
      paragraph.textContent = existingPre.textContent || "";
      existingPre.replaceWith(paragraph);
      root.normalize();
      setSelectionByPlainOffset(root, offsets.start, offsets.end);
    } else if (range.collapsed) {
      const pre = document.createElement("pre");
      pre.textContent = "код";
      let block: HTMLElement | null = range.startContainer.nodeType === Node.ELEMENT_NODE
        ? (range.startContainer as HTMLElement)
        : (range.startContainer.parentElement as HTMLElement | null);
      while (block && block.parentNode !== root && block.tagName !== "PRE") {
        block = block.parentElement;
      }
      if (block && block.parentNode === root) {
        block.after(pre);
      } else {
        root.appendChild(pre);
      }
      const inner = document.createRange();
      inner.selectNodeContents(pre);
      const selection = window.getSelection();
      selection?.removeAllRanges();
      selection?.addRange(inner);
    } else {
      const pre = document.createElement("pre");
      pre.textContent = range.toString();
      range.extractContents();
      range.insertNode(pre);
      const inner = document.createRange();
      inner.selectNodeContents(pre);
      const selection = window.getSelection();
      selection?.removeAllRanges();
      selection?.addRange(inner);
    }
    root.normalize();
    emit();
  };

  useImperativeHandle(ref, () => ({
    applyFormat: (format) => {
      // Code block is handled through applyCodeBlock's own emit; every
      // other format emits centrally after the switch.
      if (format === "codeBlock") {
        applyCodeBlock();
        return;
      }
      applyFormat(format);
    },
    focus: () => rootRef.current?.focus(),
    undo: () => {
      if (!restoreSelection()) return;
      document.execCommand("undo");
      emit();
    },
    redo: () => {
      if (!restoreSelection()) return;
      document.execCommand("redo");
      emit();
    },
    insertText: (text) => {
      if (!restoreSelection()) return;
      if (!document.execCommand("insertText", false, text)) return;
      emit();
    },
    focusEnd: () => {
      const root = rootRef.current;
      if (!root) return;
      root.focus();
      setSelectionByPlainOffset(root, Number.MAX_SAFE_INTEGER, Number.MAX_SAFE_INTEGER);
    },
  }));

  const handlePaste = (event: ClipboardEvent<HTMLDivElement>) => {
    const file = event.clipboardData.files[0];
    if (file) {
      event.preventDefault();
      onPasteFile?.(file);
      return;
    }
    const text = event.clipboardData.getData("text/plain");
    if (!text) return;
    event.preventDefault();
    restoreSelection();
    if (!document.execCommand("insertText", false, text)) {
      const selection = window.getSelection();
      const range = selection?.getRangeAt(0);
      if (range) {
        range.deleteContents();
        const node = document.createTextNode(text);
        range.insertNode(node);
        range.setStartAfter(node);
        range.collapse(true);
        selection?.removeAllRanges();
        selection?.addRange(range);
      }
    }
    emit();
  };

  const bubbleFormats: [RichFormat, typeof Bold, string][] = [
    ["bold", Bold, "Жирный"],
    ["italic", Italic, "Курсив"],
    ["underline", Underline, "Подчёркнутый"],
    ["strike", Strikethrough, "Зачёркнутый"],
    ["code", Code, "Код"],
    ["spoiler", EyeOff, "Скрытый текст"],
    ["link", Link, "Ссылка"],
  ];

  return (
    <>
    <div
      ref={rootRef}
      className={`rich-editor${className ? " " + className : ""}`}
      contentEditable
      suppressContentEditableWarning
      role="textbox"
      aria-multiline="true"
      aria-label={ariaLabel}
      data-placeholder={placeholder || ""}
      onInput={emit}
      onPaste={handlePaste}
      onKeyDown={(event) => onKeyDown?.(event)}
      onBeforeInput={(event) => {
        if (!maxLength || !rootRef.current) return;
        const kind = (event.nativeEvent as InputEvent).inputType || "";
        if (
          kind.startsWith("insert") &&
          (rootRef.current.textContent?.length || 0) >= maxLength
        ) {
          event.preventDefault();
        }
      }}
      onClick={(event) => {
        // Links inside the editor are text being edited, not navigation.
        if ((event.target as HTMLElement).closest("a")) event.preventDefault();
      }}
    />
    {bubble &&
      // Portal to <body>: the post-editor sheet carries an entrance
      // animation transform, which would become the containing block for
      // a fixed-position bubble and throw it to the sheet's bottom.
      createPortal(
        <div
          className="rich-editor-bubble"
          style={{ left: bubble.left, top: bubble.top }}
          role="toolbar"
          aria-label="Форматирование выделения"
          onMouseDown={(event) => event.preventDefault()}
        >
          {bubbleFormats.map(([format, Icon, label]) => (
            <button
              key={format}
              type="button"
              aria-label={label}
              title={label}
              onClick={() => applyFormat(format)}
            >
              <Icon size={17} />
            </button>
          ))}
        </div>,
        document.body,
      )}
    </>
  );
});
