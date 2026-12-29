"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  Bell,
  Keyboard,
  MessageSquareMore,
  Sparkles,
  SquareDot,
  Vibrate,
} from "lucide-react";
import { createPortal } from "react-dom";
import { api } from "@/lib/types";
import { CHANGELOG, type ChangelogEntry } from "@/lib/changelog";
import { tapHaptic } from "@/lib/haptics";
import { useSheetDrag } from "@/lib/sheet-drag";

const SEEN_KEY = "tract-whats-new";
const ICONS = {
  vibrate: Vibrate,
  badge: SquareDot,
  sparkles: Sparkles,
  bell: Bell,
  keyboard: Keyboard,
  menu: MessageSquareMore,
};

// Shown once per changelog entry to signed-in users, right after the update
// reload. Existing installs have no key yet, so they meet it on first launch.
export function WhatsNew({ uid }: { uid: string }) {
  const [current, show] = useState<ChangelogEntry | null>(null);
  useEffect(() => {
    let active = true;
    const poll = async () => {
      if (document.hidden || document.documentElement.dataset.tractCall) return;
      try {
        const data = await api<{
          notices: (ChangelogEntry & { publishAt: string })[];
        }>("notice-current");
        const n = data.notices[0];
        if (!active) return;
        if (n) {
          const id = SEEN_KEY + ":" + uid + ":" + n.id;
          if (localStorage.getItem(id)) return;
          show(
            (prev) =>
              prev ?? {
                ...n,
                date: new Date(n.publishAt).toLocaleDateString("ru", {
                  day: "numeric",
                  month: "long",
                  year: "numeric",
                }),
              },
          );
          return;
        }
      } catch {
        /* Offline clients still get bundled release notes. */
      }
      const fallback = CHANGELOG[0];
      if (active && fallback && localStorage.getItem(SEEN_KEY) !== fallback.id)
        show((prev) => prev ?? fallback);
    };
    const timer = setTimeout(() => void poll(), 450);
    const interval = setInterval(() => void poll(), 60000);
    return () => {
      active = false;
      clearTimeout(timer);
      clearInterval(interval);
    };
  }, [uid]);
  if (!current) return null;
  return (
    <NoticeSheet
      entry={current}
      onDismiss={() => {
        try {
          if (current.id === CHANGELOG[0]?.id)
            localStorage.setItem(SEEN_KEY, current.id);
          else
            localStorage.setItem(SEEN_KEY + ":" + uid + ":" + current.id, "1");
        } catch {}
        show(null);
      }}
    />
  );
}
export function NoticeSheet({
  entry: latest,
  onDismiss,
}: {
  entry: ChangelogEntry;
  onDismiss: () => void;
}) {
  const [closing, setClosing] = useState(false);
  const [draggedOut, setDraggedOut] = useState(false);
  const sheetRef = useRef<HTMLElement>(null);

  const dragged = useCallback(() => {
    setDraggedOut(true);
    window.setTimeout(onDismiss, 220);
  }, [onDismiss]);
  useSheetDrag(sheetRef, dragged, true);
  useEffect(() => {
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.stopPropagation();
        onDismiss();
      }
    };
    window.addEventListener("keydown", escape, true);
    return () => window.removeEventListener("keydown", escape, true);
  }, [onDismiss]);
  const close = () => {
    tapHaptic();
    setClosing(true);
    window.setTimeout(onDismiss, 220);
  };

  return createPortal(
    <div
      className={`tg-whats-new${closing ? " closing" : ""}${draggedOut ? " dragged-out" : ""}`}
      role="dialog"
      aria-modal="true"
      aria-labelledby="tg-whats-new-title"
      onClick={(event) => {
        if (event.target === event.currentTarget) close();
      }}
    >
      <section ref={sheetRef} className="tg-whats-new-sheet">
        <span className="tg-whats-new-grip" aria-hidden="true" />
        <small className="tg-whats-new-date">{latest.date}</small>
        <h2 id="tg-whats-new-title">{latest.title}</h2>
        <ul>
          {latest.items.map((item, index) => {
            const Icon = ICONS[item.icon];
            return (
              <li key={index}>
                <span className="tg-whats-new-icon" aria-hidden="true">
                  <Icon size={20} />
                </span>
                <span>
                  <strong>{item.title}</strong>
                  <p>{item.text}</p>
                </span>
              </li>
            );
          })}
        </ul>
        <button type="button" onClick={close} autoFocus>
          Продолжить
        </button>
      </section>
    </div>,
    document.body,
  );
}
