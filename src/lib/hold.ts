export const HOLD_MS = 420;
export const HOLD_SLOP = 8;

export function trackTouchHold(pointer: PointerEvent, onHold: () => void) {
  const { pointerId, clientX, clientY } = pointer;
  const controller = new AbortController();
  const { signal } = controller;
  const options = { capture: true, passive: true, signal };
  const cancel = () => {
    window.clearTimeout(timer);
    controller.abort();
  };
  const timer = window.setTimeout(() => {
    cancel();
    onHold();
  }, HOLD_MS);

  const end = (event: PointerEvent) => {
    if (event.pointerId === pointerId) cancel();
  };
  window.addEventListener("pointerup", end, options);
  window.addEventListener("pointercancel", end, options);
  window.addEventListener("pointermove", (event) => {
    if (event.pointerId === pointerId &&
      Math.hypot(event.clientX - clientX, event.clientY - clientY) > HOLD_SLOP) cancel();
  }, options);
  window.addEventListener("pointerdown", (event) => {
    if (event.pointerType === "touch" && event.pointerId !== pointerId) cancel();
  }, options);
  window.addEventListener("scroll", cancel, options);
  window.addEventListener("blur", cancel, options);

  return { cancel, signal };
}
