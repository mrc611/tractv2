"use client";

import { useState, type ReactNode } from "react";
import { segmentText, type InternalLinks } from "./MessageText";

// Renderer for the safe rich-text dialect in src/lib/rich-text.ts. It only
// ever builds React elements — author text is never interpreted as HTML —
// and links are restricted to http(s)/mailto. Internal @mentions and
// tract: links are segmented into buttons when the caller supplies the
// resolution context (people/chats maps + open handlers).

const INLINE_SOURCE =
  "(`[^`\\n]+`)|(\\|\\|[\\s\\S]+?\\|\\|)|(\\*\\*[\\s\\S]+?\\*\\*)|(~~[\\s\\S]+?~~)|(<u>[\\s\\S]+?<\\/u>)|(\\*[^*\\n]+?\\*)|(\\[([^\\]]+)]\\((https?:\\/\\/[^\\s)]+|mailto:[^\\s)]+)\\))";

function safeUrl(raw: string) {
  try {
    const url = new URL(raw);
    return ["http:", "https:", "mailto:"].includes(url.protocol)
      ? url.href
      : null;
  } catch {
    return null;
  }
}

export function Spoiler({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <span
      className={"rich-spoiler" + (open ? " revealed" : "")}
      role="button"
      tabIndex={0}
      aria-label={
        open ? "Скрытый текст показан" : "Скрытый текст. Нажмите, чтобы показать"
      }
      aria-expanded={open}
      data-tg-swipe-ignore=""
      onClick={(event) => {
        event.stopPropagation();
        setOpen((value) => !value);
      }}
      onKeyDown={(event) => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          setOpen((value) => !value);
        }
      }}
    >
      <span>{children}</span>
    </span>
  );
}

function parseInline(
  text: string,
  prefix: string,
  links?: InternalLinks,
): ReactNode[] {
  const nodes: ReactNode[] = [];
  const re = new RegExp(INLINE_SOURCE, "gi");
  let last = 0;
  let counter = 0;
  const key = () => `${prefix}-${counter++}`;
  for (const match of text.matchAll(re)) {
    const index = match.index;
    if (index > last) nodes.push(text.slice(last, index));
    const [whole, code, spoiler, bold, strike, underline, italic, , label, url] =
      match;
    if (code) {
      nodes.push(<code key={key()}>{code.slice(1, -1)}</code>);
    } else if (spoiler) {
      nodes.push(
        <Spoiler key={key()}>
          {parseInline(spoiler.slice(2, -2), `${prefix}-s${counter}`, links)}
        </Spoiler>,
      );
    } else if (bold) {
      nodes.push(
        <strong key={key()}>
          {parseInline(bold.slice(2, -2), `${prefix}-b${counter}`, links)}
        </strong>,
      );
    } else if (strike) {
      nodes.push(
        <s key={key()}>
          {parseInline(strike.slice(2, -2), `${prefix}-t${counter}`, links)}
        </s>,
      );
    } else if (underline) {
      nodes.push(
        <u key={key()}>
          {parseInline(underline.slice(3, -4), `${prefix}-u${counter}`, links)}
        </u>,
      );
    } else if (italic) {
      nodes.push(
        <em key={key()}>
          {parseInline(italic.slice(1, -1), `${prefix}-i${counter}`, links)}
        </em>,
      );
    } else if (label && url) {
      const href = safeUrl(url);
      nodes.push(
        href ? (
          <a
            key={key()}
            href={href}
            target="_blank"
            rel="noopener noreferrer"
            data-tg-swipe-ignore=""
            onClick={(event) => event.stopPropagation()}
          >
            {parseInline(label, `${prefix}-l${counter}`, links)}
          </a>
        ) : (
          parseInline(label, `${prefix}-l${counter}`, links)
        ),
      );
    } else {
      nodes.push(whole);
    }
    last = index + whole.length;
  }
  if (last < text.length) nodes.push(text.slice(last));
  if (!links) return nodes;
  // Plain string fragments still carry @mentions, tract: links and bare
  // URLs; segment them last so code spans and link targets stay untouched.
  return nodes.flatMap((node, i) =>
    typeof node === "string"
      ? segmentText(node, links, `${prefix}-seg${i}`)
      : node,
  );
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

function inlineLines(lines: string[], prefix: string, links?: InternalLinks) {
  return lines.flatMap((line, index) => [
    ...(index ? [<br key={`${prefix}-br${index}`} />] : []),
    ...parseInline(line, `${prefix}-${index}`, links),
  ]);
}

export function RichText({ text, links }: { text: string; links?: InternalLinks }) {
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  const blocks: ReactNode[] = [];
  let i = 0;
  let block = 0;
  const nextKey = () => `block-${block++}`;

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
      i++; // closing fence (or end of input)
      blocks.push(
        <pre key={nextKey()}>
          <code>{code.join("\n")}</code>
        </pre>,
      );
      continue;
    }
    const heading = line.match(HEADING);
    if (heading) {
      const [, marks, content] = heading;
      const key = nextKey();
      const children = parseInline(content, key, links);
      blocks.push(
        marks.length === 1 ? (
          <h3 key={key}>{children}</h3>
        ) : marks.length === 2 ? (
          <h4 key={key}>{children}</h4>
        ) : (
          <h5 key={key}>{children}</h5>
        ),
      );
      i++;
      continue;
    }
    if (HR.test(line)) {
      blocks.push(<hr key={nextKey()} />);
      i++;
      continue;
    }
    if (QUOTE.test(line)) {
      const quoted: string[] = [];
      while (i < lines.length) {
        const match = lines[i].match(QUOTE);
        if (!match) break;
        quoted.push(match[1]);
        i++;
      }
      const key = nextKey();
      blocks.push(
        <blockquote key={key}>{inlineLines(quoted, key, links)}</blockquote>,
      );
      continue;
    }
    if (BULLET.test(line)) {
      const items: string[] = [];
      while (i < lines.length) {
        const match = lines[i].match(BULLET);
        if (!match) break;
        items.push(match[1]);
        i++;
      }
      const key = nextKey();
      blocks.push(
        <ul key={key}>
          {items.map((item, index) => (
            <li key={`${key}-${index}`}>{parseInline(item, `${key}-${index}`, links)}</li>
          ))}
        </ul>,
      );
      continue;
    }
    if (ORDERED.test(line)) {
      const items: string[] = [];
      while (i < lines.length) {
        const match = lines[i].match(ORDERED);
        if (!match) break;
        items.push(match[1]);
        i++;
      }
      const key = nextKey();
      blocks.push(
        <ol key={key}>
          {items.map((item, index) => (
            <li key={`${key}-${index}`}>{parseInline(item, `${key}-${index}`, links)}</li>
          ))}
        </ol>,
      );
      continue;
    }
    const paragraph: string[] = [];
    while (i < lines.length && lines[i].trim() && !startsSpecial(lines[i])) {
      paragraph.push(lines[i]);
      i++;
    }
    const key = nextKey();
    blocks.push(<p key={key}>{inlineLines(paragraph, key, links)}</p>);
  }

  return <div className="rich-text">{blocks}</div>;
}
