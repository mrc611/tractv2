// On browsers with the Vibration API, this also works from the hold timer.
// Older iOS versions can tick on a programmatic switch toggle during a user
// activation. iOS 26.5+ requires a trusted event (see ios-tick.ts).

export const canVibrate = () =>
  typeof navigator !== "undefined" && typeof navigator.vibrate === "function";

function iosTick() {
  const label = document.createElement("label");
  label.ariaHidden = "true";
  // Rendered (not display:none) but invisible: iOS 26 skips the haptic for
  // switches that have no box.
  label.style.cssText =
    "position:fixed;left:0;top:0;width:1px;height:1px;opacity:0.01;overflow:hidden;pointer-events:none;z-index:-1";
  const input = document.createElement("input");
  input.type = "checkbox";
  input.setAttribute("switch", "");
  label.appendChild(input);
  document.body.appendChild(label);
  label.click();
  window.setTimeout(() => label.remove(), 400);
}

/**
 * A single tick for a tap on a control covered by the iOS tick overlay
 * (lib/ios-tick.ts). On iPhone the overlay already ticks the real tap, so
 * vibrating there as well would tick twice on older iOS versions. Elsewhere
 * the Vibration API is the only feedback.
 */
export function tapHaptic() {
  if (canVibrate()) haptic();
}

/** Duration in ms or a vibrate pattern. Older iOS versions may play one tick. */
let lastHapticAt = 0;
export function haptic(pattern: number | number[] = 12) {
  if (typeof window === "undefined") return;
  // A tap can reach both the global handler and the control's own onClick.
  // Collapse such near-simultaneous calls into one tick.
  const now = Date.now();
  if (now - lastHapticAt < 45) return;
  lastHapticAt = now;
  try {
    if (canVibrate()) {
      navigator.vibrate(pattern);
      return;
    }
    if (pattern === 0 || (Array.isArray(pattern) && !pattern.length)) return;
    iosTick();
  } catch {
    /* Haptics are decorative. */
  }
}

export function stopHaptic() {
  try {
    if (canVibrate()) navigator.vibrate(0);
  } catch {
    /* Nothing to stop. */
  }
}

// A steady light buzz while the finger holds a drag (the pull-to-expand
// header, for example). The Vibration API has no "vibrate until stopped"
// call, so a short tick is re-issued before the previous one runs out.
// On iPhone the switch tick stands in, one per interval.
let holdTimer: number | undefined;
let holdTick = 0;
export function startHapticHold() {
  if (typeof window === "undefined" || holdTimer !== undefined) return;
  const tick = () => {
    holdTick += 1;
    try {
      if (canVibrate()) {
        navigator.vibrate(90);
      } else if (holdTick % 2 === 1) {
        iosTick();
      }
    } catch {
      /* Haptics are decorative. */
    }
  };
  holdTick = 0;
  tick();
  holdTimer = window.setInterval(tick, 60);
}

export function stopHapticHold() {
  if (typeof window === "undefined") return;
  if (holdTimer !== undefined) {
    window.clearInterval(holdTimer);
    holdTimer = undefined;
  }
  stopHaptic();
}
