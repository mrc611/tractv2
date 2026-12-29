import { api, type Chat, type Message, type Snapshot } from "./types";
import { readVault, writeVault } from "./device-vault";
import { publishKey, currentDeviceId, encrypt, decrypt } from "./secret";

type EventData =
  | { op: "send" | "edit"; message: Message }
  | { op: "delete"; ids: string[] }
  | { op: "reaction"; id: string; emoji: string; on: boolean };
type Job = { id: string; chat: string; to: string[]; event: EventData };
type History = {
  messages: Message[];
  jobs: Job[];
  seen: string[];
  unread: Record<string, number>;
  pins: Record<string, string>;
  removed: string[];
};
type Packet = {
  id: string;
  chat: string;
  from: string;
  device: string;
  cipher: string;
};
const cache = new Map<string, { revision: number; value: History }>();
const chains = new Map<string, Promise<void>>();
const attempts = new Map<string, number>();
const polling = new Set<string>();
const isPrivate = (c?: Chat) =>
  c?.kind === "direct" || c?.kind === "group" || c?.kind === "saved";
const uuid = /^[a-f0-9-]{36}$/;
const keyFor = (p: Packet) =>
  JSON.stringify(["tract-private-v1", p.chat, p.id, p.from, p.device]);

// Serialize mutations in this tab. A second tab cannot overwrite a newer
// revision. Never send a receipt until the receiving transaction commits.
function change(uid: string, fn?: (state: History) => boolean) {
  const next = (chains.get(uid) ?? Promise.resolve())
    .catch(() => {})
    .then(async () => {
      let row = cache.get(uid);
      if (!row) {
        const disk = await readVault<History>(uid, "history");
        row = {
          revision: disk.revision,
          value: disk.value ?? {
            messages: [],
            jobs: [],
            seen: [],
            unread: {},
            pins: {},
            removed: [],
          },
        };
        cache.set(uid, row);
      }
      if (!fn) return;
      const copy = structuredClone(row.value);
      if (!fn(copy)) return;
      try {
        await writeVault(uid, "history", copy, row.revision);
      } catch (e) {
        cache.delete(uid);
        throw e;
      }
      cache.set(uid, { revision: row.revision + 1, value: copy });
    });
  chains.set(uid, next);
  return next;
}
export const loadPrivate = (uid: string) => change(uid);
export function mergePrivate(s: Snapshot): Snapshot {
  if (!s.chats.some(c => c.kind === "saved")) {
    s = { ...s, chats: [...s.chats, {
      id: "local-saved:" + s.me.id, kind: "saved", name: "Избранное",
      avatar: "", description: "", owner: s.me.id, memberIds: [s.me.id],
      pinText: "", pinId: null, pinned: false, muted: true, unread: 0,
      createdAt: new Date(0).toISOString(),
    }] };
  }
  const state = cache.get(s.me.id)?.value;
  const ids = new Set(s.chats.filter(isPrivate).map((c) => c.id));
  const local = state?.messages.filter((m) => ids.has(m.chatId)) ?? [];
  const messages = [...s.messages.filter((m) => !ids.has(m.chatId)), ...local];
  messages.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  const chats = s.chats.map((c) => {
    if (!ids.has(c.id)) return c;
    const pin = local.find(
      (m) => m.chatId === c.id && m.id === state?.pins[c.id],
    );
    return {
      ...c,
      hasMessages: local.some((m) => m.chatId === c.id),
      unread: state?.unread[c.id] ?? 0,
      pinId: pin?.id ?? null,
      pinText: pin?.text ?? "",
    };
  });
  return { ...s, chats, messages };
}
function normalize(m: Message, chat: string, from: string): Message {
  if (
    !uuid.test(m.id) ||
    typeof m.text !== "string" ||
    m.text.length > 32768 ||
    !["text", "photo", "video", "file", "voice", "sticker"].includes(m.type) ||
    (m.media !== null &&
      (typeof m.media !== "string" ||
        m.media.length > 4300000 ||
        !/^data:[a-z0-9.+/-]*(?:;[\w=-]+)*;base64,[A-Za-z0-9+/=]+$/i.test(
          m.media,
        )))
  )
    throw new Error("Формат вложения не поддерживается или размер больше 3 МБ");
  return {
    id: m.id,
    chatId: chat,
    senderId: from,
    type: m.type,
    text: m.text,
    media: m.media,
    fileName: typeof m.fileName === "string" ? m.fileName.slice(0, 255) : null,
    duration: Number.isFinite(m.duration) ? m.duration : 0,
    replyTo: typeof m.replyTo === "string" ? m.replyTo : null,
    encrypted: false,
    edited: false,
    reactions: {},
    createdAt: new Date(m.createdAt).toISOString(),
  };
}
function apply(
  h: History,
  chat: string,
  from: string,
  e: EventData,
  own: boolean,
) {
  const inRoom = (m: Message) => m.chatId === chat;
  if (e.op === "send" || e.op === "edit") {
    const m = normalize(e.message, chat, from);
    const old = h.messages.find((x) => x.id === m.id);
    if (e.op === "edit") {
      if (old && inRoom(old) && old.senderId === from)
        Object.assign(old, {
          ...m,
          createdAt: old.createdAt,
          reactions: old.reactions,
          edited: true,
        });
    } else if (!old && !h.removed.includes(m.id)) {
      h.messages.push(m);
      if (!own) h.unread[chat] = (h.unread[chat] || 0) + 1;
    }
  } else if (e.op === "delete" && Array.isArray(e.ids)) {
    const ids = new Set(e.ids);
    h.messages = h.messages.filter((m) => {
      if (!inRoom(m) || !ids.has(m.id) || m.senderId !== from) return true;
      h.removed.push(m.id);
      return false;
    });
  } else if (
    e.op === "reaction" &&
    typeof e.emoji === "string" &&
    e.emoji.length <= 32
  ) {
    const m = h.messages.find((m) => inRoom(m) && m.id === e.id);
    if (!m || !Array.isArray(m.reactions[e.emoji] ?? [])) return;
    const ids = new Set(m.reactions[e.emoji] ?? []);
    if (e.on) ids.add(from);
    else ids.delete(from);
    m.reactions[e.emoji] = [...ids];
  } else throw new Error("Неизвестное событие чата");
}
export async function postPrivate(s: Snapshot, c: Chat, event: EventData) {
  if (!isPrivate(c)) throw new Error("Чат недоступен");
  const uid = s.me.id;
  const to = c.kind === "saved" ? [] : c.memberIds.filter((id) => id !== uid);
  if (c.kind === "direct" && !to.length)
    throw new Error("Собеседник недоступен");
  if (event.op === "send" || event.op === "edit") {
    event = { op: event.op, message: normalize(event.message, c.id, uid) };
    if (new TextEncoder().encode(JSON.stringify(event)).length > 4450000)
      throw new Error("Вложение больше 3 МБ");
  }
  await change(uid, (h) => {
    apply(h, c.id, uid, event, true);
    if (to.length) {
      h.jobs.push({ id: crypto.randomUUID(), chat: c.id, to, event });
      if (event.op === "send") {
        const m = h.messages.find((x) => x.id === event.message.id);
        if (m) m.pending = true;
      }
    }
    return true;
  });
}
export async function privateAction(
  s: Snapshot,
  action: string,
  p: Record<string, unknown>,
) {
  const m = s.messages.find((x) => x.id === p.id);
  const room = s.chats.find((x) => x.id === (p.chatId ?? m?.chatId));
  const uid = s.me.id;
  if ((action === "save-message" || action === "forward-message") && m) {
    const dest =
      action === "save-message"
        ? s.chats.find((x) => x.kind === "saved")
        : room;
    if (!dest) throw new Error("Чат недоступен");
    if (!isPrivate(dest)) {
      if (isPrivate(s.chats.find((x) => x.id === m.chatId)))
        throw new Error("Личную переписку нельзя переслать в публичный канал");
      return false;
    }
    await postPrivate(s, dest, {
      op: "send",
      message: {
        ...m,
        id: crypto.randomUUID(),
        media: typeof p.media === "string" ? p.media : m.media,
        createdAt: new Date().toISOString(),
        replyTo: null,
      },
    });
    return true;
  }
  if (!room || !isPrivate(room)) return false;
  if (action === "delete-messages") {
    const ids = s.messages
      .filter(
        (x) =>
          x.chatId === room.id &&
          (!Array.isArray(p.ids) || p.ids.includes(x.id)),
      )
      .map((x) => x.id);
    if (p.scope === "everyone") {
      if (s.messages.some((x) => ids.includes(x.id) && x.senderId !== uid))
        throw new Error("У всех можно удалить только свои сообщения");
      await postPrivate(s, room, { op: "delete", ids });
    } else
      await change(uid, (h) => {
        h.messages = h.messages.filter((x) => !ids.includes(x.id));
        h.removed.push(...ids);
        return true;
      });
    return true;
  }
  if (!m) return false;
  if (action === "pin-message") {
    await change(uid, (h) => {
      h.pins[room.id] = m.id;
      return true;
    });
    return true;
  }
  if (action === "react" && typeof p.emoji === "string") {
    await postPrivate(s, room, {
      op: "reaction",
      id: m.id,
      emoji: p.emoji,
      on: !m.reactions[p.emoji]?.includes(uid),
    });
    return true;
  }
  return false;
}
export function markPrivateRead(uid: string, chat: string) {
  return change(uid, (h) => {
    if (!h.unread[chat]) return false;
    h.unread[chat] = 0;
    return true;
  });
}
export async function pumpPrivate(s: Snapshot) {
  const uid = s.me.id;
  if (polling.has(uid) || !navigator.onLine) return;
  polling.add(uid);
  try {
    await loadPrivate(uid);
    await publishKey(uid, s.me.publicKey);
    const device = await currentDeviceId(uid);
    if (!device) return;
    const { items } = await api<{ items: Packet[] }>("private-fetch", {
      device,
    });
    for (const p of items) {
      const c = s.chats.find((x) => x.id === p.chat);
      if (
        !c ||
        !isPrivate(c) ||
        c.kind === "saved" ||
        !c.memberIds.includes(p.from)
      )
        continue;
      const k = keyFor(p);
      let e: EventData | undefined;
      if (p.cipher) {
        try {
          e = JSON.parse(await decrypt(uid, null, k, p.cipher));
          if (!e) continue;
        } catch {
          continue;
        }
      }
      await change(uid, (h) => {
        if (e) {
          if (h.seen.includes(k)) return false;
          try {
            apply(h, c.id, p.from, e, false);
          } catch {
            return false;
          }
          h.seen.push(k);
        } else {
          const j = h.jobs.find(
            (j) => j.chat === p.chat && j.id === p.id && j.to.includes(p.from),
          );
          if (!j) return false;
          j.to = j.to.filter((x) => x !== p.from);
          if (!j.to.length) {
            h.jobs = h.jobs.filter((x) => x !== j);
            const ev = j.event;
            if (ev.op === "send") {
              const m = h.messages.find((m) => m.id === ev.message.id);
              if (m) m.pending = false;
            }
          }
        }
        return true;
      });
      await api("private-ack", {
        device,
        id: p.id,
        from: p.from,
        sourceDevice: p.device,
      });
    }
    for (const j of cache.get(uid)!.value.jobs) {
      const room = s.chats.find((c) => c.id === j.chat);
      if (!room || !isPrivate(room)) continue;
      for (const to of j.to) {
        if (!room.memberIds.includes(to)) continue;
        const targets = s.people.find((p) => p.id === to)?.devices ?? [];
        for (const d of targets) {
          const attempt = j.id + ":" + to + ":" + d.id;
          if (Date.now() - (attempts.get(attempt) ?? 0) < 60000) continue;
          const context = keyFor({
            id: j.id,
            chat: j.chat,
            from: uid,
            device,
            cipher: "",
          });
          const cipher = await encrypt(
            uid,
            d.publicKey,
            context,
            JSON.stringify(j.event),
            d.id,
          );
          await api("private-send", {
            device,
            id: j.id,
            chatId: j.chat,
            to,
            target: d.id,
            cipher,
          });
          attempts.set(attempt, Date.now());
        }
      }
    }
  } finally {
    polling.delete(uid);
  }
}
