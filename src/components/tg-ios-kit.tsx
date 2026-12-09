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
import { createPortal } from "react-dom";
import { Search, X } from "lucide-react";
import { swipeActionAt } from "@/lib/action-swipe";
import { haptic, tapHaptic } from "@/lib/haptics";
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
}: {
  title: string;
  action: ReactNode;
  scrollRef: RefObject<HTMLDivElement | null>;
  largeTitle: boolean;
}) {
  const { scrollY } = useScroll({ container: scrollRef });
  const reduce = useReducedMotion();
  const large = useTransform(scrollY, [0, 36], [1, 0]);
  const compact = useTransform(scrollY, [14, 44], [0, 1]);
  if (!largeTitle) {
    return (
      <div className="sidebar-heading tg-header-heading compact-only">
        <span className="tg-header-compact">{title}</span>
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
  children,
}: {
  title?: string;
  rightAction?: ReactNode;
  scrollRef?: RefObject<HTMLDivElement | null>;
  largeTitle?: boolean;
  className?: string;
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
  onSearch,
}: {
  tabs: { id: Id; label: string; icon: ReactNode; badge?: number }[];
  activeTab: Id;
  onChange: (tab: Id) => void;
  onSearch?: () => void;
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
      onChange(tabs[nextIndex].id);
    }
  };
  const finishDrag = (event: ReactPointerEvent<HTMLElement>) => {
    const current = drag.current;
    if (!current || current.pointerId !== event.pointerId) return;
    drag.current = null;
    indicator.current?.style.removeProperty("--tab-drag-progress");
    event.currentTarget.classList.remove("dragging");
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
  };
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
    {onSearch && (
      <button
        type="button"
        className="tg-search-fab"
        aria-label="Поиск"
        onClick={() => {
          tapHaptic();
          onSearch();
        }}
      >
        <Search size={24} strokeWidth={1.9} />
      </button>
    )}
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
  onPhoto?: () => void;
  onEdit?: () => void;
  scrollRef: RefObject<HTMLDivElement | null>;
  gestures: boolean;
}) {
  const media = useRef<HTMLButtonElement>(null);
  const hero = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const scroll = scrollRef.current;
    const element = media.current;
    const container = hero.current;
    if (!scroll || !element || !container || !gestures) return;
    // The finger morphs the 104 px circle into a full-width rectangle over the
    // first 120 px of travel. Releasing past EXPAND_AT keeps the expanded
    // header; past OPEN_AT the photo opens instead, as in Telegram.
    const EXPAND_AT = 92;
    const OPEN_AT = 200;
    let start: Touch | undefined;
    let pull = 0;
    const morph = (distance: number) => {
      // Once expanded the header is already full width; a further pull only
      // measures the distance to the photo viewer.
      if (expanded || !swipeMotionEnabled(scroll)) return;
      const width = scroll.clientWidth;
      const height = Math.min(window.innerHeight * 0.46, 440);
      const progress = Math.min(1, distance / 120);
      element.style.width = `${104 + (width - 104) * progress}px`;
      element.style.height = `${104 + (height - 104) * progress}px`;
      element.style.borderRadius = `${50 - 50 * progress}%`;
    };
    const settle = () => {
      container.classList.remove("tg-hero-pulling");
      container.classList.add("tg-hero-settling");
      requestAnimationFrame(() => {
        element.style.width = "";
        element.style.height = "";
        element.style.borderRadius = "";
      });
      window.setTimeout(
        () => container.classList.remove("tg-hero-settling"),
        280,
      );
    };
    const begin = (event: TouchEvent) => {
      start =
        event.touches.length === 1 && scroll.scrollTop <= 0
          ? event.touches[0]
          : undefined;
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
        settle();
        return;
      }
      if (dy <= 4 || dy <= dx * 1.3 || !event.cancelable) return;
      event.preventDefault();
      pull = dy;
      container.classList.add("tg-hero-pulling");
      morph(pull);
    };
    const end = (event: TouchEvent) => {
      if (event.touches.length) return;
      const distance = pull;
      start = undefined;
      pull = 0;
      settle();
      if (distance >= OPEN_AT && onPhoto) onPhoto();
      else if (distance >= EXPAND_AT) onExpand();
    };
    const cancel = () => {
      start = undefined;
      pull = 0;
      settle();
    };
    scroll.addEventListener("touchstart", begin, { passive: true });
    scroll.addEventListener("touchmove", move, { passive: false });
    scroll.addEventListener("touchend", end);
    scroll.addEventListener("touchcancel", cancel);
    return () => {
      scroll.removeEventListener("touchstart", begin);
      scroll.removeEventListener("touchmove", move);
      scroll.removeEventListener("touchend", end);
      scroll.removeEventListener("touchcancel", cancel);
    };
  }, [expanded, gestures, onExpand, onPhoto, scrollRef]);
  return (
    <>
      <div className="tg-hero" ref={hero}>
        <motion.button
          ref={media}
          type="button"
          layout
          transition={{ layout: TG_SPRING }}
          className="tg-hero-media"
          onClick={onPhoto ?? onExpand}
          aria-label={onPhoto ? "Открыть фото профиля" : "Фото профиля"}
        >
          {avatar}
        </motion.button>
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

export function TGSectionGroup({ children }: { children: ReactNode }) {
  return <div className="tg-card tg-section-group">{children}</div>;
}

// A Telegram-style photo viewer: the picture sits on a blurred copy of
// itself, double tap zooms, two fingers pinch, and dragging it down closes.
const VIEWER_DOUBLE_SCALE = 2.4;
const VIEWER_MAX_SCALE = 4;
const VIEWER_CLOSE_DISTANCE = 120;
const VIEWER_CLOSE_VELOCITY = 0.55;

export function TGPhotoViewer({
  open,
  src,
  name,
  actions,
  onClose,
}: {
  open: boolean;
  src?: string;
  name: string;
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
      className={"tg-photo-viewer" + (actions ? " has-actions" : "")}
      role="dialog"
      aria-modal="true"
      aria-label={"Фото " + name}
    >
      <div
        ref={backdrop}
        className="tg-photo-backdrop"
        style={src ? { backgroundImage: `url("${src}")` } : undefined}
        aria-hidden="true"
      />
      <button type="button" className="tg-photo-close" onClick={onClose} aria-label="Закрыть">
        <X size={22} />
      </button>
      <div
        className="tg-photo-stage"
        ref={stage}
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={up}
        onPointerCancel={cancel}
        onDoubleClick={(event) => event.preventDefault()}
      >
        {src && !failed ? (
          <img
            className="tg-photo-image"
            src={src}
            alt={name}
            draggable={false}
            onError={() => setFailedSrc(src)}
          />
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
