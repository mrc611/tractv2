// iPhone haptics on iOS 26.5+.
//
// Since WebKit bug 309082 the system tick of <input type="checkbox" switch>
// plays only when a REAL tap toggles the switch; scripted clicks are silent.
// iOS also picks the tap target when the finger lands, so the switch must
// already be there before the touch. Every tick-able element therefore gets
// a permanent transparent <label> over it that wraps a hidden switch: a real
// tap on the label toggles the switch (tick) and the click carries on to the
// element as usual.
//
//  - "tap":  tick on every tap (tab bar, switches, menu actions, reactions).
//  - "hold": allow the switch's tick on a stationary hold's release if iOS
//            dispatches a real click. Forward taps to the bubble content.

import { HOLD_MS, HOLD_SLOP } from "./hold";
type Mode = "tap" | "hold";

const attached = new WeakSet<Element>();

function attach(host: HTMLElement, mode: Mode) {
  if (attached.has(host)) return;
  attached.add(host);
  if (getComputedStyle(host).position === "static")
    host.style.position = "relative";

  const label = document.createElement("label");
  label.className = "ios-tick";
  label.setAttribute("aria-hidden", "true");
  const input = document.createElement("input");
  input.type = "checkbox";
  input.setAttribute("switch", "");
  input.tabIndex = -1;
  label.appendChild(input);

  let hold: { x: number; y: number; time: number } | undefined;
  if (mode === "hold") {
    label.addEventListener("pointerdown", (event) => {
      hold = event.pointerType === "touch" && event.isPrimary
        ? { x: event.clientX, y: event.clientY, time: event.timeStamp }
        : undefined;
    });
    label.addEventListener("pointermove", (event) => {
      if (hold && Math.hypot(event.clientX - hold.x, event.clientY - hold.y) > HOLD_SLOP) hold = undefined;
    });
    label.addEventListener("pointercancel", () => { hold = undefined; });
  }
  // The label's activation clicks the switch; that second click must not
  // reach the host (it would run its onClick twice).
  input.addEventListener("click", (e) => e.stopPropagation());
  input.addEventListener("focus", () => input.blur());

  label.addEventListener("click", (e) => {
    // A disabled key must stay silent: cancelling the label's default also
    // stops the hidden switch from toggling and ticking.
    if (host.matches(":disabled, [aria-disabled='true']")) {
      e.preventDefault();
      e.stopPropagation();
      return;
    }
    if (mode === "tap") return; // tick + let the click bubble to the host
    e.stopPropagation();
    const held = hold && e.isTrusted && e.timeStamp - hold.time >= HOLD_MS;
    hold = undefined;
    if (held) return;
    // Short tap on a bubble: no tick; hand the tap to what is underneath.
    e.preventDefault();
    const under = document
      .elementsFromPoint(e.clientX, e.clientY)
      .find((el) => !label.contains(el) && el !== label) as HTMLElement | undefined;
    if (under && under !== host) under.click();
  });

  host.appendChild(label);
}

const RULES: [string, Mode][] = [
  ['.tg-tab, [role="switch"], .reaction-scroll button, .reaction-more, .message-actions button', "tap"],
  // Passcode screens: keys, delete, "forgot", and the setup rows. Without an
  // overlay the real tap never reaches a switch, so iOS 26.5+ stays silent.
  [".tg-passcode-lock button, .tg-passcode-settings button", "tap"],
  [".bubble.text, .bubble.photo", "hold"],
  // The kit's rule: every button gives a light tick, like the tab bar. Attached
  // after the bubble overlay so controls inside a message sit above it.
  ["button:not(.click-away), [role='button']", "tap"],
];

/** Start attaching tick overlays (iPhone only). Returns a stop function. */
export function startIosTicks() {
  const scan = (root: ParentNode) => {
    for (const [selector, mode] of RULES)
      root.querySelectorAll<HTMLElement>(selector).forEach((el) => attach(el, mode));
  };
  scan(document);
  let frame = 0;
  const observer = new MutationObserver(() => {
    if (frame) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      scan(document);
    });
  });
  observer.observe(document.body, { childList: true, subtree: true });
  return () => {
    observer.disconnect();
    cancelAnimationFrame(frame);
  };
}
