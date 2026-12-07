import type { Chat, Message, Snapshot } from "./types";

// Secret chats and messages are device-only. Nothing here is ever written to
// the server: the relay only carries encrypted envelopes between the two
// participating devices and deletes them after acknowledgement.
export type SecretStore = { chats: Chat[]; messages: Message[] };

const key = (userId: string) => "tract-secret-store:" + userId;
// A long secret chat easily exhausts the localStorage quota, after which every
// write would fail silently and new messages would vanish on reload.
const MAX_MESSAGES = 2000;

export function readSecretStore(userId: string): SecretStore {
  if (typeof window === "undefined") return { chats: [], messages: [] };
  try {
    const raw = localStorage.getItem(key(userId));
    if (!raw) return { chats: [], messages: [] };
    const parsed = JSON.parse(raw) as Partial<SecretStore>;
    return {
      chats: Array.isArray(parsed.chats) ? parsed.chats : [],
      messages: Array.isArray(parsed.messages) ? parsed.messages : [],
    };
  } catch {
    return { chats: [], messages: [] };
  }
}

export function writeSecretStore(userId: string, store: SecretStore) {
  if (typeof window === "undefined") return;
  let keep = Math.min(store.messages.length, MAX_MESSAGES);
  for (;;) {
    const messages =
      keep >= store.messages.length
        ? store.messages
        : store.messages.slice(store.messages.length - keep);
    try {
      localStorage.setItem(
        key(userId),
        JSON.stringify({ chats: store.chats, messages }),
      );
      if (messages !== store.messages) store.messages = messages;
      return;
    } catch {
      // Storage full: keep the newest messages and shrink the history further.
      if (!keep) return;
      keep = Math.floor(keep / 4);
    }
  }
}

export function mergeSecretStore(snapshot: Snapshot, userId: string): Snapshot {
  const store = readSecretStore(userId);
  const chats = snapshot.chats.filter((chat) => chat.kind !== "secret");
  const ids = new Set(chats.map((chat) => chat.id));
  for (const chat of store.chats) if (!ids.has(chat.id)) chats.push(chat);
  const messages = snapshot.messages.filter((message) =>
    ids.has(message.chatId),
  );
  const seen = new Set(messages.map((message) => message.id));
  for (const message of store.messages)
    if (!seen.has(message.id)) messages.push(message);
  messages.sort(
    (a, b) =>
      new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime(),
  );
  return { ...snapshot, chats, messages };
}

export function addLocalChat(userId: string, chat: Chat) {
  const store = readSecretStore(userId);
  if (!store.chats.some((item) => item.id === chat.id))
    store.chats.push(chat);
  writeSecretStore(userId, store);
  return store;
}

export function addLocalMessage(userId: string, message: Message) {
  const store = readSecretStore(userId);
  const index = store.messages.findIndex((item) => item.id === message.id);
  if (index >= 0) store.messages[index] = message;
  else store.messages.push(message);
  writeSecretStore(userId, store);
  return store;
}

export function updateLocalMessage(
  userId: string,
  messageId: string,
  patch: Partial<Message>,
) {
  const store = readSecretStore(userId);
  store.messages = store.messages.map((message) =>
    message.id === messageId ? { ...message, ...patch } : message,
  );
  writeSecretStore(userId, store);
  return store;
}

export function removeLocalMessage(userId: string, messageId: string) {
  const store = readSecretStore(userId);
  store.messages = store.messages.filter(
    (message) => message.id !== messageId,
  );
  writeSecretStore(userId, store);
  return store;
}

export function removeLocalChat(userId: string, chatId: string) {
  const store = readSecretStore(userId);
  store.chats = store.chats.filter((chat) => chat.id !== chatId);
  store.messages = store.messages.filter(
    (message) => message.chatId !== chatId,
  );
  writeSecretStore(userId, store);
  return store;
}
