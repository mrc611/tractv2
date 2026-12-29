import { readVault, writeVault } from "./device-vault";
import type { Chat, Message, Person, Snapshot } from "./types";

// Secret chats and messages are device-only. Nothing here is ever written to
// the server: the relay only carries encrypted envelopes between the two
// participating devices and removes them after the receiving vault commits. The same
// device-local store also holds unsent direct-chat drafts (Messenger-style:
// opening a chat with a new person creates nothing on the server until the
// first message is sent) and the last known public profile of such a peer,
// so the draft/secret header keeps its name, avatar and public key across
// snapshot syncs before the peer becomes a server-side contact.
export type SecretStore = {
  chats: Chat[];
  messages: Message[];
  people: Person[];
};

const stores = new Map<string, SecretStore>();
const loading = new Map<string, Promise<void>>();
const revisions = new Map<string, number>();
const writes = new Map<string, Promise<void>>();

export function loadSecretStore(uid: string) {
  if (!loading.has(uid))
    loading.set(
      uid,
      (async () => {
        const row = await readVault<SecretStore>(uid, "secret");
        const oldKey = "tract-secret-store:" + uid;
        const legacy = localStorage.getItem(oldKey);
        let value = row.value;
        if (!value && legacy) {
          value = JSON.parse(legacy) as SecretStore;
          await writeVault(uid, "secret", value, 0);
          row.revision++;
          if (localStorage.getItem(oldKey) === legacy)
            localStorage.removeItem(oldKey);
        }
        stores.set(uid, value ?? { chats: [], messages: [], people: [] });
        revisions.set(uid, row.revision);
      })().catch((e) => {
        loading.delete(uid);
        throw e;
      }),
    );
  return loading.get(uid)!;
}
export function readSecretStore(uid: string): SecretStore {
  return structuredClone(
    stores.get(uid) ?? { chats: [], messages: [], people: [] },
  );
}
export function writeSecretStore(uid: string, store: SecretStore) {
  if (!stores.has(uid)) throw new Error("Защищённое хранилище ещё не готово");
  const data = structuredClone(store);
  stores.set(uid, data);
  const next = (writes.get(uid) ?? Promise.resolve())
    .catch(() => {})
    .then(async () => {
      const rev = revisions.get(uid)!;
      await writeVault(uid, "secret", data, rev);
      revisions.set(uid, rev + 1);
    });
  writes.set(uid, next);
  void next.catch(() => window.dispatchEvent(new Event("tract:storage-error")));
  return next;
}
export function flushSecrets(uid: string) {
  return writes.get(uid) ?? Promise.resolve();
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
  // Local messages belong to device-only secret chats. A stored message
  // whose chatId is a server chat (e.g. an invite forged onto a channel id)
  // must never be spliced into that chat's thread.
  const localSecretIds = new Set(
    store.chats
      .filter((chat) => chat.kind === "secret" && !ids.has(chat.id))
      .map((chat) => chat.id),
  );
  for (const message of store.messages)
    if (!seen.has(message.id) && localSecretIds.has(message.chatId))
      messages.push(message);
  messages.sort(
    (a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime(),
  );
  // Device-known peers of drafts/secret chats survive server syncs even
  // before they are contacts. Directory surfaces filter by contactIds, so
  // this never turns them into contacts by itself.
  const knownIds = new Set(snapshot.people.map((p) => p.id));
  const people = [
    ...snapshot.people,
    ...store.people.filter((p) => !knownIds.has(p.id)),
  ];
  return { ...snapshot, chats, messages, people };
}

export function addLocalChat(userId: string, chat: Chat) {
  const store = readSecretStore(userId);
  if (!store.chats.some((item) => item.id === chat.id)) store.chats.push(chat);
  writeSecretStore(userId, store);
  return store;
}

// Unsent direct chats live only on the device until the first message
// materialises them on the server. The id is stable per peer, so reopening
// the same draft returns to the same local conversation (and saved text).
export const draftChatId = (peerId: string) => "draft:" + peerId;
export const isDraftChatId = (id: string) => id.startsWith("draft:");

export function addLocalPerson(userId: string, person: Person) {
  const store = readSecretStore(userId);
  const index = store.people.findIndex((item) => item.id === person.id);
  if (index >= 0) store.people[index] = person;
  else store.people.push(person);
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
  store.messages = store.messages.filter((message) => message.id !== messageId);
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
