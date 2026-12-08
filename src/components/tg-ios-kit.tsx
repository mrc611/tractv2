"use client";

import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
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
  useTransform,
} from "framer-motion";
import { swipeActionAt } from "@/lib/action-swipe";
import { animateX, bindHorizontalSwipe, swipeMotionEnabled } from "@/lib/swipe";

export const TG_SPRING = { type: "spring", stiffness: 420, damping: 32, mass: 0.8 } as const;
const ROW_REVEAL = 92;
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
      destination: (direction) => direction === 1 ? { commit: onClose } : undefined,
    });
  }, [allowSwipe, mobile, onClose, open, surfaceRef]);

  return <>{children}</>;
}

function TGListHeading({
  title,
  action,
  scrollRef,
}: {
  title: string;
  action: ReactNode;
  scrollRef: RefObject<HTMLDivElement | null>;
}) {
  const { scrollY } = useScroll({ container: scrollRef });
  const reduce = useReducedMotion();
  const large = useTransform(scrollY, [0, 36], [1, 0]);
  const compact = useTransform(scrollY, [14, 44], [0, 1]);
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
  className = "",
  children,
}: {
  title?: string;
  rightAction?: ReactNode;
  scrollRef?: RefObject<HTMLDivElement | null>;
  className?: string;
  children: ReactNode;
}) {
  return (
    <header className={`tg-header ${className}`}>
      {title && scrollRef && <TGListHeading title={title} action={rightAction} scrollRef={scrollRef} />}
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
  const index = tabs.findIndex((tab) => tab.id === activeTab);
  useLayoutEffect(() => {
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
    <nav className="tg-tabs" aria-label="Основная навигация" style={{ "--tab-count": tabs.length } as React.CSSProperties}>
      <span ref={indicator} className="tg-tab-indicator" aria-hidden="true" style={{ "--tab-index": index } as React.CSSProperties} />
      {tabs.map(({ id, label, icon, badge }) => (
        <button
          key={id}
          type="button"
          className={`tg-tab${id === activeTab ? " active" : ""}`}
          aria-current={id === activeTab ? "page" : undefined}
          onClick={(event) => {
            const element = indicator.current;
            if (event.detail > 0 && id !== activeTab && element) {
              const from = getComputedStyle(element).transform || `translateX(${index * 100}%)`;
              tap.current = { from, to: id };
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
            onClick={() => onSelect(option.id)}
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
    if (!enabled || event.pointerType !== "touch" || !event.isPrimary ||
      swipeActionAt(event.target, event.clientX) !== event.currentTarget) return;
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
      onLostPointerCapture: (event: TGPointer) => finish(event, true),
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

export function TGSwipeableRow({
  label,
  onAction,
  open,
  onOpenChange,
  children,
}: {
  label: string;
  onAction: () => void;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  children: ReactNode;
}) {
  const button = useRef<HTMLButtonElement>(null);
  const front = useRef<HTMLDivElement>(null);
  const { x, handlers } = useTGActionSwipe({
    enabled: true,
    resting: open ? -ROW_REVEAL : 0,
    onRelease: (offset) => {
      const revealed = offset < -ROW_REVEAL / 2;
      onOpenChange(revealed);
      return revealed ? -ROW_REVEAL : 0;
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
      <button
        ref={button}
        type="button"
        className="tg-row-action"
        style={{ width: ROW_REVEAL }}
        aria-hidden={!open}
        tabIndex={open ? 0 : -1}
        data-tg-swipe-ignore=""
        onClick={() => { onOpenChange(false); onAction(); }}
      >
        {label}
      </button>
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

export function TGExpandableProfileHeader({
  name,
  subtitle,
  avatar,
  expanded,
  onExpand,
  scrollRef,
  gestures,
}: {
  name: string;
  subtitle: ReactNode;
  avatar: ReactNode;
  expanded: boolean;
  onExpand: () => void;
  scrollRef: RefObject<HTMLDivElement | null>;
  gestures: boolean;
}) {
  const scale = useMotionValue(1);
  useEffect(() => {
    const scroll = scrollRef.current;
    if (!scroll || !gestures) return;
    let start: Touch | undefined;
    let pull = 0;
    const begin = (event: TouchEvent) => {
      start = event.touches.length === 1 && scroll.scrollTop <= 0 ? event.touches[0] : undefined;
      pull = 0;
    };
    const move = (event: TouchEvent) => {
      if (!start || event.touches.length !== 1) return;
      const touch = event.touches[0];
      const dx = Math.abs(touch.clientX - start.clientX);
      const dy = touch.clientY - start.clientY;
      if (dy < -8 || (dx > 8 && dx > Math.abs(dy))) {
        start = undefined;
        pull = 0;
        return;
      }
      if (dy <= 4 || dy <= dx * 1.3 || !event.cancelable) return;
      event.preventDefault();
      pull = dy;
      if (swipeMotionEnabled(scroll)) scale.set(1 + Math.min(pull / 560, 0.18));
    };
    const reset = () => {
      start = undefined;
      pull = 0;
      if (swipeMotionEnabled(scroll)) animate(scale, 1, TG_SPRING);
      else scale.jump(1);
    };
    const end = (event: TouchEvent) => {
      const open = event.touches.length === 0 && pull >= 84;
      reset();
      if (open) onExpand();
    };
    scroll.addEventListener("touchstart", begin, { passive: true });
    scroll.addEventListener("touchmove", move, { passive: false });
    scroll.addEventListener("touchend", end);
    scroll.addEventListener("touchcancel", reset);
    return () => {
      scroll.removeEventListener("touchstart", begin);
      scroll.removeEventListener("touchmove", move);
      scroll.removeEventListener("touchend", end);
      scroll.removeEventListener("touchcancel", reset);
      scale.jump(1);
    };
  }, [gestures, onExpand, scale, scrollRef]);
  return (
    <>
      <div className="tg-hero">
        <motion.button
          type="button"
          layout
          transition={{ layout: TG_SPRING }}
          className="tg-hero-media"
          style={{ scale }}
          onClick={onExpand}
          aria-label="Фото профиля"
        >
          {avatar}
        </motion.button>
        <div className="tg-hero-info">
          <h2>{name}</h2>
          <p>{subtitle}</p>
        </div>
      </div>
      <div className="tg-hint">
        {expanded ? "Потяните вниз ещё раз, чтобы открыть фото" : "Потяните вниз, чтобы увеличить фото"}
      </div>
    </>
  );
}

export function TGSectionGroup({ children }: { children: ReactNode }) {
  return <div className="tg-card tg-section-group">{children}</div>;
}
