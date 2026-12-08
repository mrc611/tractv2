// iPhone haptics on iOS 26.5+.
//
// Since WebKit bug 309082 the system tick of <input type="checkbox" switch>
// only plays when a REAL finger toggles the switch (a scripted label.click()
// is untrusted and silent). So a transparent <label> wrapping a hidden switch
// is slipped under the finger while it is still down: when it lifts, iOS
// hit-tests the tap onto the label, the switch toggles for real and plays the
// tick. The tap is then forwarded to the element that was actually touched.
//
// Touch and pointer events keep going to the original element (they are bound
// to the touchstart target), so swipes, long-press timers and scrolling are
// unaffected; only the compatibility mouse events and the click land on the
// overlay, and they are swallowed here.

const SIZE = 56;

let overlay: HTMLLabelElement | null = null;
let removeTimer: number | undefined;

function remove() {
  window.clearTimeout(removeTimer);
  removeTimer = undefined;
  overlay?.remove();
  overlay = null;
}

/**
 * Put a tick-overlay under the finger at (x, y). `forward` is the element the
 * click should reach afterwards (null: swallow the click, e.g. after a long
 * press whose action already ran).
 */
export function armTick(x: number, y: number, forward: HTMLElement | null) {
  remove();
  const label = document.createElement("label");
  label.setAttribute("aria-hidden", "true");
  label.style.cssText = `position:fixed;left:${x - SIZE / 2}px;top:${y - SIZE / 2}px;width:${SIZE}px;height:${SIZE}px;z-index:2147483647;opacity:0.011;overflow:hidden;-webkit-tap-highlight-color:transparent;`;
  const input = document.createElement("input");
  input.type = "checkbox";
  input.setAttribute("switch", "");
  input.tabIndex = -1;
  // Fill the label so wherever the finger lifts, the native switch is hit.
  input.style.cssText = "position:absolute;inset:0;width:100%;height:100%;margin:0;";
  label.appendChild(input);

  const focused = document.activeElement as HTMLElement | null;
  const swallow = (e: Event) => e.stopPropagation();
  // Pointer events must still bubble: NativeFeel ends its hold timer on them.
  for (const type of ["mousedown", "mouseup"])
    label.addEventListener(type, swallow);
  let done = false;
  label.addEventListener("click", (e) => {
    e.stopPropagation();
    // The finger usually hits the switch itself; a hit on the label is
    // followed by a second click on the switch. Act once either way.
    if (done) return;
    done = true;
    window.setTimeout(() => {
      remove();
      // Activating the label focuses the switch; give focus back (keeps the
      // keyboard up when a button is tapped while typing).
      if (focused && focused !== document.body && document.contains(focused))
        focused.focus({ preventScroll: true });
      forward?.click();
    }, 0);
  });
  document.body.appendChild(label);
  overlay = label;
}

/** The finger moved (scroll / swipe): no tap will follow. */
export function disarmTick() {
  remove();
}

/** Finger lifted: if no click lands within a moment, clean up. */
export function settleTick() {
  if (!overlay) return;
  window.clearTimeout(removeTimer);
  removeTimer = window.setTimeout(remove, 450);
}
