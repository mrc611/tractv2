"use client";

import type { ReactNode } from "react";
import type { Chat, Person } from "@/lib/types";

// Internal Tract links. Plain message text may carry:
//   @handle                                — a user mention (resolved by handle)
//   [label](tract:user/<userId>)           — a user link
//   [label](tract:chat/<chatId>)           — a chat/group/channel link
//   [label](tract:message/<chatId>/<id>)   — a link to a specific message
// Everything is rendered as React elements (never HTML), and unresolved
// targets degrade to plain styled text instead of dead buttons.
export type InternalLinks = {
  peopleByHandle?: Map<string, Person>;
  peopleById?: Map<string, Person>;
  chatsById?: Map<string, Chat>;
  onOpenPerson?: (person: Person) => void;
  onOpenChat?: (chatId: string) => void;
  onOpenMessage?: (chatId: string, messageId: string) => void;
};

const SEGMENT_RE =
  /\[([^\]]+)\]\(tract:(user|chat|message)\/([A-Za-z0-9-]+)(?:\/([A-Za-z0-9-]+))?\)|(^|[^\w@])@([a-z0-9_]{3,32})\b|(https?:\/\/[^\s<]+)/gi;

function TractToken({
  label,
  kind,
  id,
  mid,
  ctx,
}: {
  label: string;
  kind: string;
  id: string;
  mid?: string;
  ctx?: InternalLinks;
}) {
  const stop = (e: React.MouseEvent) => {
    e.stopPropagation();
    e.preventDefault();
  };
  if (kind === "user") {
    const person = ctx?.peopleById?.get(id);
    if (person && ctx?.onOpenPerson)
      return (
        <button
          type="button"
          className="mention-link"
          data-tg-swipe-ignore=""
          onClick={(e) => {
            stop(e);
            ctx.onOpenPerson!(person);
          }}
        >
          {label}
        </button>
      );
    return <span className="mention-link is-dead">{label}</span>;
  }
  if (kind === "chat") {
    const known = ctx?.chatsById?.has(id);
    if (known && ctx?.onOpenChat)
      return (
        <button
          type="button"
          className="mention-link"
          data-tg-swipe-ignore=""
          onClick={(e) => {
            stop(e);
            ctx.onOpenChat!(id);
          }}
        >
          {label}
        </button>
      );
    return <span className="mention-link is-dead">{label}</span>;
  }
  if (kind === "message" && mid) {
    const known = ctx?.chatsById?.has(id);
    if (known && ctx?.onOpenMessage)
      return (
        <button
          type="button"
          className="mention-link"
          data-tg-swipe-ignore=""
          onClick={(e) => {
            stop(e);
            ctx.onOpenMessage!(id, mid);
          }}
        >
          {label}
        </button>
      );
    return <span className="mention-link is-dead">{label}</span>;
  }
  return <>{label}</>;
}

// Splits a plain-text fragment into text / mention / internal-link / URL
// nodes. Used directly for plain messages and as a post-processor for the
// string fragments produced by the rich-text parser.
export function segmentText(
  text: string,
  ctx: InternalLinks | undefined,
  prefix: string,
): ReactNode[] {
  if (!text.includes("@") && !text.includes("tract:") && !/https?:\/\//.test(text))
    return [text];
  const nodes: ReactNode[] = [];
  let last = 0;
  let counter = 0;
  const key = () => `${prefix}-${counter++}`;
  for (const match of text.matchAll(SEGMENT_RE)) {
    const index = match.index ?? 0;
    const [whole, label, kind, id, mid, before, handle, url] = match;
    if (kind && id) {
      if (index > last) nodes.push(text.slice(last, index));
      nodes.push(
        <TractToken key={key()} label={label} kind={kind} id={id} mid={mid} ctx={ctx} />,
      );
      last = index + whole.length;
      continue;
    }
    if (handle) {
      const person = ctx?.peopleByHandle?.get(handle.toLowerCase());
      if (person && ctx?.onOpenPerson) {
        const at = index + (before ? before.length : 0);
        if (at > last) nodes.push(text.slice(last, at));
        nodes.push(
          <button
            key={key()}
            type="button"
            className="mention-link"
            data-tg-swipe-ignore=""
            onClick={(e) => {
              e.stopPropagation();
              e.preventDefault();
              ctx.onOpenPerson!(person);
            }}
          >
            {"@" + handle}
          </button>,
        );
        last = at + handle.length + 1;
      }
      continue;
    }
    if (url) {
      const trimmed = url.replace(/[.,!?;:'")\]}]+$/, "");
      const tail = url.slice(trimmed.length);
      if (index > last) nodes.push(text.slice(last, index));
      nodes.push(
        <a
          key={key()}
          className="text-link"
          href={trimmed}
          target="_blank"
          rel="noopener noreferrer"
          data-tg-swipe-ignore=""
          onClick={(e) => e.stopPropagation()}
        >
          {trimmed}
        </a>,
      );
      if (tail) nodes.push(tail);
      last = index + url.length;
      continue;
    }
  }
  if (last < text.length) nodes.push(text.slice(last));
  return nodes.length ? nodes : [text];
}

export function MessageText({ text, ctx }: { text: string; ctx?: InternalLinks }) {
  return <>{segmentText(text, ctx, "mt")}</>;
}
