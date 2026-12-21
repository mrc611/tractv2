"use client";

import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
  type Ref,
  type RefObject,
  type UIEventHandler,
} from "react";
import {
  animate,
  LayoutGroup,
  motion,
  useMotionValue,
  useReducedMotion,
  useScroll,
  useSpring,
  useTransform,
  type MotionValue,
  type Timeline,
} from "framer-motion";
import { createPortal } from "react-dom";
import { X } from "lucide-react";
import { swipeActionAt } from "@/lib/action-swipe";
import {
  haptic,
  startHapticHold,
  stopHapticHold,
  tapHaptic,
} from "@/lib/haptics";
import { animateX, bindHorizontalSwipe, swipeMotionEnabled } from "@/lib/swipe";

export const TG_SPRING = { type: "spring", stiffness: 420, damping: 32, mass: 0.8 } as const;
// Collapsed avatar in the profile header; the expanded header fills the width.
const HERO_COLLAPSED = 104;
const HERO_RADIUS = HERO_COLLAPSED / 2;
// iOS-like spring for the circle-to-header morph. Damping is high enough that
// the full-width header never overshoots the scroll box horizontally.
const HERO_SPRING = { type: "spring", stiffness: 320, damping: 30, mass: 0.9 } as const;
const ROW_REVEAL = 92;
const ACTION_WIDTH = 104;
const ACTION_GAP = 8;
const MOBILE_VIEWPORT = "(max-width: 760px)";
export const isTGMobileViewport = () => window.matchMedia(MOBILE_VIEWPORT).matches;
const desktopSnapshot = () => false;
const subscribeMobile = (onChange: () => void) => {
  const query = window.matchMedia(MOBILE_VIEWPORT);
  query.addEventListener("change", onChange);
  return () => query.removeEventListener("change", onChange);
};

export function useTGMobileViewport() {
  return useSyncExternalStore(subscribeMobile, isTGMobileViewport, desktopSnapshot);
}

export function TGNavigationStack({
  surfaceRef,
  open,
  mobile,
  allowSwipe,
  onClose,
  children,
}: {
  surfaceRef: RefObject<HTMLElement | null>;
  open: boolean;
  mobile: boolean;
  allowSwipe: boolean;
  onClose: () => void;
  children: ReactNode;
}) {
  const entry = useRef<Animation | null>(null);

  useLayoutEffect(() => {
    const surface = surfaceRef.current;
    if (!surface || !open || !mobile || !swipeMotionEnabled(surface)) return;
    const animation = animateX(surface, surface.clientWidth, 0, 220);
    entry.current = animation;
    const clear = () => {
      animation.onfinish = null;
      animation.cancel();
      entry.current = null;
    };
    animation.onfinish = clear;
    return clear;
  }, [mobile, open, surfaceRef]);

  useLayoutEffect(() => {
    const surface = surfaceRef.current;
    if (!surface || !open || !mobile || !allowSwipe) return;
    return bindHorizontalSwipe(surface, {
      viewport: surface.parentElement ?? undefined,
      leftEdgeOnly: true,
      canStart: () => !entry.current,
      destination: (direction) =>
        direction === 1
          ? {
              commit: () => {
                haptic();
                onClose();
              },
            }
          : undefined,
    });
  }, [allowSwipe, mobile, onClose, open, surfaceRef]);

  return <>{children}</>;
}

function TGListHeading({
  title,
  action,
  scrollRef,
  largeTitle,
  leading,
  compactTitle,
}: {
  title: string;
  action: ReactNode;
  scrollRef: RefObject<HTMLDivElement | null>;
  largeTitle: boolean;
  leading?: ReactNode;
  compactTitle?: ReactNode;
}) {
  const { scrollY } = useScroll({ container: scrollRef });
  const reduce = useReducedMotion();
  const large = useTransform(scrollY, [0, 36], [1, 0]);
  const compact = useTransform(scrollY, [14, 44], [0, 1]);
  if (!largeTitle) {
    return (
      <div className="sidebar-heading tg-header-heading compact-only">
        {leading && <div className="heading-leading">{leading}</div>}
        <span className="tg-header-compact">{compactTitle ?? title}</span>
        <div className="heading-actions">{action}</div>
      </div>
    );
  }
  return (
    <div className="sidebar-heading tg-header-heading">
      <motion.h1 style={reduce ? undefined : { opacity: large }}>{title}</motion.h1>
      <motion.span
        aria-hidden="true"
        className="tg-header-compact"
        style={{ opacity: reduce ? 0 : compact }}
      >
        {title}
      </motion.span>
      <div className="heading-actions">{action}</div>
    </div>
  );
}

export function TGHeader({
  title,
  rightAction,
  scrollRef,
  largeTitle = true,
  className = "",
  leading,
  compactTitle,
  children,
}: {
  title?: string;
  rightAction?: ReactNode;
  scrollRef?: React.RefObject<HTMLDivElement | null>;
  largeTitle?: boolean;
  className?: string;
  leading?: ReactNode;
  compactTitle?: ReactNode;
  children: ReactNode;
}) {
  return (
    <header className={`tg-header ${className}`}>
      {title && scrollRef && (
        <TGListHeading
          title={title}
          action={rightAction}
          scrollRef={scrollRef}
          largeTitle={largeTitle}
          leading={leading}
          compactTitle={compactTitle}
        />
      )}
      {children}
    </header>
  );
}

