"use client";

import { useEffect } from "react";
import { canVibrate, haptic } from "@/lib/haptics";
import { armTick, disarmTick, settleTick } from "@/lib/ios-tick";

const HOLD_MS = 420;
const SLOP = 8;
// Elements that feel "pressable". Message bubbles have their own long-press
// menu with its own tick, and text fields keep the system selection loupe.
const PRESSABLE =
  'button, a[href], [role="button"], [role="tab"], [role="menuitem"], [role="switch"], label, .chat-row, .avatar';
const SKIP = "input, textarea, select, [contenteditable='true']";
// Controls that tick on a plain tap, like their UIKit counterparts.
const TAP_TICK =
  '.tg-tab, [role="switch"], .reaction-scroll button, .reaction-more, .message-actions button';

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
    // iPhone (no navigator.vibrate): ticks come from a real switch slipped
    // under the finger (lib/ios-tick.ts) - on tap for TAP_TICK controls, and
    // once a hold is recognised for long presses; it plays as the finger lifts.
    const ios = !canVibrate();
    const up = () => {
      cancel();
      if (ios) settleTick();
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
      const tap = target.closest(TAP_TICK) as HTMLElement | null;
      if (ios && tap) armTick(x, y, tap);
      timer = window.setTimeout(() => {
        timer = undefined;
        held = true;
        // The long-press action already ran; swallow the release click.
        if (ios) armTick(x, y, null);
        else haptic(12);
      }, HOLD_MS);
    };
    const move = (e: PointerEvent) => {
      if (Math.hypot(e.clientX - x, e.clientY - y) <= SLOP) return;
      if (timer) cancel();
      if (ios && !held) disarmTick();
    };

    // Like UIKit: once a touch turns into a scroll or swipe, nothing under the
    // finger stays "pressed" (CSS :active rules are scoped to
    // html:not(.tract-panning) by postcss-touch-states.mjs).
    const root = document.documentElement;
    let tx = 0,
      ty = 0,
      release: number | undefined;
    const touchStart = (e: TouchEvent) => {
      const t = e.touches[0];
      if (!t) return;
      window.clearTimeout(release);
      root.classList.remove("tract-panning");
      tx = t.clientX;
      ty = t.clientY;
    };
    const touchMove = (e: TouchEvent) => {
      const t = e.touches[0];
      if (!t || root.classList.contains("tract-panning")) return;
      if (Math.hypot(t.clientX - tx, t.clientY - ty) > SLOP)
        root.classList.add("tract-panning");
    };
    const touchEnd = (e: TouchEvent) => {
      if (e.touches.length) return;
      // Hold the class through the momentum frame that follows the lift.
      release = window.setTimeout(
        () => root.classList.remove("tract-panning"),
        80,
      );
    };
    document.addEventListener("touchstart", touchStart, { passive: true });
    document.addEventListener("touchmove", touchMove, { passive: true });
    document.addEventListener("touchend", touchEnd, { passive: true });
    document.addEventListener("touchcancel", touchEnd, { passive: true });
    document.addEventListener("pointerdown", down, { passive: true });
    document.addEventListener("pointermove", move, { passive: true });
    document.addEventListener("pointerup", up, { passive: true });
    const interrupted = () => {
      cancel();
      if (ios) settleTick();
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
      document.removeEventListener("pointercancel", interrupted);
      document.removeEventListener("touchstart", touchStart);
      document.removeEventListener("touchmove", touchMove);
      document.removeEventListener("touchend", touchEnd);
      document.removeEventListener("touchcancel", touchEnd);
      window.clearTimeout(release);
      root.classList.remove("tract-panning");
      window.removeEventListener("scroll", cancel, { capture: true });
    };
  }, []);
  return null;
}
