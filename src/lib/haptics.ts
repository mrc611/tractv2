// Tactile feedback that also works on iOS.
//
// Safari has no navigator.vibrate. Since iOS 17.4/18 a native
// <input type="checkbox" switch> plays the system "selection" haptic when it
// is toggled through its <label>, so a hidden switch is clicked instead.
// iOS only honours it close to a user gesture; elsewhere it silently no-ops.

let toggle: HTMLLabelElement | null = null;

function iosSwitch() {
  if (toggle?.isConnected) return toggle;
  const label = document.createElement("label");
  label.setAttribute("aria-hidden", "true");
  label.style.cssText =
    "position:fixed;left:-9999px;top:0;width:1px;height:1px;overflow:hidden;opacity:0;pointer-events:none";
  const input = document.createElement("input");
  input.type = "checkbox";
  input.setAttribute("switch", "");
  input.tabIndex = -1;
  label.appendChild(input);
  document.body.appendChild(label);
  toggle = label;
  return label;
}

/** Duration in ms or a vibrate pattern. iOS plays one short tick per call. */
export function haptic(pattern: number | number[] = 12) {
  if (typeof window === "undefined") return;
  try {
    if (typeof navigator.vibrate === "function") {
      navigator.vibrate(pattern);
      return;
    }
    if (pattern === 0 || (Array.isArray(pattern) && !pattern.length)) return;
    iosSwitch().click();
  } catch {
    /* Haptics are decorative. */
  }
}

export function stopHaptic() {
  try {
    if (typeof navigator.vibrate === "function") navigator.vibrate(0);
  } catch {
    /* Nothing to stop. */
  }
}
