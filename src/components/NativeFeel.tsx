"use client";

import { useEffect } from "react";
import { haptic } from "@/lib/haptics";

const HOLD_MS = 420;
const SLOP = 8;
// Elements that feel "pressable". Message bubbles have their own long-press
// menu with its own tick, and text fields keep the system selection loupe.
const PRESSABLE =
  'button, a[href], [role="button"], [role="tab"], [role="menuitem"], [role="switch"], label, .chat-row, .avatar';
const SKIP = ".bubble, input, textarea, select, [contenteditable='true']";

// App-wide behaviours that make the PWA feel native. Mounted once in layout.
export function NativeFeel() {
  useEffect(() => {
    // Long-press tick on any pressable element, like iOS context menus.
    let timer: number | undefined,
      x = 0,
      y = 0;
    const cancel = () => {
      window.clearTimeout(timer);
      timer = undefined;
    };
    const down = (e: PointerEvent) => {
      cancel();
      if (e.pointerType !== "touch" || !e.isPrimary) return;
      const target = e.target as Element | null;
      if (!target?.closest || target.closest(SKIP)) return;
      const el = target.closest(PRESSABLE);
      if (!el || (el as HTMLButtonElement).disabled) return;
      x = e.clientX;
      y = e.clientY;
      timer = window.setTimeout(() => {
        timer = undefined;
        haptic(12);
      }, HOLD_MS);
    };
    const move = (e: PointerEvent) => {
      if (timer && Math.hypot(e.clientX - x, e.clientY - y) > SLOP) cancel();
    };
    document.addEventListener("pointerdown", down, { passive: true });
    document.addEventListener("pointermove", move, { passive: true });
    document.addEventListener("pointerup", cancel, { passive: true });
    document.addEventListener("pointercancel", cancel, { passive: true });
    window.addEventListener("scroll", cancel, { passive: true, capture: true });

    // Ask the browser not to evict local data (secret-chat keys, media cache)
    // under storage pressure. Installed PWAs are usually granted silently.
    void navigator.storage?.persist?.().catch(() => {});

    return () => {
      cancel();
      document.removeEventListener("pointerdown", down);
      document.removeEventListener("pointermove", move);
      document.removeEventListener("pointerup", cancel);
      document.removeEventListener("pointercancel", cancel);
      window.removeEventListener("scroll", cancel, { capture: true });
    };
  }, []);
  return null;
}
