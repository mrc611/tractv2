"use client";
import { withBase } from "@/lib/base";
import { tapHaptic } from "@/lib/haptics";
import { useEffect, useId, useRef, type ReactNode } from "react";
import { useScreenHistory } from "@/lib/nav";
import { TGHeader } from "./tg-ios-kit";
import {
  X,
  ChevronLeft,
  Search,
  Bookmark,
  AudioLines,
  Boxes,
  Sparkles,
  Megaphone,
  MessageCircle,
  type LucideIcon,
} from "lucide-react";
export function Brand({ small = false }: { small?: boolean }) {
  return (
    <div className={"brand " + (small ? "small" : "")} aria-label="Tract">
      <img src={withBase("/icon-192-v4.png")} alt="" width={48} height={48} draggable={false} />
    </div>
  );
}
function avatarTone(name: string) {
  let hash = 0;
  for (const char of name) hash = (hash * 31 + char.codePointAt(0)!) | 0;
  return hash & 3;
}

export function Avatar({
  src,
  name,
  size = 44,
  online = false,
  className = "",
}: {
  src?: string;
  name: string;
  size?: number;
  online?: boolean;
  className?: string;
}) {
  const group = src?.startsWith("group:"),
    kind = src?.split(":")[1];
  const gradient = useId().replace(/:/g, "");
  return (
    <span
      className={`avatar ${group ? "group-avatar" : ""} ${className}`}
      style={{ width: size, height: size, minWidth: size }}
    >
      {group ? (
        <span className={"group-art " + kind}>
          {kind === "alpine" ? (
            <svg viewBox="0 0 54 54" fill="none" aria-hidden="true">
              <defs>
                <linearGradient id={gradient} x1="0" y1="0" x2="1" y2="1">
                  <stop stopColor="#477e79" />
                  <stop offset="1" stopColor="#244d4a" />
                </linearGradient>
              </defs>
              <rect width="54" height="54" fill={`url(#${gradient})`} />
              <circle cx="35" cy="16" r="5" fill="#e8d6a3" />
              <path d="M-4 44 18 16l13 18 8-12 20 26v8H-4Z" fill="#b1cfc1" />
              <path d="m8 30 10-14 10 14-7-3-4-5-4 6Z" fill="#f7e9ce" />
              <path
                d="M-1 44 18 22l-4 16 9-4 8 8 9-14 18 22v6H-1Z"
                fill="#6a9a96"
              />
              <path d="M-2 44 12 35l9 5 10-6 12 9 13-2v15H-2Z" fill="#315f5b" />
              <path d="m0 48 15-7 13 4 10-5 17 8v7H0Z" fill="#244845" />
            </svg>
          ) : kind === "weekend" ? (
            <svg viewBox="0 0 54 54" aria-hidden="true">
              <rect width="54" height="54" fill="#e6965f" />
              <circle cx="34" cy="17" r="8" fill="#ffe3a1" />
              <path d="M0 34q14-17 28-1t27-2v23H0" fill="#cd7354" />
              <path d="M0 39q14-16 28-1t27-2v18H0" fill="#985d5a" />
              <path d="M0 45q15-14 29-2t26-1v12H0" fill="#71495a" />
            </svg>
          ) : kind === "design" ? (
            <svg viewBox="0 0 54 54" fill="none" aria-hidden="true">
              <path
                d="m11 25 9-10c3-3 6-3 9 0l4 5-7 8-5-6-7 8Z"
                fill="#f7f0ff"
              />
              <path
                d="m21 32 8-9 4 5 7-8 4 5-10 12c-2 2-5 2-7 0Z"
                fill="#d8ceff"
              />
            </svg>
          ) : kind === "studio" ? (
            <Boxes size={size * 0.58} strokeWidth={1.5} />
          ) : kind === "music" ? (
            <AudioLines size={size * 0.56} />
          ) : kind === "saved" ? (
            <Bookmark size={size * 0.5} />
          ) : kind === "channel" ? (
            <Megaphone size={size * 0.52} />
          ) : (
            <Sparkles size={size * 0.53} />
          )}
        </span>
      ) : src ? (
        <img
          src={src}
          alt={name}
          width={size}
          height={size}
          draggable={false}
        />
      ) : (
        <span className="initials" data-tone={avatarTone(name)} style={{ fontSize: size * 0.32 }}>
          {name.trim().split(/\s+/).slice(0, 2).map((word) => Array.from(word)[0]).join("")}
        </span>
      )}
      {online && <i className="online-dot" />}
    </span>
  );
}
export function IconButton({
  icon: Icon,
  label,
  onClick,
  className = "",
  size = 20,
  disabled = false,
}: {
  icon: LucideIcon;
  label: string;
  onClick?: () => void;
  className?: string;
  size?: number;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      className={"icon-button " + className}
      title={label}
      aria-label={label}
      onClick={onClick}
      disabled={disabled}
    >
      <Icon size={size} strokeWidth={1.7} />
    </button>
  );
}
export function Dialog({
  title,
  kicker,
  children,
  onClose,
  wide = false,
  className = "",
}: {
  title: string;
  kicker?: string;
  children: ReactNode;
  onClose: () => void;
  wide?: boolean;
  className?: string;
}) {
  const id = useId(),
    ref = useRef<HTMLDivElement>(null),
    close = useRef(onClose);
  useScreenHistory(true, onClose);
  useEffect(() => {
    close.current = onClose;
  }, [onClose]);
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    const timer = setTimeout(() => {
      const e = ref.current?.querySelector<HTMLElement>(
        "[autofocus],input:not([type=checkbox]),textarea,button",
      );
      e?.focus();
    }, 60);
    const handle = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopImmediatePropagation();
        close.current();
      }
      if (e.key === "Tab") {
        const elements = Array.from(
          ref.current?.querySelectorAll<HTMLElement>(
            'button:not(:disabled),input,textarea,select,a[href],[tabindex="0"]',
          ) || [],
        ).filter((el) => el.offsetParent !== null);
        if (!elements.length) return;
        const first = elements[0],
          last = elements.at(-1);
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last?.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    };
    document.addEventListener("keydown", handle, true);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("keydown", handle, true);
      previous?.focus();
    };
  }, []);
  return (
    <div
      className="dialog-backdrop"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        ref={ref}
        className={`dialog ${wide ? "wide" : ""} ${className}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby={id}
      >
        <TGHeader className="dialog-heading">
          <IconButton icon={ChevronLeft} label="Назад" onClick={onClose} />
          <div>
            {kicker && <div className="eyebrow">{kicker}</div>}
            <h2 id={id}>{title}</h2>
          </div>

        </TGHeader>
        {children}
      </div>
    </div>
  );
}
export function SearchBox({
  value,
  onChange,
  placeholder = "Поиск",
  shortcut = false,
  inputRef,
}: {
  value: string;
  onChange: (s: string) => void;
  placeholder?: string;
  shortcut?: boolean;
  inputRef?: React.RefObject<HTMLInputElement | null>;
}) {
  return (
    <div className="search-box">
      <Search size={17} strokeWidth={1.8} />
      <input
        ref={inputRef}
        aria-label={placeholder}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
      />
      {value ? (
        <button onClick={() => onChange("")} aria-label="Очистить поиск">
          <X size={14} />
        </button>
      ) : shortcut ? (
        <kbd>⌘ K</kbd>
      ) : null}
    </div>
  );
}
export function Empty({
  title,
  text,
  icon: Icon = MessageCircle,
  children,
}: {
  title: string;
  text: string;
  icon?: LucideIcon;
  children?: ReactNode;
}) {
  return (
    <div className="empty-state">
      <div className="empty-icon">
        <Icon size={27} strokeWidth={1.4} />
      </div>
      <h3>{title}</h3>
      <p>{text}</p>
      {children}
    </div>
  );
}
export function Toggle({
  on,
  onClick,
  label,
}: {
  on: boolean;
  onClick: () => void;
  label: string;
}) {
  return (
    <button
      // Inside a form a plain button submits it; a switch must never do that.
      type="button"
      className={"toggle " + (on ? "on" : "")}
      role="switch"
      aria-checked={on}
      aria-label={label}
      onClick={(event) => {
        // The iOS tick overlay already ticks a real tap (lib/ios-tick.ts);
        // elsewhere one short vibration matches the tab bar's feedback and
        // ignores keyboard activation.
        if (event.detail > 0) tapHaptic();
        onClick();
      }}
    >
      <span />
    </button>
  );
}
export function FormError({ error }: { error: string }) {
  return error ? (
    <div className="form-error" role="alert">
      {error}
    </div>
  ) : null;
}
export function formatDuration(n: number) {
  return `${Math.floor(n / 60)}:${String(n % 60).padStart(2, "0")}`;
}
