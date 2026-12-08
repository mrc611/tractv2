"use client";

import { useEffect, type RefObject } from "react";

// iOS-style bottom sheet: pull it down to dismiss. Starts only when the sheet
// is scrolled to the top (otherwise the finger scrolls the content), follows
// the finger with rubber-banding upwards, and either springs back or slides
// out depending on distance and flick velocity.
export function useSheetDrag(
  ref: RefObject<HTMLElement | null>,
  onDismiss: () => void,
  enabled = true,
) {
  useEffect(() => {
    const el = ref.current;
    if (!el || !enabled) return;
    let startY = 0,
      lastY = 0,
      lastT = 0,
      v = 0,
      dy = 0,
      dragging = false,
      armed = false;

    const set = (y: number, animate: boolean) => {
      el.style.transition = animate
        ? "transform 0.28s cubic-bezier(0.32, 0.72, 0, 1)"
        : "none";
      el.style.transform = y ? `translateY(${y}px)` : "";
    };
    const start = (e: TouchEvent) => {
      if (e.touches.length !== 1) return;
      armed = el.scrollTop <= 0;
      dragging = false;
      startY = lastY = e.touches[0].clientY;
      lastT = performance.now();
      dy = v = 0;
    };
    const move = (e: TouchEvent) => {
      if (!armed) return;
      const y = e.touches[0]?.clientY ?? lastY;
      const raw = y - startY;
      if (!dragging) {
        if (raw < 6) {
          if (raw < -6) armed = false; // scrolling content up
          return;
        }
        dragging = true;
      }
      e.preventDefault();
      const now = performance.now();
      if (now > lastT) v = (y - lastY) / (now - lastT);
      lastY = y;
      lastT = now;
      dy = raw > 0 ? raw : -Math.sqrt(-raw) * 2; // rubber band upwards
      set(dy, false);
    };
    const end = () => {
      if (!dragging) return;
      dragging = armed = false;
      const h = el.getBoundingClientRect().height || 400;
      if (dy > h * 0.3 || (v > 0.6 && dy > 24)) {
        set(h + 40, true);
        window.setTimeout(onDismiss, 220);
      } else {
        set(0, true);
      }
    };
    el.addEventListener("touchstart", start, { passive: true });
    el.addEventListener("touchmove", move, { passive: false });
    el.addEventListener("touchend", end);
    el.addEventListener("touchcancel", end);
    return () => {
      el.removeEventListener("touchstart", start);
      el.removeEventListener("touchmove", move);
      el.removeEventListener("touchend", end);
      el.removeEventListener("touchcancel", end);
    };
  }, [ref, onDismiss, enabled]);
}
