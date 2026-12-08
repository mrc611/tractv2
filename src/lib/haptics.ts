// Tactile feedback that also works on iOS.
//
// Safari has no navigator.vibrate. Since iOS 18 toggling a native
// <input type="checkbox" switch> through its <label> plays the system
// selection haptic. WebKit only does that while handling a user activation
// (touchend / pointerup / click) — not from touchstart or a timer — so on iOS
// long-press feedback is played on release (see NativeFeel.tsx).

export const canVibrate = () =>
  typeof navigator !== "undefined" && typeof navigator.vibrate === "function";

function iosTick() {
  const label = document.createElement("label");
  label.ariaHidden = "true";
  label.style.display = "none";
  const input = document.createElement("input");
  input.type = "checkbox";
  input.setAttribute("switch", "");
  label.appendChild(input);
  document.head.appendChild(label);
  label.click();
  label.remove();
}

/** Duration in ms or a vibrate pattern. iOS plays one short tick per call. */
export function haptic(pattern: number | number[] = 12) {
  if (typeof window === "undefined") return;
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
