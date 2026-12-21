import { withBase } from "@/lib/base";
import { stripRichText } from "@/lib/rich-text";
export type SecretDevice = {
  id: string;
  publicKey: string;
  name?: string;
};
export type Person = {
  id: string;
  name: string;
  handle?: string | null;
  avatar: string;
  bio: string;
  online: boolean;
  // Legacy primary device key (first registered identity), kept for older
  // clients. New multi-device code uses `devices`/`publicKeys` instead and
  // encrypts one envelope copy per recipient device.
  publicKey: string | null;
  publicKeys?: string[];
  devices?: SecretDevice[];
  role: string;
  workspaceMember?: boolean;
  email?: string | null;
};
export type Me = Person & {
  preferences: Record<string, string | boolean>;
  workspace: string;
  discoverable: boolean;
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
  // For channels the snapshot redacts memberIds for non-owners (subscribers
  // never see each other); subscriberCount stays available to everyone.
  memberIds: string[];
  subscriberCount?: number;
  hasMessages?: boolean;
  createdAt: string;
};
export type Message = {
  forwardedFrom?: string | null;
  id: string;
  chatId: string;
  senderId: string;
  text: string;
  type: "text" | "photo" | "video" | "voice" | "file" | "sticker";
  media: string | null;
  fileName: string | null;
  duration: number;
  // Optional client-side hints (not stored in the messages table): the
  // upload mime/size speed up the Telegram-style document/video card, and
  // uploadProgress drives the sending progress ring on optimistic bubbles.
  mime?: string | null;
  fileSize?: number | null;
  uploadProgress?: number | null;
  replyTo: string | null;
  encrypted: boolean;
  edited: boolean;
  // Channel posts only: unique viewers, and the optional footer signature.
  views?: number;
  viewed?: boolean;
  authorSignature?: string | null;
  // «Статья» block document (TipTap JSON) for channel posts; null/undefined
  // for ordinary markup posts rendered from `text`.
  richJson?: string | null;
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
export type Story = {
  id: string;
  userId: string;
  kind: "photo" | "video" | "text";
  // Publication lifetime in hours (Telegram offers 6/12/24; 24 is default).
  periodHours: number;
  // Caption for photo stories, body for text stories. Photo bytes are served
  // from /api/story/<id> and never ride along in the snapshot.
  text: string;
  // Playback length in seconds for video stories (0 for photo/text).
  duration?: number;
  // Server transcode state for uploaded media; absent on legacy rows.
  status?: "processing" | "ready" | "failed";
  // A poster frame exists at /api/story/<id>?poster=1 (shown while the
  // video itself is still processing or loading).
  hasPoster?: boolean;
  createdAt: string;
};
export type Snapshot = {
  me: Me;
  people: Person[];
  // Explicit contacts (survive chat deletion). Chats subset, not vice versa.
  contactIds: string[];
  chats: Chat[];
  messages: Message[];
  calls: Call[];
  stories: Story[];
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
export function formatCount(value: number) {
  return Math.max(0, Math.round(value || 0)).toLocaleString("ru-RU");
}
// Messenger-style compact counter for post views: 1 240 -> "1,2K", 1.9M -> "1,9M".
export function formatViews(value: number) {
  const n = Math.max(0, Math.round(value || 0));
  if (n < 1000) return String(n);
  const compact = (v: number, suffix: string) =>
    (Math.round(v * 10) / 10)
      .toFixed(1)
      .replace(/\.0$/, "")
      .replace(".", ",") + suffix;
  return n < 1_000_000 ? compact(n / 1000, "K") : compact(n / 1_000_000, "M");
}
export function subscriberLabel(count: number) {
  const n = Math.max(0, Math.round(count || 0));
  const mod100 = n % 100,
    mod10 = n % 10;
  const word =
    mod100 >= 11 && mod100 <= 14
      ? "подписчиков"
      : mod10 === 1
        ? "подписчик"
        : mod10 >= 2 && mod10 <= 4
          ? "подписчика"
          : "подписчиков";
  return `${formatCount(n)} ${word}`;
}
export function preview(m?: Message, rich = false) {
  return !m
    ? "Пока нет сообщений"
    : m.encrypted
      ? "Секретное сообщение"
      : m.type === "voice"
        ? "Голосовое сообщение"
        : m.type === "sticker"
          ? "Вложение"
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
