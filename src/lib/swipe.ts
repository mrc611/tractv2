// Tiny CSS-transition helpers for iOS-like swipes (no JS tween library):
// the browser compositor runs the animation, so it stays smooth even when
// React is busy rendering the next screen.

// iOS navigation curve: fast start, long soft landing.
export const IOS_EASE = "cubic-bezier(0.32, 0.72, 0, 1)";

/** Follow the finger: no transition, one transform write. */
export function dragX(element: HTMLElement, x: number) {
  element.style.transition = "none";
  element.style.transform = `translate3d(${x}px, 0, 0)`;
}

/** Animate to `x` and call `done` once (also if transitionend never fires). */
export function slideX(
  element: HTMLElement,
  x: number,
  ms: number,
  done?: () => void,
) {
  let finished = false;
  const finish = () => {
    if (finished) return;
    finished = true;
    element.removeEventListener("transitionend", onEnd);
    window.clearTimeout(timer);
    done?.();
  };
  const onEnd = (event: TransitionEvent) => {
    if (event.target === element && event.propertyName === "transform") finish();
  };
  element.addEventListener("transitionend", onEnd);
  const timer = window.setTimeout(finish, ms + 80);
  element.style.transition = `transform ${ms}ms ${IOS_EASE}`;
  element.style.transform = `translate3d(${x}px, 0, 0)`;
}

/** Drop inline transform/transition so the element is back to its CSS. */
export function resetX(element: HTMLElement) {
  element.style.transition = "";
  element.style.transform = "";
  element.style.willChange = "";
}

/** Duration that keeps the finger's speed (px/ms) on release. */
export function releaseMs(distance: number, velocity: number) {
  const speed = Math.max(Math.abs(velocity), 1.2);
  return Math.round(Math.min(340, Math.max(180, Math.abs(distance) / speed)));
}
