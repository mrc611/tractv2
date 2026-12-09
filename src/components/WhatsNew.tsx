"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Bell, Keyboard, MessageSquareMore, Sparkles, SquareDot, Vibrate } from "lucide-react";
import { CHANGELOG } from "@/lib/changelog";
import { tapHaptic } from "@/lib/haptics";
import { useSheetDrag } from "@/lib/sheet-drag";

const SEEN_KEY = "tract-whats-new";
const ICONS = { vibrate: Vibrate, badge: SquareDot, sparkles: Sparkles, bell: Bell, keyboard: Keyboard, menu: MessageSquareMore };

// Shown once per changelog entry to signed-in users, right after the update
// reload. Existing installs have no key yet, so they meet it on first launch.
export function WhatsNew() {
  const latest = CHANGELOG[0];
  const [open, setOpen] = useState(false);
  const [closing, setClosing] = useState(false);
  const [draggedOut, setDraggedOut] = useState(false);
  const sheetRef = useRef<HTMLElement>(null);

  useEffect(() => {
    if (!latest) return;
    try {
      if (localStorage.getItem(SEEN_KEY) === latest.id) return;
    } catch {
      return;
    }
    // Let the messenger paint first so the sheet slides over a ready app.
    const timer = window.setTimeout(() => setOpen(true), 450);
    return () => window.clearTimeout(timer);
  }, [latest]);

  const seen = useCallback(() => {
    try {
      if (latest) localStorage.setItem(SEEN_KEY, latest.id);
    } catch {
      /* Private mode: it will show again next time, which is harmless. */
    }
  }, [latest]);
  // Pulled down: the sheet is already off screen, just fade the backdrop.
  const dragged = useCallback(() => {
    seen();
    setDraggedOut(true);
    window.setTimeout(() => setOpen(false), 220);
  }, [seen]);
  useSheetDrag(sheetRef, dragged, open);

  if (!latest || !open) return null;

  const close = () => {
    seen();
    tapHaptic();
    setClosing(true);
    window.setTimeout(() => setOpen(false), 220);
  };

  return (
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
          {latest.items.map((item) => {
            const Icon = ICONS[item.icon];
            return (
              <li key={item.title}>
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
    </div>
  );
}