export function TGTabBar<Id extends string>({
  tabs,
  activeTab,
  onChange,
}: {
  tabs: { id: Id; label: string; icon: ReactNode; badge?: number }[];
  activeTab: Id;
  onChange: (tab: Id) => void;
}) {
  const indicator = useRef<HTMLSpanElement>(null);
  const tap = useRef<{ from: string; to: Id } | null>(null);
  const drag = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    startProgress: number;
    tabWidth: number;
    lastIndex: number;
    active: boolean;
  } | null>(null);
  const index = tabs.findIndex((tab) => tab.id === activeTab);
  const startDrag = (event: ReactPointerEvent<HTMLElement>) => {
    if (event.pointerType === "mouse" && event.button !== 0) return;
    const lens = indicator.current;
    const nav = event.currentTarget;
    const firstTab = nav.querySelector<HTMLElement>(".tg-tab");
    if (!lens || !firstTab) return;
    const lensRect = lens.getBoundingClientRect();
    if (
      event.clientX < lensRect.left ||
      event.clientX > lensRect.right ||
      event.clientY < lensRect.top ||
      event.clientY > lensRect.bottom
    ) return;
    const tabWidth = firstTab.getBoundingClientRect().width;
    if (!tabWidth) return;
    drag.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      startProgress: index,
      tabWidth,
      lastIndex: index,
      active: false,
    };
  };
  const moveDrag = (event: ReactPointerEvent<HTMLElement>) => {
    const current = drag.current;
    if (!current || current.pointerId !== event.pointerId) return;
    const dx = event.clientX - current.startX;
    const dy = event.clientY - current.startY;
    if (!current.active) {
      if (Math.abs(dx) < 8 || Math.abs(dx) <= Math.abs(dy)) return;
      current.active = true;
      event.currentTarget.classList.add("dragging");
      event.currentTarget.setPointerCapture(event.pointerId);
      event.preventDefault();
    }
    event.preventDefault();
    const progress = Math.max(
      0,
      Math.min(tabs.length - 1, current.startProgress + dx / current.tabWidth),
    );
    indicator.current?.style.setProperty("--tab-drag-progress", String(progress));
    const nextIndex = Math.max(0, Math.min(tabs.length - 1, Math.round(progress)));
    if (nextIndex !== current.lastIndex) {
      current.lastIndex = nextIndex;
      tapHaptic();
    }
  };
  // The lens has no CSS transition: hand it back to the resting index with a
  // compositor animation, started in the same frame the drag value is dropped.
  const settleLens = (from: number, to: number) => {
    const element = indicator.current;
    const width = element?.offsetWidth ?? 0;
    if (!element || !width || !swipeMotionEnabled(element)) return;
    if (Math.abs(from - to) < 0.5) return;
    const move = element.animate(
      [
        { transform: `translate3d(${(from * width).toFixed(2)}px, 0, 0)` },
        { transform: `translate3d(${(to * width).toFixed(2)}px, 0, 0)` },
      ],
      { duration: 200, easing: "cubic-bezier(0.32, 0.72, 0, 1)" },
    );
    move.onfinish = () => move.cancel();
  };
  const finishDrag = (event: ReactPointerEvent<HTMLElement>) => {
    const current = drag.current;
    if (!current || current.pointerId !== event.pointerId) return;
    drag.current = null;
    event.currentTarget.classList.remove("dragging");
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    if (current.active) {
      const next = tabs[current.lastIndex]?.id;
      if (next && next !== activeTab) {
        // Hold the lens on the chosen tab until React commits `activeTab`.
        // Dropping the drag value now would restore the old `--tab-index`,
        // start the lens back toward the previous tab, and only then retarget
        // when the screen renders — the backward jerk at the end of a swipe.
        indicator.current?.style.setProperty(
          "--tab-drag-progress",
          String(current.lastIndex),
        );
        onChange(next);
        return;
      }
    }
    const element = indicator.current;
    const releaseText = element?.style.getPropertyValue("--tab-drag-progress") ?? "";
    element?.style.removeProperty("--tab-drag-progress");
    const releaseX = releaseText ? Number(releaseText) : NaN;
    if (current.active && Number.isFinite(releaseX)) settleLens(releaseX, index);
  };
  useLayoutEffect(() => {
    // React has rendered the destination `--tab-index`; the held drag value
    // can go away without changing the lens position.
    indicator.current?.style.removeProperty("--tab-drag-progress");
    const next = tap.current;
    tap.current = null;
    const element = indicator.current;
    if (!element || !next || next.to !== activeTab || !swipeMotionEnabled(element)) return;
    const move = element.animate(
      [{ transform: next.from }, { transform: `translateX(${index * 100}%)` }],
      { duration: 220, easing: "cubic-bezier(0.32, 0.72, 0, 1)" },
    );
    move.id = "tract-tab-tap";
    return () => move.cancel();
  }, [activeTab, index]);
  return (
    <>
    <nav
      className="tg-tabs"
      aria-label="Основная навигация"
      style={{ "--tab-count": tabs.length } as React.CSSProperties}
      onPointerDown={startDrag}
      onPointerMove={moveDrag}
      onPointerUp={finishDrag}
      onPointerCancel={finishDrag}
    >
      <span ref={indicator} className="tg-tab-indicator" aria-hidden="true" style={{ "--tab-index": index } as React.CSSProperties} />
      {tabs.map(({ id, label, icon, badge }) => (
        <button
          key={id}
          type="button"
          className={`tg-tab${id === activeTab ? " active" : ""}`}
          aria-current={id === activeTab ? "page" : undefined}
          onClick={(event) => {
            const element = indicator.current;
            if (event.detail > 0 && id !== activeTab) {
              // iPhone ticks natively via the ios-tick overlay.
              tapHaptic();
              if (element) {
                const from = getComputedStyle(element).transform || `translateX(${index * 100}%)`;
                tap.current = { from, to: id };
              }
            }
            onChange(id);
          }}
        >
          <span className="tg-tab-icon">
            {icon}
            {badge !== undefined && badge > 0 && <i className="tg-tab-badge">{badge > 99 ? "99+" : badge}</i>}
          </span>
          <span>{label}</span>
        </button>
      ))}
    </nav>
    </>
  );
}

