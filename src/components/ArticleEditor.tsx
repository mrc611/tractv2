"use client";

import {
  forwardRef,
  useImperativeHandle,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
} from "react";
import { Mark } from "@tiptap/core";
import { EditorContent, useEditor } from "@tiptap/react";
import { BubbleMenu } from "@tiptap/react/menus";
import StarterKit from "@tiptap/starter-kit";
import { Table } from "@tiptap/extension-table";
import TableRow from "@tiptap/extension-table-row";
import TableHeader from "@tiptap/extension-table-header";
import TableCell from "@tiptap/extension-table-cell";
import TaskList from "@tiptap/extension-task-list";
import TaskItem from "@tiptap/extension-task-item";
import Image from "@tiptap/extension-image";
import {
  Bold,
  Code,
  EyeOff,
  Italic,
  Link,
  Strikethrough,
  Underline,
} from "lucide-react";
import {
  richDocToText,
  sanitizeRichDoc,
  type RichDoc,
} from "@/lib/rich-blocks";
import type { RichFormat } from "./RichEditor";

// Block editor for channel «Статья» posts (The Article mechanics):
// TipTap/ProseMirror document — paragraphs, headings, lists, checklists,
// quotes, code blocks, tables and inline images — serialized to the
// allowlisted JSON model in src/lib/rich-blocks.ts on every change.
// Ordinary posts keep using RichEditor/markup; the sheet switches between
// the two (see Messenger.tsx).

const SpoilerMark = Mark.create({
  name: "spoiler",
  inclusive: false,
  parseHTML() {
    return [{ tag: "span[data-spoiler]" }];
  },
  renderHTML({ HTMLAttributes }) {
    return [
      "span",
      { ...HTMLAttributes, "data-spoiler": "", class: "editor-spoiler" },
      0,
    ];
  },
});

const EMPTY_DOC: RichDoc = {
  type: "doc",
  content: [{ type: "paragraph" }],
};

export type ArticleFormat = RichFormat | "table" | "taskList" | "horizontalRule";

export type ArticleEditorHandle = {
  applyFormat: (format: ArticleFormat) => void;
  focus: () => void;
  focusEnd: () => void;
  undo: () => void;
  redo: () => void;
  insertText: (text: string) => void;
  insertImage: (src: string, alt?: string) => void;
  getDoc: () => RichDoc | null;
};

function promptLink(): string | null {
  const raw = window.prompt("Ссылка (URL)", "https://");
  if (raw === null) return null;
  const value = raw.trim();
  if (!value) return "";
  const withScheme = /^[a-z][a-z0-9+.-]*:/i.test(value)
    ? value
    : `https://${value}`;
  try {
    const url = new URL(withScheme);
    return ["http:", "https:", "mailto:"].includes(url.protocol)
      ? url.href
      : null;
  } catch {
    return null;
  }
}

export const ArticleEditor = forwardRef<
  ArticleEditorHandle,
  {
    initialDoc: RichDoc | null;
    className?: string;
    ariaLabel?: string;
    placeholder?: string;
    onChange: (doc: RichDoc) => void;
    onPasteFile?: (file: File) => void;
    onSubmitShortcut?: () => void;
  }
