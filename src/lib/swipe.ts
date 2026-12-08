// The finger drives the panels and indicator together. At release, their
// compositor animations start on the same timeline tick.
const IOS_EASE = "cubic-bezier(0.32, 0.72, 0, 1)";
const SLOP = 10;
const FLICK_MAX_AGE = 80;
const EDITABLE = "input, textarea, select, [contenteditable]:not([contenteditable='false'])";

type Direction = -1 | 1;
type Destination = { underlay?: HTMLElement; commit: () => void };
type Indicator = { element: HTMLElement; index: number };
type Gesture = {
  id: number;
  x: number;
  y: number;
  lastX: number;
  lastAt: number;
  velocity: number;
  width: number;
  motion: boolean;
  direction: Direction | 0;
  destination?: Destination;
  offset: number;
  captured: boolean;
  painted: boolean;
};

export function swipeMotionEnabled(element: HTMLElement) {
  return (
    !element.closest(".no-motion") &&
    !window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

const translateX = (x: number, unit = "px") => `translate3d(${x}${unit}, 0, 0)`;

function animateTransform(element: HTMLElement, from: string, to: string, duration: number) {
  return element.animate(
    [{ transform: from }, { transform: to }],
    { duration, easing: IOS_EASE, fill: "forwards" },
  );
}

export function animateX(element: HTMLElement, from: number, to: number, duration: number) {
  return animateTransform(element, translateX(from), translateX(to), duration);
}

// Some browsers dispatch a click after a drag. Catch it even if the swipe
// has already swapped the panels, and let the next deliberate press through.
function suppressSwipeClick(pointerId: number) {
  const controller = new AbortController();
  const options = { capture: true, signal: controller.signal };
  let timeout = 0;
  const clear = () => {
    window.clearTimeout(timeout);
    controller.abort();
  };
  const released = (event: PointerEvent) => {
    if (event.pointerId === pointerId) timeout = window.setTimeout(clear, 350);
  };
  window.addEventListener("pointerup", released, options);
  window.addEventListener("pointercancel", released, options);
  window.addEventListener("pointerdown", (event) => {
    if (event.isPrimary) clear();
  }, options);
  window.addEventListener("blur", clear, options);
  window.addEventListener("click", (event) => {
    if (!event.detail) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    clear();
  }, options);
}

export function bindHorizontalSwipe(
  element: HTMLElement,
  {
    destination,
    canStart,
    animate = true,
    indicator,
  }: {
    destination: (direction: Direction) => Destination | undefined;
    canStart?: (event: PointerEvent) => boolean;
    animate?: boolean;
    indicator?: Indicator;
  },
) {
  let gesture: Gesture | undefined;
  let frame = 0;
  let settling: Animation[] = [];
  let underlay: HTMLElement | undefined;
  let translated = false;

  const reveal = (next?: HTMLElement) => {
    if (underlay === next) return;
    if (underlay) {
      underlay.removeAttribute("data-swipe-reveal");
      underlay.style.transform = "";
    }
    next?.setAttribute("data-swipe-reveal", "");
    underlay = next;
  };
  const cancelSettling = () => {
    for (const animation of settling) {
      animation.onfinish = null;
      animation.cancel();
    }
    settling = [];
  };
  const reset = () => {
    cancelSettling();
    if (translated) {
      element.style.transform = "";
      if (indicator) indicator.element.style.transform = "";
    }
    translated = false;
    reveal();
  };
  const abort = () => {
    const pointerId = gesture?.id;
    gesture = undefined;
    cancelAnimationFrame(frame);
    frame = 0;
    if (pointerId !== undefined && element.hasPointerCapture(pointerId)) {
      element.releasePointerCapture(pointerId);
    }
    reset();
  };
  const tracks = (g: Gesture, offset: number) => {
    const transforms = [{ element, transform: translateX(offset) }];
    const next = g.destination?.underlay;
    if (next) {
      transforms.push({ element: next, transform: translateX(offset - g.direction * g.width) });
    }
    if (indicator) {
      const progress = indicator.index - offset / g.width;
      transforms.push({ element: indicator.element, transform: translateX(progress * 100, "%") });
    }
    return transforms;
  };
  const paint = (g: Gesture) => {
    reveal(g.destination?.underlay);
    for (const track of tracks(g, g.offset)) track.element.style.transform = track.transform;
    translated = true;
    g.painted = true;
  };
  const updateOffset = (g: Gesture, x: number) => {
    const dx = x - g.x;
    const direction = dx < 0 ? -1 : dx > 0 ? 1 : 0;
    if (direction !== g.direction) {
      g.direction = direction;
      g.destination = direction ? destination(direction) : undefined;
    }
    g.offset = g.destination ? Math.max(-g.width, Math.min(g.width, dx)) : 0;
  };
  const finish = (event: PointerEvent, cancelled: boolean) => {
    const g = gesture;
    if (!g) return;
    gesture = undefined;
    if (!g.width) return; // A tap or a native scroll, not a swipe.

    cancelAnimationFrame(frame);
    frame = 0;
    if (!cancelled) updateOffset(g, event.clientX);
    const velocity = event.timeStamp - g.lastAt <= FLICK_MAX_AGE ? g.velocity : 0;
    const flick = velocity * g.direction > 0.5 && Math.abs(g.offset) > 30;
    const commit = !cancelled && (Math.abs(g.offset) >= g.width * 0.3 || flick)
      ? g.destination?.commit
      : undefined;
    if (!g.motion) {
      commit?.();
      return;
    }

    // A gesture toward a missing neighbour never painted anything; leave the
    // surface and any native scrolling exactly as they were.
    if (!g.painted && !g.destination) return;
    paint(g);
    const to = commit ? g.direction * g.width : 0;
    if (to === g.offset) {
      if (commit) commit();
      else reset();
      return;
    }
    const duration = commit
      ? Math.min(260, Math.max(160, Math.abs(to - g.offset) / Math.max(Math.abs(velocity), 1.4)))
      : 200;
    const from = tracks(g, g.offset);
    const startTime = document.timeline.currentTime;
    settling = tracks(g, to).map((track, index) => {
      const animation = animateTransform(track.element, from[index].transform, track.transform, duration);
      if (startTime !== null) animation.startTime = startTime;
      return animation;
    });
    // On commit, keep the surface off-screen until React activates the new
    // panel. The layout-effect cleanup then removes the transform and underlay.
    settling[0].onfinish = commit ?? reset;
  };
  const down = (event: PointerEvent) => {
    if (event.pointerType !== "touch" || !event.isPrimary) return;
    const target = event.target;
    if (canStart && !canStart(event)) return;
    if (target instanceof Element && target.closest(EDITABLE) && !target.closest(".ios-tick")) return;
    gesture = {
      id: event.pointerId,
      x: event.clientX,
      y: event.clientY,
      lastX: event.clientX,
      lastAt: event.timeStamp,
      velocity: 0,
      width: 0,
      motion: false,
      direction: 0,
      offset: 0,
      captured: false,
      painted: false,
    };
  };
  const move = (event: PointerEvent) => {
    const g = gesture;
    if (!g || event.pointerId !== g.id) return;
    if (!g.width) {
      const x = Math.abs(event.clientX - g.x);
      const y = Math.abs(event.clientY - g.y);
      if (y > SLOP && x <= y * 1.3) {
        gesture = undefined;
        return;
      }
      if (x <= SLOP || x <= y * 1.3) return;
      g.width = element.clientWidth;
      if (!g.width) return;
      g.motion = animate && swipeMotionEnabled(element);
      if (settling.length) {
        // Pick up a settling swipe from its current onscreen position.
        const transform = getComputedStyle(element).transform;
        if (g.motion && transform !== "none") {
          g.x -= new DOMMatrixReadOnly(transform).m41;
          g.painted = true;
          cancelSettling();
        } else {
          reset();
        }
      }
      suppressSwipeClick(event.pointerId);
    }
    updateOffset(g, event.clientX);
    if (event.clientX !== g.lastX && event.timeStamp > g.lastAt) {
      g.velocity = (event.clientX - g.lastX) / (event.timeStamp - g.lastAt);
      g.lastX = event.clientX;
      g.lastAt = event.timeStamp;
    }
    // Capture and paint only once there is somewhere to go. A drag past the
    // first/last tab can still reverse into a valid neighbour later.
    if ((g.destination || g.painted) && !g.captured) {
      g.captured = true;
      try {
        element.setPointerCapture(event.pointerId);
      } catch {
        // The global release listeners also cover a lost contact.
      }
    }
    if (g.motion && (g.destination || g.painted) && !frame) {
      frame = requestAnimationFrame(() => {
        frame = 0;
        paint(g);
      });
    }
  };
  const up = (event: PointerEvent) => {
    if (event.pointerId === gesture?.id) finish(event, false);
  };
  const cancel = (event: PointerEvent) => {
    if (event.pointerId === gesture?.id) finish(event, true);
  };
  const lostCapture = (event: PointerEvent) => {
    // Moving implicit capture from a child to this panel isn't cancellation.
    if (event.target === element) cancel(event);
  };
  // A second finger may land on the revealed underlay, outside this panel,
  // so element listeners never see it. Any extra touch cancels the swipe
  // instead of letting the first finger's release commit it.
  const outsideDown = (event: PointerEvent) => {
    if (event.pointerType === "touch" && gesture && event.pointerId !== gesture.id) {
      finish(event, true);
    }
    // A deliberate press outside the moving panel (e.g. on the tab bar)
    // takes priority over an animation that has yet to select its destination.
    if (settling.length && event.isPrimary && event.target instanceof Node && !element.contains(event.target)) {
      reset();
    }
  };

  window.addEventListener("pointerdown", outsideDown, { passive: true, capture: true });
  window.addEventListener("pointerup", up, { passive: true, capture: true });
  window.addEventListener("pointercancel", cancel, { passive: true, capture: true });
  window.addEventListener("blur", abort);
  element.addEventListener("pointerdown", down, { passive: true });
  element.addEventListener("pointermove", move, { passive: true });
  element.addEventListener("lostpointercapture", lostCapture);
  return () => {
    window.removeEventListener("pointerdown", outsideDown, { capture: true });
    window.removeEventListener("pointerup", up, { capture: true });
    window.removeEventListener("pointercancel", cancel, { capture: true });
    window.removeEventListener("blur", abort);
    element.removeEventListener("pointerdown", down);
    element.removeEventListener("pointermove", move);
    element.removeEventListener("lostpointercapture", lostCapture);
    abort();
  };
}