export function TGPillTabs<Id extends string>({
  options,
  activeId,
  onSelect,
  label,
  children,
}: {
  options: { id: Id; label: string; count?: number }[];
  activeId: string;
  onSelect: (id: Id) => void;
  label: string;
  children?: ReactNode;
}) {
  return (
    <LayoutGroup id={useId()}>
      <div className="filter-row tg-pill-tabs" role="group" aria-label={label}>
        {options.map((option) => (
          <button
            type="button"
            key={option.id}
            className={option.id === activeId ? "active" : ""}
            aria-pressed={option.id === activeId}
            onClick={(event) => {
              if (event.detail > 0 && option.id !== activeId) tapHaptic();
              onSelect(option.id);
            }}
          >
            {option.id === activeId && <motion.i className="tg-filter-pill" layoutId="filter" transition={TG_SPRING} aria-hidden="true" />}
            {option.label}
            {option.count !== undefined && <span>{option.count}</span>}
          </button>
        ))}
        {children}
      </div>
    </LayoutGroup>
  );
}

type TGPointer = ReactPointerEvent<HTMLElement>;
export function useTGActionSwipe({
  enabled,
  width = ROW_REVEAL,
  resting = 0,
  onRelease,
}: {
  enabled: boolean;
  width?: number;
  resting?: number;
  onRelease: (offset: number) => number;
}) {
  const x = useMotionValue(resting);
  const start = useRef<{ id: number; x: number; y: number; origin: number; locked: boolean } | null>(null);
  const suppressClick = useRef(false);
  const offset = useRef(0);
  const surface = useRef<HTMLElement | null>(null);
  function settle(value: number) {
    if (surface.current && swipeMotionEnabled(surface.current)) animate(x, value, TG_SPRING);
    else x.jump(value);
  }
  useLayoutEffect(() => {
    if (surface.current && swipeMotionEnabled(surface.current)) animate(x, resting, TG_SPRING);
    else x.jump(resting);
  }, [resting, x]);
  useEffect(() => () => x.stop(), [x]);
  const begin = (event: TGPointer) => {
    if (event.isPrimary) suppressClick.current = false;
    if (event.pointerType === "touch" && !event.isPrimary && start.current) {
      start.current = null;
      settle(resting);
    }
    if (
      !enabled ||
      !event.isPrimary ||
      (event.pointerType !== "touch" && event.pointerType !== "mouse") ||
      swipeActionAt(event.target, event.clientX) !== event.currentTarget
    ) {
      return;
    }
    start.current = { id: event.pointerId, x: event.clientX, y: event.clientY, origin: x.get(), locked: false };
    surface.current = event.currentTarget;
    offset.current = resting;
  };
  const move = (event: TGPointer) => {
    const gesture = start.current;
    if (!gesture || gesture.id !== event.pointerId) return;
    const dx = event.clientX - gesture.x;
    const dy = Math.abs(event.clientY - gesture.y);
    if (!gesture.locked) {
      if ((dy > 8 && dy * 1.3 >= Math.abs(dx)) || (!resting && dx > 8)) {
        start.current = null;
        return;
      }
      if (Math.abs(dx) <= 8 || Math.abs(dx) <= dy * 1.3) return;
      gesture.locked = true;
      suppressClick.current = true;
      x.stop();
      event.currentTarget.setPointerCapture(event.pointerId);
    }
    const origin = swipeMotionEnabled(event.currentTarget) ? gesture.origin : resting;
    offset.current = Math.min(0, Math.max(-width, origin + dx));
    if (swipeMotionEnabled(event.currentTarget)) x.set(offset.current);
  };
  const finish = (event: TGPointer, canceled = false) => {
    const gesture = start.current;
    if (!gesture || gesture.id !== event.pointerId) return;
    start.current = null;
    if (gesture.locked) settle(canceled ? resting : onRelease(offset.current));
  };
  return {
    x,
    handlers: {
      onPointerDown: begin,
      onPointerMove: move,
      onPointerUp: finish,
      onPointerCancel: (event: TGPointer) => finish(event, true),
      onLostPointerCapture: (event: TGPointer) => {
        // lostpointercapture bubbles. Retargeting capture to this element
        // emits it on an inner child; only losing our own capture cancels.
        if (event.target === event.currentTarget) finish(event, true);
      },
      onClickCapture: (event: React.MouseEvent<HTMLElement>) => {
        if (event.detail > 0 && suppressClick.current) {
          suppressClick.current = false;
          event.preventDefault();
          event.stopPropagation();
        }
      },
    },
  };
}

