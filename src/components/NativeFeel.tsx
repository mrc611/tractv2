"use client";

import { useEffect } from "react";
import { canVibrate, haptic } from "@/lib/haptics";
import { HOLD_SLOP, trackTouchHold } from "@/lib/hold";
import { startIosTicks } from "@/lib/ios-tick";

// Elements that feel "pressable". Message bubbles have their own long-press
// menu with its own tick, and text fields keep the system selection loupe.
const PRESSABLE =
  'button, a[href], [role="button"], [role="tab"], [role="menuitem"], [role="switch"], label, .chat-row, .avatar';
const SKIP = "input, textarea, select, [contenteditable='true']";

// App-wide behaviours that make the PWA feel native. Mounted once in layout.
export function NativeFeel() {
  useEffect(() => {
    const vibrates = canVibrate();
    const ios = /iPhone|iPad|iPod/.test(navigator.userAgent) ||
      (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
    const stopTicks = ios ? startIosTicks() : undefined;
    let hold: ReturnType<typeof trackTouchHold> | undefined;
    let holdTicked = false;
    const down = (e: PointerEvent) => {
      if (e.pointerType !== "touch" || !e.isPrimary) return;
      const target = e.target as Element | null;
      if (!target?.closest || target.closest(SKIP)) return;
      // The message menu handles its own haptic. Reactions are separate controls.
      if (target.closest(".bubble") && !target.closest(".reactions")) return;
      const el = target.closest(PRESSABLE);
      if (!el || el.matches(":disabled, [aria-disabled='true']")) return;
      // Tabs and switches tick once when they activate. The hold tick would
      // add a second vibration before the release on Android.
      if (el.closest(".tg-tab, [role='switch']")) return;
      holdTicked = false;
      hold?.cancel();
      hold = trackTouchHold(e, () => {
        if (el.isConnected && !el.matches(":disabled, [aria-disabled='true']")) {
          holdTicked = true;
          haptic();
        }
      });
    };

    // Android / Vibration API: a light tick on every tap of a pressable
    // control, matching the kit's tab-bar feedback. iOS uses the native tick
    // overlay above instead, so nothing double-fires there.
    const tap = (event: MouseEvent) => {
      if (event.detail === 0) return; // keyboard activation
      if (holdTicked) {
        holdTicked = false;
        return; // the hold already ticked
      }
      const target = event.target as Element | null;
      if (!target?.closest || target.closest(SKIP)) return;
      if (target.closest(".click-away, a[href], .ios-tick")) return;
      const el = target.closest(PRESSABLE);
      if (!el || el.matches(":disabled, [aria-disabled='true']")) return;
      haptic();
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
      if (Math.hypot(t.clientX - tx, t.clientY - ty) > HOLD_SLOP) {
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
    if (vibrates) {
      document.addEventListener("pointerdown", down, { passive: true });
      document.addEventListener("click", tap);
    }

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
      hold?.cancel();
      stopTicks?.();
      window.clearTimeout(settle);
      window.removeEventListener("orientationchange", measureTop);
      window.removeEventListener("resize", measureTop);
      document.removeEventListener("pointerdown", down);
      document.removeEventListener("click", tap);
      document.removeEventListener("touchstart", touchStart);
      document.removeEventListener("touchmove", touchMove);
      document.removeEventListener("touchend", touchEnd);
      document.removeEventListener("touchcancel", touchEnd);
      window.clearTimeout(pressDelay);
      window.clearTimeout(release);
      root.classList.remove("tract-panning");
    };
  }, []);
  return null;
}
