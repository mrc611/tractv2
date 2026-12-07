"use client";
import { useEffect, useRef } from "react";

// A tiny screen stack backed by the History API. Every full-screen surface
// registers here, so the browser/OS back gesture closes the top screen and
// nested screens unwind in order.
type Entry = { token: string; close: () => void };
const stack: Entry[] = [];
let suppress = false;

if (typeof window !== "undefined") {
  window.addEventListener("popstate", () => {
    if (suppress) {
      suppress = false;
      return;
    }
    const top = stack.pop();
    top?.close();
  });
}

export function useScreenHistory(open: boolean, close: () => void) {
  const closeRef = useRef(close);
  useEffect(() => {
    closeRef.current = close;
  }, [close]);
  useEffect(() => {
    if (!open || typeof window === "undefined") return;
    const token =
      typeof crypto !== "undefined" && "randomUUID" in crypto
        ? crypto.randomUUID()
        : String(Date.now()) + Math.random();
    stack.push({ token, close: () => closeRef.current() });
    window.history.pushState(
      { ...(window.history.state || {}), tractScreen: token },
      "",
    );
    return () => {
      const index = stack.findIndex((entry) => entry.token === token);
      if (index < 0) return;
      stack.splice(index, 1);
      if (window.history.state?.tractScreen === token) {
        suppress = true;
        window.history.back();
      }
    };
  }, [open]);
}