function TGSwipeAction({
  x,
  from,
  to,
  action,
  open,
  buttonRef,
  onAction,
}: {
  x: MotionValue<number>;
  from: number;
  to: number;
  action: { label: string; tone?: "warn" | "danger"; icon?: ReactNode; onAction: () => void };
  open: boolean;
  buttonRef?: Ref<HTMLButtonElement>;
  onAction: () => void;
}) {
  // Each button grows out of nothing while the row travels its own window of
  // the swipe, with the same spring the row settles on (iOS feel).
  const raw = useTransform(x, (value) =>
    Math.min(1, Math.max(0, (-value - from) / Math.max(1, to - from))),
  );
  const progress = useSpring(raw, { stiffness: 420, damping: 32, mass: 0.8 });
  const scale = useTransform(progress, [0, 1], [0.35, 1]);
  const opacity = useTransform(progress, [0, 0.25, 1], [0, 0.7, 1]);
  return (
    <motion.div
      className="tg-row-action-wrap"
      style={{ width: ACTION_WIDTH, scale, opacity }}
    >
      <button
        ref={buttonRef}
        type="button"
        className={`tg-row-action ${action.tone ?? ""}`}
        aria-hidden={!open}
        tabIndex={open ? 0 : -1}
        data-tg-swipe-ignore=""
        onClick={onAction}
      >
        {action.icon}
      </button>
      <span className="tg-row-action-label">{action.label}</span>
    </motion.div>
  );
}

export function TGSwipeableRow({
  label,
  onAction,
  actions,
  open,
  onOpenChange,
  children,
}: {
  label?: string;
  onAction?: () => void;
  actions?: {
    label: string;
    tone?: "warn" | "danger";
    icon?: ReactNode;
    onAction: () => void;
  }[];
  open: boolean;
  onOpenChange: (open: boolean) => void;
  children: ReactNode;
}) {
  const button = useRef<HTMLButtonElement>(null);
  const front = useRef<HTMLDivElement>(null);
  const list =
    actions && actions.length
      ? actions
      : [{ label: label ?? "", onAction: onAction ?? (() => {}) }];
  const reveal = ACTION_WIDTH * list.length + ACTION_GAP * (list.length - 1) + 16;
  // The swipe is split into equal slots from the right: the rightmost button
  // grows over the first slot, the next one over the second, and so on. Nothing
  // waits for its own left edge — otherwise the first button would sit hidden
  // for the first half of the gesture.
  const step = reveal / list.length;
  const swipeWindow = (index: number) => {
    const order = list.length - 1 - index;
    return { from: order * step, to: (order + 1) * step };
  };
  const { x, handlers } = useTGActionSwipe({
    enabled: true,
    width: reveal,
    resting: open ? -reveal : 0,
    onRelease: (offset) => {
      const revealed = offset < -reveal / 2;
      onOpenChange(revealed);
      return revealed ? -reveal : 0;
    },
  });
  return (
    <div
      className="tg-swipeable-row"
      data-tg-swipe={open ? "open-row" : "row"}
      {...handlers}
      onKeyDown={(event) => {
        if (event.key === "Escape" && open) {
          onOpenChange(false);
          front.current?.querySelector("button")?.focus();
        }
        if (event.key !== "ArrowLeft") return;
        event.preventDefault();
        onOpenChange(true);
        requestAnimationFrame(() => button.current?.focus());
      }}
    >
      <div className="tg-row-actions" style={{ width: reveal }}>
        {list.map((action, i) => (
          <TGSwipeAction
            key={action.label + i}
            x={x}
            from={swipeWindow(i).from}
            to={swipeWindow(i).to}
            action={action}
            open={open}
            buttonRef={i === list.length - 1 ? button : undefined}
            onAction={() => {
              onOpenChange(false);
              action.onAction();
            }}
          />
        ))}
      </div>
      <motion.div
        ref={front}
        className="tg-row-front"
        style={{ x }}
        onClickCapture={(event) => {
          if (!open) return;
          event.stopPropagation();
          onOpenChange(false);
        }}
      >
        {children}
      </motion.div>
    </div>
  );
}

export function TGChatRoom<T extends { id: string }>({
  threadRef,
  onScroll,
  chatKey,
  messages,
  children,
}: {
  threadRef: RefObject<HTMLDivElement | null>;
  onScroll: UIEventHandler<HTMLDivElement>;
  chatKey: string;
  messages: T[];
  children: (newMessages: ReadonlySet<string>) => ReactNode;
}) {
  const tail = messages.at(-1)?.id;
  const [arrival, setArrival] = useState({ chatKey, tail, ids: new Set<string>() });
  if (arrival.chatKey !== chatKey || arrival.tail !== tail) {
    const previousIndex = messages.findIndex((message) => message.id === arrival.tail);
    const fresh = arrival.chatKey === chatKey && (previousIndex >= 0 || !arrival.tail)
      ? messages.slice(previousIndex + 1).slice(-6)
      : [];
    setArrival({ chatKey, tail, ids: new Set(fresh.map((message) => message.id)) });
  }
  return (
    <div className="thread-scroll" ref={threadRef} onScroll={onScroll}>
      <div className="thread-content tg-thread-content">{children(arrival.ids)}</div>
    </div>
  );
}

type HeroSize = { width: number; height: number; borderRadius: number };

// Reads the size the stylesheet wants for the current header state without
// leaving the inline override behind: the styles are cleared only long enough
// to force a layout, then restored before the browser can paint.
function readHeroSize(element: HTMLElement, borderRadius: number): HeroSize {
  const width = element.style.width;
  const height = element.style.height;
  const radius = element.style.borderRadius;
  element.style.width = "";
  element.style.height = "";
  element.style.borderRadius = "";
  const rect = element.getBoundingClientRect();
  element.style.width = width;
  element.style.height = height;
  element.style.borderRadius = radius;
  return { width: rect.width, height: rect.height, borderRadius };
}

function pinHeroSize(element: HTMLElement, size: HeroSize) {
  element.style.width = `${size.width}px`;
  element.style.height = `${size.height}px`;
  element.style.borderRadius = `${size.borderRadius}px`;
}