>(function ArticleEditor(
  { initialDoc, className, ariaLabel, placeholder, onChange, onPasteFile, onSubmitShortcut },
  ref,
) {
  const changeRef = useRef(onChange);
  changeRef.current = onChange;
  const pasteRef = useRef(onPasteFile);
  pasteRef.current = onPasteFile;
  const submitRef = useRef(onSubmitShortcut);
  submitRef.current = onSubmitShortcut;
  const [empty, setEmpty] = useState(
    () => !initialDoc || !richDocToText(initialDoc),
  );

  const editor = useEditor({
    immediatelyRender: false,
    extensions: [
      StarterKit.configure({
        heading: { levels: [1, 2, 3] },
        link: { openOnClick: false },
      }),
      SpoilerMark,
      Table.configure({ resizable: false }),
      TableRow,
      TableHeader,
      TableCell,
      TaskList,
      TaskItem.configure({ nested: true }),
      Image.configure({ inline: false, allowBase64: true }),
    ],
    content: initialDoc || EMPTY_DOC,
    editorProps: {
      attributes: {
        class: "article-tiptap rich-text",
        "aria-label": ariaLabel || "Статья",
        spellcheck: "true",
      },
      handlePaste: (_view, event) => {
        const file = [...(event.clipboardData?.files || [])][0];
        if (file && pasteRef.current) {
          pasteRef.current(file);
          return true;
        }
        return false;
      },
      handleDrop: (_view, event) => {
        const file = [...(event.dataTransfer?.files || [])][0];
        if (file && pasteRef.current) {
          event.preventDefault();
          pasteRef.current(file);
          return true;
        }
        return false;
      },
    },
    onUpdate: ({ editor: ed }) => {
      setEmpty(ed.isEmpty);
      const doc = sanitizeRichDoc(ed.getJSON()) || EMPTY_DOC;
      changeRef.current(doc);
    },
    onSelectionUpdate: ({ editor: ed }) => setEmpty(ed.isEmpty),
  });

  const applyFormat = (format: ArticleFormat) => {
    if (!editor) return;
    const chain = editor.chain().focus();
    switch (format) {
      case "bold":
        chain.toggleBold().run();
        break;
      case "italic":
        chain.toggleItalic().run();
        break;
      case "underline":
        chain.toggleUnderline().run();
        break;
      case "strike":
        chain.toggleStrike().run();
        break;
      case "code":
        chain.toggleCode().run();
        break;
      case "spoiler":
        // Custom mark: not in the generated command typings.
        (chain as any).toggleMark("spoiler").run();
        break;
      case "link": {
        const href = promptLink();
        if (href === null) return;
        if (!href) chain.unsetLink().run();
        else chain.extendMarkRange("link").setLink({ href }).run();
        break;
      }
      case "codeBlock":
        chain.toggleCodeBlock().run();
        break;
      case "heading1":
        chain.toggleHeading({ level: 1 }).run();
        break;
      case "heading2":
        chain.toggleHeading({ level: 2 }).run();
        break;
      case "quote":
        chain.toggleBlockquote().run();
        break;
      case "bullet":
        chain.toggleBulletList().run();
        break;
      case "ordered":
        chain.toggleOrderedList().run();
        break;
      case "taskList":
        chain.toggleTaskList().run();
        break;
      case "table":
        chain
          .insertTable({ rows: 3, cols: 2, withHeaderRow: true })
          .run();
        break;
      case "horizontalRule":
        chain.setHorizontalRule().run();
        break;
      default:
        break;
    }
  };

  useImperativeHandle(ref, () => ({
    applyFormat,
    focus: () => editor?.chain().focus().run(),
    focusEnd: () => editor?.chain().focus("end").run(),
    undo: () => editor?.chain().focus().undo().run(),
    redo: () => editor?.chain().focus().redo().run(),
    insertText: (text) => editor?.chain().focus().insertContent(text).run(),
    insertImage: (src, alt) =>
      editor
        ?.chain()
        .focus()
        .setImage({ src, alt: alt || "" })
        .run(),
    getDoc: () => (editor ? sanitizeRichDoc(editor.getJSON()) : initialDoc),
  }));

  const bubbleFormats: [ArticleFormat, typeof Bold, string][] = [
    ["bold", Bold, "Жирный"],
    ["italic", Italic, "Курсив"],
    ["underline", Underline, "Подчёркнутый"],
    ["strike", Strikethrough, "Зачёркнутый"],
    ["code", Code, "Код"],
    ["spoiler", EyeOff, "Скрытый текст"],
    ["link", Link, "Ссылка"],
  ];

  const onKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if ((event.metaKey || event.ctrlKey) && event.key === "Enter") {
      event.preventDefault();
      submitRef.current?.();
    }
  };

  return (
    <div
      className={"article-editor" + (className ? " " + className : "")}
      data-empty={empty || undefined}
      onKeyDown={onKeyDown}
    >
      <EditorContent editor={editor} className="article-editor-content" />
      {placeholder && empty ? (
        <span className="article-editor-placeholder" aria-hidden="true">
          {placeholder}
        </span>
      ) : null}
      {editor ? (
        <BubbleMenu
          editor={editor}
          className="rich-editor-bubble article-bubble"
          appendTo={() => document.body}
          options={{
            strategy: "fixed",
            // Below the selection: in the full-height sheet the first
            // lines sit right under the header, where a bubble above
            // would cover it (the same choice established messengers make there).
            // Flip still takes it above near the viewport bottom.
            placement: "bottom",
            offset: 8,
            flip: {},
            shift: { padding: 8 },
          }}
          shouldShow={({ editor: ed, state }) =>
            ed.isEditable && !state.selection.empty
          }
        >
          {bubbleFormats.map(([format, Icon, label]) => (
            <button
              key={format}
              type="button"
              aria-label={label}
              title={label}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => applyFormat(format)}
            >
              <Icon size={17} />
            </button>
          ))}
        </BubbleMenu>
      ) : null}
    </div>
  );
});
