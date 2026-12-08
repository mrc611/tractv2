"use client";

import { useEffect, useRef } from "react";

/* On-screen keyboard tracking for the mobile / installed-PWA layout.
 *
 * iOS never resizes the layout viewport for the keyboard: it shrinks only the
 * visual viewport and scrolls the (overflow:hidden) page to reveal the focused
 * field, which pushes the header off screen and leaves a gap. We mirror the
 * visual viewport height into `--app-height` on <html>, flag
 * `data-keyboard="open"` while it is up, and undo any layout-viewport scroll.
 * Android Chrome reports the same values, so the same path works there.
 * Desktop / browsers without visualViewport are left untouched. */

const OPEN_THRESHOLD = 120; // px of hidden viewport that counts as "keyboard"

type Listener = (open: boolean) => void;
const listeners = new Set<Listener>();
let started = false;

function start() {
  if (started || typeof window === "undefined") return;
  const vv = window.visualViewport;
  if (!vv) return;
  started = true;
  const root = document.documentElement;
  let frame = 0;
  let wasOpen = false;
  let lastHeight = -1;
  let lastTop = -1;
  // Height of the visible area with no keyboard. iOS 26 standalone may shrink
  // innerHeight along with the keyboard, so innerHeight alone cannot tell.
  let baseline = 0;

  const update = () => {
    frame = 0;
    const height = Math.round(vv.height);
    const editing = isEditable(document.activeElement);
    if (!editing || vv.height > baseline) baseline = vv.height;
    const hidden = Math.max(window.innerHeight, baseline) - vv.height;
    const open = editing && hidden > OPEN_THRESHOLD;
    // iOS scrolls the layout viewport to bring the input into view; the app is
    // a fixed-height shell, so pin it back to the top.
    if (window.scrollY !== 0 || window.scrollX !== 0) window.scrollTo(0, 0);
    if (document.scrollingElement && document.scrollingElement.scrollTop)
      document.scrollingElement.scrollTop = 0;
    // iOS often leaves the visual viewport scrolled down (offsetTop > 0)
    // even after the page scroll is reset, so the shell must follow it or the
    // composer ends up hidden behind the keyboard.
    const top = Math.max(0, Math.round(vv.offsetTop));
    if (open) {
      if (height !== lastHeight) {
        root.style.setProperty("--app-height", height + "px");
        lastHeight = height;
      }
      if (top !== lastTop) {
        root.style.setProperty("--app-top", top + "px");
        lastTop = top;
      }
    } else if (lastHeight !== -1 || lastTop !== -1) {
      root.style.removeProperty("--app-height");
      root.style.removeProperty("--app-top");
      lastHeight = -1;
      lastTop = -1;
    }
    if (open !== wasOpen) {
      wasOpen = open;
      if (open) root.dataset.keyboard = "open";
      else delete root.dataset.keyboard;
    }
    listeners.forEach((listener) => listener(open));
  };
  const schedule = () => {
    if (!frame) frame = requestAnimationFrame(update);
  };
  vv.addEventListener("resize", schedule);
  vv.addEventListener("scroll", schedule);
  window.addEventListener("scroll", schedule, { passive: true });
  document.addEventListener("focusin", schedule);
  // Blur happens before the keyboard animates away; re-check once it is gone.
  document.addEventListener("focusout", () => {
    schedule();
    window.setTimeout(schedule, 350);
  });
  schedule();
}

function isEditable(element: Element | null) {
  if (!element) return false;
  if (element instanceof HTMLTextAreaElement) return !element.readOnly;
  if (element instanceof HTMLInputElement)
    return !/^(button|checkbox|radio|range|color|file|submit|reset|image|hidden)$/.test(
      element.type,
    );
  return (element as HTMLElement).isContentEditable === true;
}

/** Starts keyboard tracking (once, app-wide) and calls `onChange` on every
 * visual-viewport change while mounted, with whether the keyboard is open. */
export function useKeyboard(onChange?: Listener) {
  const ref = useRef(onChange);
  useEffect(() => {
    ref.current = onChange;
  });
  useEffect(() => {
    start();
    const listener: Listener = (open) => ref.current?.(open);
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  }, []);
}
