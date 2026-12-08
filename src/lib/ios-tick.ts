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
//  - "hold": tick only when the press was a long press (message bubbles); a
//            short tap is cancelled on the switch (no tick) and re-delivered
//            to whatever sits under the finger (photo, reaction, link…).

const HOLD_MS = 400;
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

  let downAt = 0;
  label.addEventListener("pointerdown", () => {
    downAt = performance.now();
  });
  // The label's activation clicks the switch; that second click must not
  // reach the host (it would run its onClick twice).
  input.addEventListener("click", (e) => e.stopPropagation());
  input.addEventListener("focus", () => input.blur());

  label.addEventListener("click", (e) => {
    if (mode === "tap") return; // tick + let the click bubble to the host
    e.stopPropagation();
    if (performance.now() - downAt >= HOLD_MS) return; // long press: tick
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
  [".bubble.text, .bubble.photo", "hold"],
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