export function TGExpandableProfileHeader({
  name,
  subtitle,
  avatar,
  expanded,
  onExpand,
  onCollapse,
  onPhoto,
  onEdit,
  scrollRef,
  gestures,
}: {
  name: string;
  subtitle: ReactNode;
  avatar: ReactNode;
  expanded: boolean;
  onExpand: () => void;
  // Called once the scroll-linked morph back has fully rounded the
  // avatar, so the parent can drop the expanded class without a jump.
  onCollapse?: () => void;
  onPhoto?: () => void;
  onEdit?: () => void;
  scrollRef: RefObject<HTMLDivElement | null>;
  gestures: boolean;
}) {
  const media = useRef<HTMLButtonElement>(null);
  const hero = useRef<HTMLDivElement>(null);
  const spring = useRef<Timeline | null>(null);
  // Finger speed at release, in px/ms, so the spring continues the gesture
  // instead of restarting from rest.
  const releaseSpeed = useRef(0);
  // Horizontal centering offset the scroll-morph applies while the
  // expanded (stretch-aligned) header shrinks toward the circle, so the
  // circle lands in the middle instead of jumping there on collapse.
  const heroTx = useRef(0);
  // Kept in a ref: the pull listeners must not be torn down and re-bound by a
  // re-render in the middle of a drag, or the gesture loses its start point.
  const callbacks = useRef({ onExpand, onCollapse, onPhoto });
  useLayoutEffect(() => {
    callbacks.current = { onExpand, onCollapse, onPhoto };
  }, [onExpand, onCollapse, onPhoto]);
  const reduce = useReducedMotion();

  // Drives the avatar from its current on-screen size to the size the
  // stylesheet wants for this state (104 px circle or full-width header).
  // Called after React has already toggled the `expanded` class, so the CSS
  // target is available while the inline override still shows the old size.
  const settleToCss = useCallback(() => {
    const element = media.current;
    if (!element) return;
    // Collapsed, the header centers the avatar itself: clearing the
    // scroll-morph's offset here (a layout effect, before paint) hands
    // over with no positional jump. Expanded, the spring below decays
    // the offset to zero as the header regains full width.
    if (!expanded) {
      element.style.transform = "";
      heroTx.current = 0;
    }
    const target = readHeroSize(element, expanded ? 0 : HERO_RADIUS);
    const start = element.getBoundingClientRect();
    const computedRadius = getComputedStyle(element).borderTopLeftRadius;
    // A percentage radius (the collapsed avatar uses `border-radius: 50%`)
    // parses as a plain number; resolve it against the box so the spring
    // starts from the radius actually on screen.
    const startRadius = computedRadius.endsWith("%")
      ? (Math.min(start.width, start.height) * Number.parseFloat(computedRadius)) / 100
      : Number.parseFloat(computedRadius) || 0;
    if (
      Math.abs(start.width - target.width) < 0.5 &&
      Math.abs(start.height - target.height) < 0.5 &&
      Math.abs(startRadius - target.borderRadius) < 0.5
    ) {
      pinHeroSize(element, target);
      element.style.transform = "";
      heroTx.current = 0;
      return;
    }
    spring.current?.stop();
    spring.current = null;
    if (reduce) {
      pinHeroSize(element, target);
      element.style.transform = "";
      heroTx.current = 0;
      return;
    }
    const startTx = heroTx.current;
    // Animate a single 0→1 progress and write the interpolated size by hand.
    // Framer caches per-element keyframe values, and the pull writes the
    // element's style directly, so asking it to animate width/height would
    // resume from the last settled size and jump. Interpolating between two
    // measured sizes is exact and matches a spring on each dimension.
    // Progress per second: the spring overshoots vertically (that is the iOS
    // feel) but the width stays inside the scroll box.
    const span = Math.max(24, Math.abs(target.height - start.height));
    const speed = Math.max(-8, Math.min(8, (releaseSpeed.current * 1000) / span));
    releaseSpeed.current = 0;
    const controls = animate(0, 1, {
      ...HERO_SPRING,
      velocity: Number.isFinite(speed) ? speed : 0,
      onUpdate: (progress) => {
        const along = Math.max(0, Math.min(1, progress));
        const grow = Math.max(-0.35, Math.min(1.15, progress));
        element.style.width = `${start.width + (target.width - start.width) * along}px`;
        element.style.height = `${Math.max(24, start.height + (target.height - start.height) * grow)}px`;
        element.style.borderRadius = `${Math.max(0, startRadius + (target.borderRadius - startRadius) * along)}px`;
        element.style.transform =
          startTx && along < 1 ? `translateX(${startTx * (1 - along)}px)` : "";
      },
      onComplete: () => {
        // Keep the final pixel size pinned: React applies the collapsed or
        // expanded class before this effect runs, so without a pinned start
        // the next collapse would measure the already-collapsed stylesheet
        // box and jump instead of springing back.
        pinHeroSize(element, target);
        element.style.transform = "";
        heroTx.current = 0;
      },
    });
    spring.current = controls;
    void controls.finished.then(() => {
      if (spring.current === controls) spring.current = null;
    });
  }, [expanded, reduce]);

  useLayoutEffect(() => {
    settleToCss();
  }, [settleToCss]);

  // The expanded header is relative to the viewport, so refit it when the
  // phone rotates or the browser chrome changes the visible height.
  useEffect(() => {
    if (!expanded) return;
    const refit = () => settleToCss();
    window.addEventListener("resize", refit);
    window.addEventListener("orientationchange", refit);
    return () => {
      window.removeEventListener("resize", refit);
      window.removeEventListener("orientationchange", refit);
    };
  }, [expanded, settleToCss]);

  useEffect(() => {
    const scroll = scrollRef.current;
    const element = media.current;
    const container = hero.current;
    if (!scroll || !element || !container || !gestures) return;
    // The finger morphs the 104 px circle into a full-width rectangle over the
    // first 120 px of travel. Releasing past EXPAND_AT keeps the expanded
    // header; past OPEN_AT the photo opens instead, as in established messengers.
    const EXPAND_AT = 92;
    const OPEN_AT = 200;
    let start: Touch | undefined;
    let pull = 0;
    let lastPull = 0;
    let lastAt = 0;
    let holding = false;
    const morph = (distance: number) => {
      // Once expanded the header is already full width; a further pull only
      // measures the distance to the photo viewer.
      if (expanded || !swipeMotionEnabled(scroll)) return;
      // A spring may still be settling from a previous gesture; the finger
      // owns the size from here on.
      spring.current?.stop();
      spring.current = null;
      // The pull morph starts from the centered circle; no offset applies.
      element.style.transform = "";
      heroTx.current = 0;
      const width = scroll.clientWidth;
      const height = Math.min(window.innerHeight * 0.46, 440);
      const progress = Math.min(1, distance / 120);
      element.style.width = `${HERO_COLLAPSED + (width - HERO_COLLAPSED) * progress}px`;
      element.style.height = `${HERO_COLLAPSED + (height - HERO_COLLAPSED) * progress}px`;
      element.style.borderRadius = `${HERO_RADIUS * (1 - progress)}px`;
    };
    // Scrolling the profile up morphs the expanded rectangle back into
    // the round avatar, in step with scrollTop — the same mechanics as
    // the pull-out that expanded it. Past COLLAPSE_AT the parent drops
    // the expanded class; by then the inline size already is the circle,
    // so the class flip (and the info block under it) cannot jump.
    const COLLAPSE_AT = 180;
    let takeover: { collapse: number; top: number; tx: number } | null = null;
    const morphBack = () => {
      if (!expanded || !swipeMotionEnabled(scroll)) return;
      const top = scroll.scrollTop;
      if (top <= 0.5) {
        // Back at the very top: spring from wherever the morph reached
        // back to the expanded header instead of stranding a part-size.
        if (takeover) {
          takeover = null;
          settleToCss();
        }
        return;
      }
      const width = scroll.clientWidth;
      const height = Math.min(window.innerHeight * 0.46, 440);
      if (!takeover) {
        // Take over from the expand spring (or its pinned end state)
        // without a jump: the size on screen right now defines the
        // collapse progress the scroll then continues from.
        spring.current?.stop();
        spring.current = null;
        releaseSpeed.current = 0;
        const rect = element.getBoundingClientRect();
        const byHeight =
          height > HERO_COLLAPSED
            ? (height - rect.height) / (height - HERO_COLLAPSED)
            : 0;
        const byWidth =
          width > HERO_COLLAPSED
            ? (width - rect.width) / (width - HERO_COLLAPSED)
            : 0;
        // The offset on screen right now (a mid-flight spring may have
        // put one there): the morph continues from it, never from zero.
        const matrix = getComputedStyle(element).transform;
        const tx = Number.parseFloat(matrix.split(",")[4] ?? "") || 0;
        takeover = {
          collapse: Math.max(0, Math.min(1, (byHeight + byWidth) / 2)),
          top,
          tx,
        };
      }
      const collapse = Math.max(
        0,
        Math.min(1, takeover.collapse + (top - takeover.top) / COLLAPSE_AT),
      );
      element.style.width = `${width + (HERO_COLLAPSED - width) * collapse}px`;
      element.style.height = `${height + (HERO_COLLAPSED - height) * collapse}px`;
      element.style.borderRadius = `${HERO_RADIUS * collapse}px`;
      // The expanded header stretch-aligns the avatar to the left edge;
      // shift it toward the center as it rounds so the collapsed
      // centered circle takes over at the same spot (see settleToCss).
      // The shift is delta-based from the takeover capture, so
      // interrupting a spring mid-flight cannot jump sideways.
      heroTx.current =
        takeover.tx +
        (collapse - takeover.collapse) * ((width - HERO_COLLAPSED) / 2);
      element.style.transform = `translateX(${heroTx.current}px)`;
      if (collapse >= 1) {
        takeover = null;
        callbacks.current.onCollapse?.();
      }
    };
    const settle = () => {
      holding = false;
      stopHapticHold();
      container.classList.remove("tg-hero-pulling");
      settleToCss();
    };
    const begin = (event: TouchEvent) => {
      start =
        event.touches.length === 1 && scroll.scrollTop <= 0
          ? event.touches[0]
          : undefined;
      pull = 0;
      lastPull = 0;
      lastAt = 0;
      releaseSpeed.current = 0;
      holding = false;
      stopHapticHold();
    };
    const move = (event: TouchEvent) => {
      if (!start || event.touches.length !== 1) return;
      const touch = event.touches[0];
      const dx = Math.abs(touch.clientX - start.clientX);
      const dy = touch.clientY - start.clientY;
      if (dy < -8 || (dx > 8 && dx > Math.abs(dy))) {
        start = undefined;
        pull = 0;
        settle();
        return;
      }
      if (dy <= 4 || dy <= dx * 1.3 || !event.cancelable) return;
      event.preventDefault();
      const now = performance.now();
      if (lastAt) {
        releaseSpeed.current = (dy - lastPull) / Math.max(8, now - lastAt);
      }
      lastPull = dy;
      lastAt = now;
      pull = dy;
      container.classList.add("tg-hero-pulling");
      // A steady light buzz for the whole pull: discrete 12 ms ticks every
      // 12 px were too weak to feel and got collapsed by haptic()'s dedupe.
      // On iOS the switch tick is scripted here, so 26.5+ stays silent during
      // the drag (WebKit only ticks real taps) — the release tick below is
      // the best a web app can do there.
      if (!holding) {
        holding = true;
        startHapticHold();
      }
      morph(pull);
    };
    const end = (event: TouchEvent) => {
      if (event.touches.length) return;
      const distance = pull;
      const wasHolding = holding;
      start = undefined;
      pull = 0;
      lastAt = 0;
      holding = false;
      stopHapticHold();
      container.classList.remove("tg-hero-pulling");
      // Committing to the expanded header (or the photo) gets one firm tick.
      if (wasHolding && distance >= EXPAND_AT) haptic(20);
      if (distance >= OPEN_AT && callbacks.current.onPhoto) {
        settleToCss();
        callbacks.current.onPhoto();
      } else if (distance >= EXPAND_AT) {
        // Let the layout effect spring from the pulled size to the expanded
        // header once React applies the class; snapping back here would make
        // the avatar collapse for a frame before opening again.
        callbacks.current.onExpand();
      } else {
        settleToCss();
      }
    };
    const cancel = () => {
      start = undefined;
      pull = 0;
      lastAt = 0;
      settle();
    };
    scroll.addEventListener("scroll", morphBack, { passive: true });
    scroll.addEventListener("touchstart", begin, { passive: true });
    scroll.addEventListener("touchmove", move, { passive: false });
    scroll.addEventListener("touchend", end);
    scroll.addEventListener("touchcancel", cancel);
    return () => {
      stopHapticHold();
      scroll.removeEventListener("scroll", morphBack);
      scroll.removeEventListener("touchstart", begin);
      scroll.removeEventListener("touchmove", move);
      scroll.removeEventListener("touchend", end);
      scroll.removeEventListener("touchcancel", cancel);
    };
  }, [expanded, gestures, scrollRef, settleToCss]);
  return (
    <>
      <div className="tg-hero" ref={hero}>
        <button
          ref={media}
          type="button"
          className="tg-hero-media"
          onClick={onPhoto ?? onExpand}
          aria-label={onPhoto ? "Открыть фото профиля" : "Фото профиля"}
        >
          {avatar}
        </button>
        {onEdit ? (
          <button type="button" className="tg-hero-info tg-hero-edit" onClick={onEdit}>
            <h2>{name}</h2>
            <p>{subtitle}</p>
          </button>
        ) : (
          <div className="tg-hero-info">
            <h2>{name}</h2>
            <p>{subtitle}</p>
          </div>
        )}
      </div>
    </>
  );
}

