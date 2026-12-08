"use client";

import { useEffect } from "react";
import { canVibrate, haptic } from "@/lib/haptics";

const HOLD_MS = 420;
const SLOP = 8;
// Elements that feel "pressable". Message bubbles have their own long-press
// menu with its own tick, and text fields keep the system selection loupe.
const PRESSABLE =
  'button, a[href], [role="button"], [role="tab"], [role="menuitem"], [role="switch"], label, .chat-row, .avatar';
const SKIP = "input, textarea, select, [contenteditable='true']";

// App-wide behaviours that make the PWA feel native. Mounted once in layout.
export function NativeFeel() {
  useEffect(() => {
    // Long-press tick on any pressable element, like iOS context menus.
    // Android vibrates the moment the hold is recognised. iOS can only play
    // a haptic inside a user activation, so there the tick is deferred to the
    // finger lifting (pointerup), which still reads as "the press landed".
    let timer: number | undefined,
      held = false,
      x = 0,
      y = 0;
    const cancel = () => {
      window.clearTimeout(timer);
      timer = undefined;
      held = false;
    };
    const up = () => {
      const fire = held && !canVibrate();
      cancel();
      if (fire) haptic(12);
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
        held = true;
        if (canVibrate()) haptic(12);
      }, HOLD_MS);
    };
    const move = (e: PointerEvent) => {
      if (timer && Math.hypot(e.clientX - x, e.clientY - y) > SLOP) cancel();
    };
    document.addEventListener("pointerdown", down, { passive: true });
    document.addEventListener("pointermove", move, { passive: true });
    document.addEventListener("pointerup", up, { passive: true });
    document.addEventListener("touchend", up, { passive: true });
    // iOS may turn a long hold into pointercancel; keep `held` so the
    // following touchend still plays the tick.
    const interrupted = () => {
      window.clearTimeout(timer);
      timer = undefined;
    };
    document.addEventListener("pointercancel", interrupted, { passive: true });
    window.addEventListener("scroll", cancel, { passive: true, capture: true });

    // Ask the browser not to evict local data (secret-chat keys, media cache)
    // under storage pressure. Installed PWAs are usually granted silently.
    void navigator.storage?.persist?.().catch(() => {});

    return () => {
      cancel();
      document.removeEventListener("pointerdown", down);
      document.removeEventListener("pointermove", move);
      document.removeEventListener("pointerup", up);
      document.removeEventListener("touchend", up);
      document.removeEventListener("pointercancel", interrupted);
      window.removeEventListener("scroll", cancel, { capture: true });
    };
  }, []);
  return null;
}
