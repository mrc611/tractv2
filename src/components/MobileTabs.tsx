"use client";
import type { CSSProperties } from "react";
import { MessageCircle, Phone, Settings, UsersRound } from "lucide-react";
export type MobileTab = "contacts" | "calls" | "chats" | "settings";
const TABS = [
  ["contacts", "Контакты", UsersRound],
  ["calls", "Звонки", Phone],
  ["chats", "Чаты", MessageCircle],
  ["settings", "Настройки", Settings],
] as const;
export function MobileTabs({
  active,
  unread,
  onSelect,
}: {
  active: MobileTab;
  unread: number;
  onSelect: (tab: MobileTab) => void;
}) {
  const index = TABS.findIndex(([tab]) => tab === active);
  return (
    <nav
      className="tg-tabs"
      aria-label="Основная навигация"
      style={{ "--tab-index": index } as CSSProperties}
    >
      {/* One pill that slides between tabs; while the screens are swiped,
          Messenger drives --tab-drag so it follows the finger like UIKit. */}
      <span className="tg-tab-indicator" aria-hidden="true" />
      {TABS.map(([tab, label, Icon]) => (
        <button
          key={tab}
          className={"tg-tab " + (active === tab ? "active" : "")}
          aria-current={active === tab ? "page" : undefined}
          onClick={() => onSelect(tab)}
        >
          <span className="tg-tab-icon">
            <Icon size={22} strokeWidth={1.9} />
            {tab === "chats" && unread > 0 && (
              <i className="tg-tab-badge">{unread > 99 ? "99+" : unread}</i>
            )}
          </span>
          <span>{label}</span>
        </button>
      ))}
    </nav>
  );
}

let rebase = false;
/** A swipe outside Messenger's list (settings) committed to a new tab. */
export function markTabRebase() {
  rebase = true;
}
export function consumeTabRebase() {
  const was = rebase;
  rebase = false;
  return was;
}

/** Follow a screen swipe: -1..1 of a tab, 0 = resting on the active tab. */
export function setTabDrag(progress: number, dragging: boolean) {
  const root = document.documentElement;
  root.style.setProperty("--tab-drag", String(progress));
  root.classList.toggle("tabs-dragging", dragging);
}
