"use client";
import { MessageCircle, Phone, Settings, UsersRound } from "lucide-react";
export type MobileTab = "contacts" | "calls" | "chats" | "settings";
export function MobileTabs({
  active,
  unread,
  onSelect,
}: {
  active: MobileTab;
  unread: number;
  onSelect: (tab: MobileTab) => void;
}) {
  return (
    <nav className="tg-tabs" aria-label="Основная навигация">
      {(
        [
          ["contacts", "Контакты", UsersRound],
          ["calls", "Звонки", Phone],
          ["chats", "Чаты", MessageCircle],
          ["settings", "Настройки", Settings],
        ] as const
      ).map(([tab, label, Icon]) => (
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
