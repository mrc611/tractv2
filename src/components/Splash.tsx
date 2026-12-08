"use client";

import { useEffect, useState } from "react";

const MIN_MS = 900; // let the mark finish drawing
const MAX_MS = 3000; // never hold the user hostage on a slow network

// Animated launch screen for the installed PWA. The markup is server-rendered
// and animated with CSS only, so it starts before React hydrates; it is only
// visible in standalone mode (see .tract-splash in globals.css). It hides once
// the app dispatches "tract:ready", or after MAX_MS.
export function Splash() {
  const [state, setState] = useState<"show" | "leave" | "gone">("show");

  useEffect(() => {
    const standalone =
      window.matchMedia("(display-mode: standalone)").matches ||
      (navigator as Navigator & { standalone?: boolean }).standalone === true;
    // Only cold starts: soft reloads within the same session skip it.
    let seen = false;
    try {
      seen = sessionStorage.getItem("tract-splash") === "1";
      sessionStorage.setItem("tract-splash", "1");
    } catch {
      /* ignore */
    }
    if (!standalone || seen) {
      // CSS already hides it outside standalone; just drop the markup.
      const drop = window.setTimeout(() => setState("gone"), 0);
      return () => window.clearTimeout(drop);
    }
    let done = false;
    const leave = () => {
      if (done) return;
      done = true;
      const wait = Math.max(0, MIN_MS - performance.now());
      window.setTimeout(() => {
        setState("leave");
        window.setTimeout(() => setState("gone"), 450);
      }, wait);
    };
    const cap = window.setTimeout(leave, Math.max(0, MAX_MS - performance.now()));
    window.addEventListener("tract:ready", leave, { once: true });
    if (document.documentElement.dataset.tractReady === "1") leave();
    return () => {
      window.clearTimeout(cap);
      window.removeEventListener("tract:ready", leave);
    };
  }, []);

  if (state === "gone") return null;
  return (
    <div
      className={`tract-splash${state === "leave" ? " leave" : ""}`}
      aria-hidden="true"
    >
      <svg viewBox="0 0 512 512" className="tract-splash-mark">
        <defs>
          <clipPath id="tract-splash-clip">
            <path d="M256 0C40 0 0 40 0 256s40 256 256 256 256-40 256-256S472 0 256 0Z" />
          </clipPath>
        </defs>
        <g clipPath="url(#tract-splash-clip)">
          <rect className="tract-splash-tile" width="512" height="512" />
          <path
            className="tract-splash-stroke tract-splash-stem"
            d="M127-50V380Q127 465 212 465H262"
            pathLength={1}
          />
          <path
            className="tract-splash-stroke tract-splash-bar"
            d="M-50 186H364"
            pathLength={1}
          />
        </g>
      </svg>
    </div>
  );
}

/** Call once the first real screen is on display. */
export function markAppReady() {
  if (typeof window === "undefined") return;
  document.documentElement.dataset.tractReady = "1";
  window.dispatchEvent(new Event("tract:ready"));
}
