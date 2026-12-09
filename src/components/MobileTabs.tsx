"use client";
import { MessageCircle, Phone, Settings, UsersRound } from "lucide-react";
import { TGTabBar } from "./tg-ios-kit";
const TABS = [
  ["contacts", "Контакты", UsersRound],
  ["calls", "Звонки", Phone],
  ["chats", "Чаты", MessageCircle],
  ["settings", "Настройки", Settings],
] as const;
export type MobileTab = (typeof TABS)[number][0];
export const MOBILE_TABS = TABS.map(([tab]) => tab);
export function MobileTabs({
  active,
  unread,
  onSelect,
  onSearch,
}: {
  active: MobileTab;
  unread: number;
  onSelect: (tab: MobileTab) => void;
  onSearch: () => void;
}) {
  return (
    <TGTabBar
      tabs={TABS.map(([id, label, Icon]) => ({
        id, label, icon: <Icon size={22} strokeWidth={1.9} />,
        badge: id === "chats" ? unread : undefined,
      }))}
      activeTab={active}
      onChange={onSelect}
      onSearch={onSearch}
    />
  );
}
