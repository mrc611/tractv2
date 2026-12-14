import {
  edgeSwipeOffset,
  projectedSwipeOffset,
  recordSwipeSample,
  swipeSpring,
  swipeVelocity,
  type SwipeSample,
} from "./swipe-motion";
import { swipeActionAt } from "./action-swipe";

// The finger drives the panels and indicator together. At release, their
// compositor animations start on the same timeline tick.
const IOS_EASE = "cubic-bezier(0.32, 0.72, 0, 1)";
const SLOP = 10;
const BACK_EDGE_WIDTH = 46;
const WEBKIT_EDGE_WIDTH = 20;
const EDITABLE = "input, textarea, select, [contenteditable]:not([contenteditable='false'])";

type Direction = -1 | 1;
type Destination = { underlay?: HTMLElement; commit: () => void };
type Indicator = { element: HTMLElement; index: number };
type Gesture = {
  id: number;
  x: number;
  y: number;
  samples: SwipeSample[];
  width: number;
  motion: boolean;
  direction: Direction | 0;
  destination?: Destination;
  rawOffset: number;
  offset: number;
  captured: boolean;
  paintedOffset?: number;
  pausedAt?: number;
  actionSwipe?: string;
  paintedLeader?: number;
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
    leftEdgeOnly = false,
    indicator,
    viewport,
  }: {
    destination: (direction: Direction) => Destination | undefined;
    canStart?: () => boolean;
    leftEdgeOnly?: boolean;
    indicator?: Indicator;
    viewport?: HTMLElement;
  },
) {
  const input = viewport ?? element;
  const ios = /iPhone|iPad|iPod/.test(navigator.userAgent) ||
    (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  let gesture: Gesture | undefined;
  let frame = 0;
  let settleFrame = 0;
  let settling: Animation[] = [];
  let draggingTabs: HTMLElement[] = [];
  let committed = false;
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
  // The resting active tab is React's `.tg-tab.active`, committed only at the
  // end of the swipe — which is why the highlight reads late and the state
  // update can freeze a frame at the very moment it appears. During a swipe we
  // flip that same class ourselves from the indicator's progress, so the icon
  // lights up the instant the lens crosses into the next tab. reset() (return
  // to origin) or the commit (React confirms the destination) hands it back.
  const tabElements = () => {
    const tabs = indicator?.element.closest<HTMLElement>(".tg-tabs");
    return tabs ? Array.from(tabs.querySelectorAll<HTMLElement>(".tg-tab")) : [];
  };
  const beginTabDrag = (g: Gesture) => {
    if (!indicator || draggingTabs.length) return;
    draggingTabs = tabElements();
    if (!draggingTabs.length) return;
    // The resting 0.18s color/background transition would lag every frame of
    // the drag; drive the highlight crisply and hand the transition back later.
    for (const tab of draggingTabs) tab.style.transition = "none";
    g.paintedLeader = indicator.index;
  };
  const paintLeader = (g: Gesture, offset = g.offset) => {
    if (!indicator || !g.width) return;
    if (!draggingTabs.length) beginTabDrag(g);
    if (!draggingTabs.length) return;
    const position = indicator.index - (g.destination ? offset / g.width : 0);
    const leader = Math.max(0, Math.min(draggingTabs.length - 1, Math.round(position)));
    if (leader === g.paintedLeader) return;
    g.paintedLeader = leader;
    for (let index = 0; index < draggingTabs.length; index += 1) {
      draggingTabs[index].classList.toggle("active", index === leader);
    }
  };
  const clearTabDrag = () => {
    if (!draggingTabs.length) return;
    for (const tab of draggingTabs) tab.style.transition = "";
    draggingTabs = [];
  };
  const restoreRestingActive = () => {
    if (!indicator) return;
    const tabs = tabElements();
    for (let index = 0; index < tabs.length; index += 1) {
      tabs[index].classList.toggle("active", index === indicator.index);
    }
  };
  const driveSettleLeader = (
    animation: Animation,
    g: Gesture,
    positions: number[],
    duration: number,
  ) => {
    // Keep the highlight under the lens while the release spring runs on the
    // compositor: read the animation clock, never layout or computed style.
    cancelAnimationFrame(settleFrame);
    const interval = duration / Math.max(1, positions.length - 1);
    const tick = () => {
      const state: string = animation.playState;
      if (state === "finished" || state === "idle" || state === "canceled") {
        settleFrame = 0;
        return;
      }
      const time = typeof animation.currentTime === "number" ? animation.currentTime : 0;
      const index = Math.min(positions.length - 1, Math.max(0, Math.round(time / interval)));
      paintLeader(g, positions[index]);
      settleFrame = requestAnimationFrame(tick);
    };
    settleFrame = requestAnimationFrame(tick);
  };
  const reset = () => {
    // Where the lens actually is, read once before the writes below drop the
    // inline transform. Without this the lens snapped to the resting index on
    // the same frame, which read as a sideways jerk.
    const lens = indicator?.element;
    let lensOffset = 0;
    let lensWidth = 0;
    if (lens && translated) {
      const transform = getComputedStyle(lens).transform;
      if (transform && transform !== "none") {
        lensOffset = new DOMMatrixReadOnly(transform).m41;
      }
      lensWidth = lens.offsetWidth;
    }
    cancelSettling();
    cancelAnimationFrame(settleFrame);
    settleFrame = 0;
    cancelAnimationFrame(frame);
    frame = 0;
    if (translated) {
      element.style.transform = "";
      if (lens) {
        lens.style.removeProperty("transform");
        if (lensWidth && !committed) {
          // The CSS transition that used to bring the lens home is gone (it
          // restarted on every frame the finger wrote); run the return on the
          // compositor instead, in the same frame the inline value is dropped.
          const target = indicator!.index * lensWidth;
          if (swipeMotionEnabled(lens) && Math.abs(lensOffset - target) > 0.5) {
            const home = animateX(lens, lensOffset, target, 200);
            home.onfinish = () => home.cancel();
          }
        }
        lens.style.transition = "";
      }
      // React commits the destination's `.tg-tab.active` on a real switch; only
      // the return-to-origin path has to restore the tab the gesture started on.
      if (!committed) restoreRestingActive();
    }
    clearTabDrag();
    translated = false;
    reveal();
  };
  const abort = () => {
    const pointerId = gesture?.id;
    gesture = undefined;
    cancelAnimationFrame(frame);
    frame = 0;
    if (pointerId !== undefined && input.hasPointerCapture(pointerId)) {
      input.releasePointerCapture(pointerId);
    }
    reset();
  };
  const resumeSettling = (g: Gesture) => {
    if (g.pausedAt === undefined) return;
    const now = document.timeline.currentTime;
    for (const animation of settling) {
      animation.play();
      if (typeof now === "number") animation.startTime = now - g.pausedAt;
    }
  };
  const tracks = (g: Gesture) => {
    const tracks = [{ element, transform: (offset: number) => translateX(offset) }];
    const next = g.destination?.underlay;
    if (next) {
      tracks.push({
        element: next,
        transform: (offset) => translateX(offset - g.direction * g.width),
      });
    }
    if (indicator) {
      tracks.push({
        element: indicator.element,
        transform: (offset) => {
          const progress = indicator.index - (g.destination ? offset / g.width : 0);
          return translateX(progress * 100, "%");
        },
      });
    }
    return tracks;
  };
  const paint = (g: Gesture, offset = g.offset) => {
    cancelAnimationFrame(settleFrame);
    settleFrame = 0;
    if (!translated && indicator) {
      indicator.element.getAnimations?.().find((animation) => animation.id === "tract-tab-tap")?.cancel();
      // CSS transitions would lag every frame that this gesture writes and
      // restart at release; the Web Animations spring drives the release.
      indicator.element.style.transition = "none";
    }
    reveal(g.destination?.underlay);
    for (const track of tracks(g)) track.element.style.transform = track.transform(offset);
    translated = true;
    g.paintedOffset = offset;
    paintLeader(g, offset);
  };
  const updateOffset = (g: Gesture, x: number) => {
    const dx = x - g.x;
    g.rawOffset = dx;
    const direction = dx < 0 ? -1 : dx > 0 ? 1 : 0;
    if (direction !== g.direction) {
      g.direction = direction;
      g.destination = direction ? destination(direction) : undefined;
    }
    g.offset = g.destination
      ? Math.max(-g.width, Math.min(g.width, dx))
      : viewport ? edgeSwipeOffset(dx, g.width) : 0;
  };
  const finish = (event: PointerEvent, cancelled: boolean) => {
    const g = gesture;
    if (!g) return;
    gesture = undefined;
    if (!g.width) {
      resumeSettling(g);
      return;
    }

    cancelAnimationFrame(frame);
    frame = 0;
    if (!cancelled) updateOffset(g, event.clientX);
    const velocity = cancelled ? 0 : swipeVelocity(g.samples, event.timeStamp);
    const projected = projectedSwipeOffset(g.offset, velocity) * g.direction;
    const commit = !cancelled && projected >= g.width / 2 ? g.destination?.commit : undefined;
    if (!g.motion) {
      if (commit) {
        committed = true;
        clearTabDrag();
        commit();
      }
      return;
    }

    if (!translated && g.offset === 0) return;
    // Start from the last presented position when a move and release arrive
    // together, without jumping over the frame that still had to be painted.
    const painted = g.paintedOffset;
    const from = painted !== undefined && (Math.sign(painted) === g.direction || painted === 0)
      ? painted
      : g.offset;
    paint(g, from);
    const to = commit ? g.direction * g.width : 0;
    if (to === from) {
      if (commit) {
        committed = true;
        clearTabDrag();
        commit();
      } else {
        reset();
      }
      return;
    }
    const initialVelocity = g.destination
      ? velocity
      : edgeSwipeOffset(g.rawOffset + velocity, g.width) - g.offset;
    const { positions, duration } = swipeSpring(from, to, initialVelocity);
    const startTime = document.timeline.currentTime;
    settling = tracks(g).map((track) => {
      const animation = track.element.animate(
        positions.map((position) => ({ transform: track.transform(position) })),
        { duration, fill: "forwards", easing: "linear" },
      );
      if (startTime !== null) animation.startTime = startTime;
      return animation;
    });
    // On commit, keep the surface off-screen until React activates the new
    // panel. The layout-effect cleanup then removes the transform and underlay.
    settling[0].onfinish = commit
      ? () => {
          committed = true;
          clearTabDrag();
          commit();
        }
      : reset;
    const indicatorAnimation = settling[settling.length - 1];
    if (indicator && translated && indicatorAnimation) {
      driveSettleLeader(indicatorAnimation, g, positions, duration);
    }
  };
  const acceptsTarget = (target: EventTarget | null) => {
    if (!(target instanceof Node) || (canStart && !canStart())) return false;
    const grabbingUnderlay = settling.length > 0 && target === viewport;
    if (!grabbingUnderlay && !element.contains(target)) return false;
    return !(target instanceof Element && target.closest(EDITABLE) && !target.closest(".ios-tick"));
  };
  const reserveBrowserEdge = (event: TouchEvent) => {
    if (!event.cancelable || event.touches.length !== 1) return;
    const { clientX } = event.touches[0];
    if (clientX > WEBKIT_EDGE_WIDTH && clientX < window.innerWidth - WEBKIT_EDGE_WIDTH) return;
    // Safari can start its history gesture despite touch-action. Claim only
    // this surface's edge before it does; pointer events still drive the swipe.
    if (acceptsTarget(event.target)) event.preventDefault();
  };
  const down = (event: PointerEvent) => {
    if (event.pointerType !== "touch" || !event.isPrimary) return;
    if (leftEdgeOnly && !settling.length && event.clientX >= BACK_EDGE_WIDTH) return;
    if (!acceptsTarget(event.target)) return;
    gesture = {
      id: event.pointerId,
      x: event.clientX,
      y: event.clientY,
      samples: [{ x: event.clientX, time: event.timeStamp }],
      width: 0,
      motion: false,
      direction: 0,
      rawOffset: 0,
      offset: 0,
      captured: false,
      actionSwipe: swipeActionAt(event.target, event.clientX)?.dataset.tgSwipe,
    };
    committed = false;
    if (settling.length) {
      const time = settling[0].currentTime;
      gesture.pausedAt = typeof time === "number" ? time : 0;
      for (const animation of settling) {
        animation.pause();
        animation.currentTime = gesture.pausedAt;
      }
      suppressSwipeClick(event.pointerId);
    }
  };
  const move = (event: PointerEvent) => {
    const g = gesture;
    if (!g || event.pointerId !== g.id) return;
    for (const sample of event.getCoalescedEvents?.() ?? []) {
      recordSwipeSample(g.samples, sample.clientX, sample.timeStamp);
    }
    recordSwipeSample(g.samples, event.clientX, event.timeStamp);
    if (!g.width) {
      const x = Math.abs(event.clientX - g.x);
      const y = Math.abs(event.clientY - g.y);
      if (y > SLOP && x <= y * 1.3) {
        resumeSettling(g);
        gesture = undefined;
        return;
      }
      if (x <= SLOP || x <= y * 1.3) return;
      if (g.actionSwipe && (event.clientX < g.x || g.actionSwipe === "open-row")) {
        resumeSettling(g);
        gesture = undefined;
        return;
      }
      g.width = element.clientWidth;
      if (!g.width) return;
      g.motion = swipeMotionEnabled(element);
      g.x += Math.sign(event.clientX - g.x) * SLOP;
      if (settling.length) {
        // Pick up a settling swipe from its current onscreen position.
        const transform = getComputedStyle(element).transform;
        if (g.motion && transform !== "none") {
          const offset = new DOMMatrixReadOnly(transform).m41;
          g.x -= offset;
          g.paintedOffset = offset;
          cancelSettling();
        } else {
          reset();
        }
      }
      if (g.pausedAt === undefined) suppressSwipeClick(event.pointerId);
    }
    updateOffset(g, event.clientX);
    if ((g.offset || translated) && !g.captured) {
      g.captured = true;
      try {
        input.setPointerCapture(event.pointerId);
      } catch {
        // The global release listeners also cover a lost contact.
      }
    }
    if (g.motion && (g.offset || translated) && !frame) {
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
    if (event.target === input) cancel(event);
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
    if (settling.length && event.isPrimary && event.target instanceof Node &&
        !element.contains(event.target) && !(event.pointerType === "touch" && event.target === viewport)) {
      reset();
    }
  };

  window.addEventListener("pointerdown", outsideDown, { passive: true, capture: true });
  window.addEventListener("pointerup", up, { passive: true, capture: true });
  window.addEventListener("pointercancel", cancel, { passive: true, capture: true });
  window.addEventListener("blur", abort);
  viewport?.setAttribute("data-swipe-viewport", "");
  if (ios) input.addEventListener("touchstart", reserveBrowserEdge, { passive: false });
  input.addEventListener("pointerdown", down, { passive: true });
  input.addEventListener("pointermove", move, { passive: true });
  input.addEventListener("lostpointercapture", lostCapture);
  return () => {
    window.removeEventListener("pointerdown", outsideDown, { capture: true });
    window.removeEventListener("pointerup", up, { capture: true });
    window.removeEventListener("pointercancel", cancel, { capture: true });
    window.removeEventListener("blur", abort);
    viewport?.removeAttribute("data-swipe-viewport");
    if (ios) input.removeEventListener("touchstart", reserveBrowserEdge);
    input.removeEventListener("pointerdown", down);
    input.removeEventListener("pointermove", move);
    input.removeEventListener("lostpointercapture", lostCapture);
    abort();
  };
}
