"use client";

import { useEffect } from "react";
import { canVibrate, haptic } from "@/lib/haptics";
import { startIosTicks } from "@/lib/ios-tick";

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
    // iPhone has no navigator.vibrate: ticks come from real switches laid
    // over the controls in advance (lib/ios-tick.ts). Android vibrates here.
    const ios = !canVibrate();
    const stopTicks = ios ? startIosTicks() : undefined;
    const up = () => cancel();
    const down = (e: PointerEvent) => {
      cancel();
      if (e.pointerType !== "touch" || !e.isPrimary) return;
      const target = e.target as Element | null;
      if (!target?.closest || target.closest(SKIP)) return;
      const el = target.closest(PRESSABLE);
      if (!el || (el as HTMLButtonElement).disabled) return;
      x = e.clientX;
      y = e.clientY;
      if (ios) return;
      timer = window.setTimeout(() => {
        timer = undefined;
        held = true;
        haptic(12);
      }, HOLD_MS);
    };
    const move = (e: PointerEvent) => {
      if (Math.hypot(e.clientX - x, e.clientY - y) <= SLOP) return;
      if (timer) cancel();
    };

    // Like UIKit: once a touch turns into a scroll or swipe, nothing under the
    // finger stays "pressed" (CSS :active rules are scoped to
    // html:not(.tract-panning) by postcss-touch-states.mjs).
    const root = document.documentElement;
    let tx = 0,
      ty = 0,
      release: number | undefined;
    // UIKit also waits a moment before highlighting a row, so a touch that
    // becomes a swipe never flashes it: hold the pressed look back ~90 ms.
    let moved = false,
      pressDelay: number | undefined;
    const touchStart = (e: TouchEvent) => {
      const t = e.touches[0];
      if (!t) return;
      window.clearTimeout(release);
      window.clearTimeout(pressDelay);
      moved = false;
      root.classList.add("tract-panning");
      pressDelay = window.setTimeout(() => {
        if (!moved) root.classList.remove("tract-panning");
      }, 90);
      tx = t.clientX;
      ty = t.clientY;
    };
    const touchMove = (e: TouchEvent) => {
      const t = e.touches[0];
      if (!t || moved) return;
      if (Math.hypot(t.clientX - tx, t.clientY - ty) > SLOP) {
        moved = true;
        root.classList.add("tract-panning");
      }
    };
    const touchEnd = (e: TouchEvent) => {
      if (e.touches.length) return;
      window.clearTimeout(pressDelay);
      // A quick tap: show the pressed look for a beat, as iOS does.
      if (!moved) {
        root.classList.remove("tract-panning");
        return;
      }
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
    const interrupted = () => cancel();
    document.addEventListener("pointercancel", interrupted, { passive: true });
    window.addEventListener("scroll", cancel, { passive: true, capture: true });

    // iOS 26 standalone: the window is short by the status-bar height
    // (WebKit 313800) and env(safe-area-inset-top) can read 0 (WebKit
    // 301994), so headers slid under the clock. The missing height is
    // exactly the status bar: 100lvh − innerHeight. Expose it as --sat-js;
    // CSS uses max(env(safe-area-inset-top), --sat-js).
    const standalone =
      window.matchMedia("(display-mode: standalone)").matches ||
      (navigator as Navigator & { standalone?: boolean }).standalone === true;
    const probe = document.createElement("div");
    probe.style.cssText =
      "position:fixed;top:0;left:0;width:0;height:100lvh;visibility:hidden;pointer-events:none";
    const measureTop = () => {
      if (!standalone || !ios || window.innerWidth > window.innerHeight) {
        root.style.removeProperty("--sat-js");
        return;
      }
      document.body.appendChild(probe);
      const gap = Math.round(probe.getBoundingClientRect().height - window.innerHeight);
      probe.remove();
      if (gap >= 20 && gap <= 80) root.style.setProperty("--sat-js", gap + "px");
      else root.style.removeProperty("--sat-js");
    };
    measureTop();
    // iOS settles the window size about a second after launch.
    const settle = window.setTimeout(measureTop, 1200);
    window.addEventListener("orientationchange", measureTop);
    window.addEventListener("resize", measureTop);

    // Ask the browser not to evict local data (secret-chat keys, media cache)
    // under storage pressure. Installed PWAs are usually granted silently.
    void navigator.storage?.persist?.().catch(() => {});

    return () => {
      cancel();
      stopTicks?.();
      window.clearTimeout(settle);
      window.removeEventListener("orientationchange", measureTop);
      window.removeEventListener("resize", measureTop);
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
