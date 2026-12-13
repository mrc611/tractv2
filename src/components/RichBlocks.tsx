"use client";

import type { ReactNode } from "react";
import {
  parseRichJson,
  type RichMark,
  type RichNode,
} from "@/lib/rich-blocks";
import { RichText, Spoiler } from "./RichText";
import { segmentText, type InternalLinks } from "./MessageText";

// Renderer for channel «Статья» documents (src/lib/rich-blocks.ts). Like
// RichText it only ever builds React elements from the sanitized block
// model — the stored JSON is never turned into HTML — and links/images are
// scheme-checked again on the way out.

function safeLink(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  try {
    const url = new URL(raw);
    return ["http:", "https:", "mailto:"].includes(url.protocol)
      ? url.href
      : null;
  } catch {
    return null;
  }
}

function safeImage(raw: unknown): string | null {
  if (typeof raw !== "string" || !raw) return null;
  if (/^data:image\/(png|jpeg|gif|webp);base64,/i.test(raw)) return raw;
  try {
    const url = new URL(raw);
    return ["http:", "https:"].includes(url.protocol) ? url.href : null;
  } catch {
    return null;
  }
}

function applyMarks(text: ReactNode, marks: RichMark[] | undefined, prefix: string): ReactNode {
  let node: ReactNode = text;
  const list = marks || [];
  for (let i = 0; i < list.length; i++) {
    const mark = list[i];
    const key = `${prefix}-m${i}`;
    switch (mark.type) {
      case "bold":
        node = <strong key={key}>{node}</strong>;
        break;
      case "italic":
        node = <em key={key}>{node}</em>;
        break;
      case "underline":
        node = <u key={key}>{node}</u>;
        break;
      case "strike":
        node = <s key={key}>{node}</s>;
        break;
      case "code":
        node = <code key={key}>{node}</code>;
        break;
      case "spoiler":
        node = (
          <Spoiler key={key}>{node}</Spoiler>
        );
        break;
      case "link": {
        const href = safeLink(mark.attrs?.href);
        if (href)
          node = (
            <a key={key} href={href} target="_blank" rel="noreferrer noopener">
              {node}
            </a>
          );
        break;
      }
      default:
        break;
    }
  }
  return node;
}

function plainText(node: RichNode): string {
  if (node.type === "text") return node.text || "";
  if (node.type === "hardBreak") return "\n";
  return (node.content || []).map(plainText).join("");
}

function renderImage(node: RichNode, key: string) {
  const src = safeImage(node.attrs?.src);
  if (!src) return null;
  const alt = typeof node.attrs?.alt === "string" ? node.attrs.alt : "";
  const title = typeof node.attrs?.title === "string" ? node.attrs.title : "";
  return (
    <figure className="rich-blocks-image" key={key}>
      {/* Sanitized http(s)/data:image source from the allowlist model. */}
      <img src={src} alt={alt} title={title || undefined} loading="lazy" />
      {title ? <figcaption>{title}</figcaption> : null}
    </figure>
  );
}

function renderChildren(node: RichNode, prefix: string, links?: InternalLinks) {
  return (node.content || []).map((child, i) =>
    renderNode(child, `${prefix}-${i}`, links),
  );
}

function renderInline(node: RichNode, prefix: string, links?: InternalLinks): ReactNode[] {
  return (node.content || []).map((child, i) => {
    const key = `${prefix}-${i}`;
    if (child.type === "text") {
      const marks = child.marks || [];
      const raw = child.text || "";
      // Code spans and explicit links stay literal; other text gets
      // @mentions / tract: segmentation like plain messages.
      const content =
        links &&
        !marks.some((m) => m.type === "code" || m.type === "link")
          ? segmentText(raw, links, key)
          : raw;
      return (
        <span key={key} style={{ display: "contents" }}>
          {applyMarks(content, child.marks, key)}
        </span>
      );
    }
    if (child.type === "hardBreak") return <br key={key} />;
    if (child.type === "image") return renderImage(child, key);
    return (
      <span key={key} style={{ display: "contents" }}>
        {renderInline(child, key, links)}
      </span>
    );
  });
}