export function TGSectionGroup({
  children,
  className = "",
}: {
  children: ReactNode;
  className?: string;
}) {
  return <div className={"tg-card tg-section-group " + className}>{children}</div>;
}

// A Messenger-style photo viewer: the picture sits on a blurred copy of
// itself, double tap zooms, two fingers pinch, and dragging it down closes.
const VIEWER_DOUBLE_SCALE = 2.4;
const VIEWER_MAX_SCALE = 4;
const VIEWER_CLOSE_DISTANCE = 120;
const VIEWER_CLOSE_VELOCITY = 0.55;

export function TGPhotoViewer({
  open,
  src,
  name,
  title,
  subtitle,
  video = false,
  actions,
  onClose,
}: {
  open: boolean;
  src?: string;
  name: string;
  title?: string;
  subtitle?: string;
  video?: boolean;
  actions?: ReactNode;
  onClose: () => void;
}) {
  const stage = useRef<HTMLDivElement>(null);
  const backdrop = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const failed = !!src && failedSrc === src;
  useEffect(() => {
    close.current = onClose;
  }, [onClose]);
  const view = useRef({
    scale: 1,
    x: 0,
    y: 0,
    pointers: new Map<number, { x: number; y: number }>(),
    startX: 0,
    startY: 0,
    baseX: 0,
    baseY: 0,
    baseScale: 1,
    pinch: 0,
    moved: false,
    tapAt: 0,
    startedAt: 0,
  });

  const paint = (animated: boolean) => {
    const node = stage.current;
    if (!node) return;
    const v = view.current;
    node.style.transition = animated
      ? "transform 0.24s cubic-bezier(0.32, 0.72, 0, 1)"
      : "none";
    node.style.transform = `translate3d(${v.x}px, ${v.y}px, 0) scale(${v.scale})`;
    if (backdrop.current)
      backdrop.current.style.opacity = String(
        Math.max(0.25, 1 - Math.max(Math.abs(v.y) / 380, Math.abs(v.x) / 640)),
      );
  };
  const settle = () => {
    const v = view.current;
    v.scale = Math.max(1, Math.min(VIEWER_MAX_SCALE, v.scale));
    if (v.scale <= 1.02) {
      v.x = 0;
      v.y = 0;
    } else {
      // Zoomed in: keep the pan, but not past the picture's edge.
      const limitX = (window.innerWidth * (v.scale - 1)) / 2;
      const limitY = (window.innerHeight * (v.scale - 1)) / 2;
      v.x = Math.max(-limitX, Math.min(limitX, v.x));
      v.y = Math.max(-limitY, Math.min(limitY, v.y));
    }
    paint(true);
  };

  useEffect(() => {
    if (!open) return;
    const v = view.current;
    v.scale = 1;
    v.x = 0;
    v.y = 0;
    v.pointers.clear();
    v.pinch = 0;
    v.moved = false;
    paint(false);
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") close.current();
    };
    window.addEventListener("keydown", onKey);
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = previous;
    };
  }, [open]);

  const distance = () => {
    const [a, b] = [...view.current.pointers.values()];
    return a && b ? Math.hypot(a.x - b.x, a.y - b.y) : 0;
  };
  const down = (event: ReactPointerEvent<HTMLDivElement>) => {
    const v = view.current;
    v.pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      // A mouse can lose capture when the pointer leaves the window.
    }
    if (v.pointers.size === 1) {
      v.startX = event.clientX;
      v.startY = event.clientY;
      v.baseX = v.x;
      v.baseY = v.y;
      v.baseScale = v.scale;
      v.moved = false;
      v.startedAt = event.timeStamp;
    } else if (v.pointers.size === 2) {
      v.pinch = distance();
      v.baseScale = v.scale;
    }
  };
  const move = (event: ReactPointerEvent<HTMLDivElement>) => {
    const v = view.current;
    if (!v.pointers.has(event.pointerId)) return;
    v.pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (v.pointers.size >= 2 && v.pinch) {
      v.scale = Math.max(0.6, Math.min(VIEWER_MAX_SCALE, v.baseScale * (distance() / v.pinch)));
      v.moved = true;
      paint(false);
      return;
    }
    const dx = event.clientX - v.startX;
    const dy = event.clientY - v.startY;
    if (Math.abs(dx) > 3 || Math.abs(dy) > 3) v.moved = true;
    if (v.scale > 1.02) {
      v.x = v.baseX + dx;
      v.y = v.baseY + dy;
    } else {
      v.x = dx * 0.9;
      v.y = dy;
    }
    paint(false);
  };
  const up = (event: ReactPointerEvent<HTMLDivElement>) => {
    const v = view.current;
    v.pointers.delete(event.pointerId);
    if (v.pointers.size === 1) {
      // Keep panning from where the remaining finger is.
      const [point] = v.pointers.values();
      if (point) {
        v.startX = point.x;
        v.startY = point.y;
        v.baseX = v.x;
        v.baseY = v.y;
      }
      v.pinch = 0;
      return;
    }
    if (v.pointers.size > 1) return;
    v.pinch = 0;
    if (v.scale <= 1.02) {
      const speed = Math.abs(v.y) / Math.max(1, event.timeStamp - v.startedAt);
      if (
        Math.abs(v.y) > VIEWER_CLOSE_DISTANCE ||
        Math.abs(v.x) > VIEWER_CLOSE_DISTANCE * 1.4 ||
        (v.moved && speed > VIEWER_CLOSE_VELOCITY)
      ) {
        close.current();
        return;
      }
    }
    const isTap =
      !v.moved && event.timeStamp - v.startedAt < 260 && v.pointers.size === 0;
    if (isTap) {
      const double = event.timeStamp - v.tapAt < 320;
      v.tapAt = event.timeStamp;
      if (double) {
        v.scale = v.scale > 1.4 ? 1 : VIEWER_DOUBLE_SCALE;
        v.x = 0;
        v.y = 0;
        v.tapAt = 0;
        paint(true);
        return;
      }
    }
    settle();
  };
  const cancel = (event: ReactPointerEvent<HTMLDivElement>) => {
    view.current.pointers.delete(event.pointerId);
    view.current.pinch = 0;
    settle();
  };

  if (!open || typeof document === "undefined") return null;
  // Portal to the body: the settings tab panel has its own stacking context,
  // and the tab bar sits above it.
  return createPortal(
    <div
      className={"tg-photo-viewer" + (actions ? " has-actions" : "") + (video ? " is-video" : "")}
      role="dialog"
      aria-modal="true"
      aria-label={(video ? "Видео " : "Фото ") + name}
    >
      {!video && (
        <div
          ref={backdrop}
          className="tg-photo-backdrop"
          style={src ? { backgroundImage: `url("${src}")` } : undefined}
          aria-hidden="true"
        />
      )}
      {video && <div className="tg-video-backdrop" aria-hidden="true" />}
      <div className="tg-photo-topbar">
        <button type="button" className="tg-photo-close" onClick={onClose} aria-label="Закрыть">
          <X size={22} />
        </button>
        {(title || subtitle) && (
          <div className="tg-photo-heading">
            {title && <strong>{title}</strong>}
            {subtitle && <span>{subtitle}</span>}
          </div>
        )}
        <span className="tg-photo-topbar-spacer" aria-hidden="true" />
      </div>
      <div
        className="tg-photo-stage"
        ref={stage}
        onPointerDown={video ? undefined : down}
        onPointerMove={video ? undefined : move}
        onPointerUp={video ? undefined : up}
        onPointerCancel={video ? undefined : cancel}
        onDoubleClick={(event) => event.preventDefault()}
      >
        {src && !failed ? (
          video ? (
            <video
              className="tg-photo-video"
              src={src}
              controls
              autoPlay
              playsInline
              preload="metadata"
              onError={() => setFailedSrc(src)}
            />
          ) : (
            <img
              className="tg-photo-image"
              src={src}
              alt={name}
              draggable={false}
              onError={() => setFailedSrc(src)}
            />
          )
        ) : (
          <span className="tg-photo-fallback" aria-hidden="true">
            {name.trim().split(/\s+/).slice(0, 2).map((word) => Array.from(word)[0]).join("")}
          </span>
        )}
      </div>
      {actions && <div className="tg-photo-actions">{actions}</div>}
    </div>,
    document.body,
  );
}
