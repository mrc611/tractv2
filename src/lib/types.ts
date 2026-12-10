import { withBase } from "@/lib/base";
import { stripRichText } from "@/lib/rich-text";
export type Person = {
  id: string;
  name: string;
  handle?: string | null;
  avatar: string;
  bio: string;
  online: boolean;
  publicKey: string | null;
  role: string;
  workspaceMember?: boolean;
  phone?: string | null;
  email?: string | null;
};
export type Me = Person & {
  preferences: Record<string, string | boolean>;
  workspace: string;
  discoverable: boolean;
  passcode: boolean;
};
export type Chat = {
  timerSeconds?: number;
  readAt?: string;
  typingIds?: string[];
  id: string;
  name: string;
  kind: "group" | "direct" | "secret" | "saved" | "channel";
  avatar: string;
  description: string;
  owner: string;
  pinText: string;
  pinId: string | null;
  pinned: boolean;
  muted: boolean;
  unread: number;
  memberIds: string[];
  hasMessages?: boolean;
  createdAt: string;
};
export type Message = {
  forwardedFrom?: string | null;
  id: string;
  chatId: string;
  senderId: string;
  text: string;
  type: "text" | "photo" | "voice" | "file";
  media: string | null;
  fileName: string | null;
  duration: number;
  replyTo: string | null;
  encrypted: boolean;
  edited: boolean;
  reactions: Record<string, string[]>;
  createdAt: string;
  pending?: boolean;
  local?: boolean;
};
export type Call = {
  id: string;
  caller: string;
  callee: string;
  video: boolean;
  status: string;
  createdAt: string;
  duration: number;
};
export type Snapshot = {
  me: Me;
  people: Person[];
  // Explicit contacts (survive chat deletion). Chats subset, not vice versa.
  contactIds: string[];
  chats: Chat[];
  messages: Message[];
  calls: Call[];
};
export type Action = (
  action: string,
  payload?: Record<string, unknown>,
) => Promise<Record<string, unknown>>;
export function time(value: string) {
  return new Date(value).toLocaleTimeString("ru-RU", {
    hour: "2-digit",
    minute: "2-digit",
  });
}
export function dayLabel(value: string) {
  const date = new Date(value);
  return date.toDateString() === new Date().toDateString()
    ? "Сегодня"
    : date.toLocaleDateString("ru-RU", { day: "numeric", month: "long" });
}
export function preview(m?: Message, rich = false) {
  return !m
    ? "Пока нет сообщений"
    : m.encrypted
      ? "Секретное сообщение"
      : m.type === "voice"
        ? "Голосовое сообщение"
        : m.type === "file"
          ? m.fileName || "Документ"
          : (rich ? stripRichText(m.text) : m.text) || "Фотография";
}
export async function api<T = Record<string, any>>(
  action: string,
  payload: Record<string, unknown> = {},
): Promise<T> {
  const response = await fetch(withBase("/api/tract"), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action, ...payload }),
    cache: "no-store",
  });
  // A proxy or a crashed route can answer with HTML, so never assume JSON.
  const raw = await response.text();
  let data: Record<string, unknown> = {};
  try {
    if (raw) data = JSON.parse(raw) as Record<string, unknown>;
  } catch {
    data = {};
  }
  if (!response.ok) {
    const error = new Error(
      typeof data.error === "string"
        ? data.error
        : "Сервер временно недоступен. Попробуйте ещё раз.",
    ) as Error & { status?: number };
    error.status = response.status;
    throw error;
  }
  return data as unknown as T;
}