function spanAttr(node: RichNode, name: "colspan" | "rowspan") {
  const n = Number(node.attrs?.[name]);
  return Number.isInteger(n) && n >= 1 && n <= 10 ? n : undefined;
}

function renderNode(node: RichNode, key: string, links?: InternalLinks): ReactNode {
  switch (node.type) {
    case "text":
      const marks = node.marks || [];
      const raw = node.text || "";
      const content =
        links && !marks.some((m) => m.type === "code" || m.type === "link")
          ? segmentText(raw, links, key)
          : raw;
      return (
        <span key={key} style={{ display: "contents" }}>
          {applyMarks(content, node.marks, key)}
        </span>
      );
    case "hardBreak":
      return <br key={key} />;
    case "image":
      return renderImage(node, key);
    case "paragraph":
      return <p key={key}>{renderInline(node, key, links)}</p>;
    case "heading": {
      const level = Math.min(3, Math.max(1, Number(node.attrs?.level) || 1));
      const inner = renderInline(node, key, links);
      if (level === 1) return <h1 key={key}>{inner}</h1>;
      if (level === 2) return <h2 key={key}>{inner}</h2>;
      return <h3 key={key}>{inner}</h3>;
    }
    case "blockquote":
      return <blockquote key={key}>{renderChildren(node, key, links)}</blockquote>;
    case "bulletList":
      return <ul key={key}>{renderChildren(node, key, links)}</ul>;
    case "orderedList": {
      const start = Number(node.attrs?.start);
      return (
        <ol key={key} start={Number.isInteger(start) && start > 1 ? start : undefined}>
          {renderChildren(node, key, links)}
        </ol>
      );
    }
    case "listItem":
      return <li key={key}>{renderChildren(node, key, links)}</li>;
    case "taskList":
      return (
        <ul className="rich-task-list" key={key}>
          {renderChildren(node, key, links)}
        </ul>
      );
    case "taskItem": {
      const checked = node.attrs?.checked === true;
      return (
        <li className="rich-task-item" key={key}>
          <input
            type="checkbox"
            checked={checked}
            readOnly
            disabled
            aria-label={checked ? "Выполнено" : "Не выполнено"}
          />
          <div>{renderChildren(node, key, links)}</div>
        </li>
      );
    }
    case "codeBlock":
      return (
        <pre key={key}>
          <code>{plainText(node)}</code>
        </pre>
      );
    case "horizontalRule":
      return <hr key={key} />;
    case "table":
      return (
        <div className="rich-table-wrap" key={key}>
          <table>
            <tbody>{renderChildren(node, key, links)}</tbody>
          </table>
        </div>
      );
    case "tableRow":
      return <tr key={key}>{renderChildren(node, key, links)}</tr>;
    case "tableHeader":
      return (
        <th key={key} colSpan={spanAttr(node, "colspan")} rowSpan={spanAttr(node, "rowspan")}>
          {renderChildren(node, key, links)}
        </th>
      );
    case "tableCell":
      return (
        <td key={key} colSpan={spanAttr(node, "colspan")} rowSpan={spanAttr(node, "rowspan")}>
          {renderChildren(node, key, links)}
        </td>
      );
    default:
      return (
        <div key={key} style={{ display: "contents" }}>
          {renderChildren(node, key, links)}
        </div>
      );
  }
}

export function RichBlocks({
  json,
  fallbackText,
  links,
}: {
  json?: string | null;
  fallbackText?: string;
  links?: InternalLinks;
}) {
  const doc = parseRichJson(json);
  if (!doc)
    return fallbackText ? (
      <RichText text={fallbackText} links={links} />
    ) : null;
  return (
    <div className="rich-text rich-blocks">
      {doc.content.map((node, i) => renderNode(node, `b${i}`, links))}
    </div>
  );
}
