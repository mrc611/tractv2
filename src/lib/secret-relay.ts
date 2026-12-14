// Secret-chat transport: envelopes live only in this process's memory.
// They are never written to PostgreSQL, are deleted as soon as the target
// device fetches them, and disappear after a short TTL. A restart or an
// offline recipient loses undelivered envelopes by design.
//
// Multi-device: queues are per (user, device) so several devices of the same
// account can fetch independently without stealing each other's one-shot
// envelopes. Each envelope carries a global sequence number so merging the
// legacy queue with a device queue preserves invite-before-message order.
export type SecretEnvelope = {
  id: string;
  from: string;
  fromDeviceId?: string | null;
  to: string;
  toDeviceId?: string | null;
  kind: "invite" | "message" | "edit" | "delete" | "chat-delete";
  chatId: string;
  messageId: string | null;
  text: string;
  createdAt: string;
};

export type SecretEnvelopeItem = Omit<SecretEnvelope, "to">;

const TTL_MS = 5 * 60 * 1000;
// A chat-delete envelope carries no content (just a random chat id and the
// two user ids), so it may outlive the message TTL: a peer who was offline
// when the chat was deleted still gets the removal on their next visit
// instead of keeping a conversation that no longer exists on this side.
const CHAT_DELETE_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const MAX_PER_QUEUE = 200;
const MAX_TOTAL = 5000;

type StoredEnvelope = SecretEnvelope & { expiresAt: number; seq: number };
const store = globalThis as typeof globalThis & {
  __tractSecretRelay?: Map<string, StoredEnvelope[]>;
  __tractSecretRelayTotal?: number;
  __tractSecretRelaySeq?: number;
};
const queues: Map<string, StoredEnvelope[]> = (store.__tractSecretRelay ||=
  new Map<string, StoredEnvelope[]>());

const queueKey = (userId: string, deviceId?: string | null) =>
  userId + "\u0000" + (deviceId || "");

function total() {
  return store.__tractSecretRelayTotal || 0;
}

function setTotal(next: number) {
  store.__tractSecretRelayTotal = Math.max(0, next);
}

function nextSeq() {
  store.__tractSecretRelaySeq = (store.__tractSecretRelaySeq || 0) + 1;
  return store.__tractSecretRelaySeq;
}

function prune(now = Date.now()) {
  let removed = 0;
  for (const [key, items] of queues) {
    const alive = items.filter((item) => item.expiresAt > now);
    removed += items.length - alive.length;
    if (alive.length) queues.set(key, alive);
    else queues.delete(key);
  }
  if (removed) setTotal(total() - removed);
}

function trimTotal() {
  while (total() > MAX_TOTAL) {
    let oldestKey = "";
    let oldest = Number.POSITIVE_INFINITY;
    for (const [key, items] of queues) {
      const first = items[0];
      if (first && first.seq < oldest) {
        oldest = first.seq;
        oldestKey = key;
      }
    }
    if (!oldestKey) return;
    const items = queues.get(oldestKey);
    if (!items?.length) return;
    items.shift();
    setTotal(total() - 1);
    if (!items.length) queues.delete(oldestKey);
  }
}

export function putSecret(envelope: SecretEnvelope) {
  prune();
  const now = Date.now();
  // Round the stored timestamp to reduce metadata precision (who/when).
  const rounded = new Date(
    Math.floor(new Date(envelope.createdAt).getTime() / 60000) * 60000,
  ).toISOString();
  const key = queueKey(envelope.to, envelope.toDeviceId);
  let items = queues.get(key);
  if (!items) {
    items = [];
    queues.set(key, items);
  }
  items.push({
    ...envelope,
    createdAt: rounded,
    expiresAt:
      now + (envelope.kind === "chat-delete" ? CHAT_DELETE_TTL_MS : TTL_MS),
    seq: nextSeq(),
  });
  setTotal(total() + 1);
  while (items.length > MAX_PER_QUEUE) {
    items.shift();
    setTotal(total() - 1);
  }
  trimTotal();
}

// One-shot delivery for one or more queues of this user: fetching removes
// the envelopes from memory before the response is written. There is no
// server-side "ack" to retain.
export function takeSecrets(
  userId: string,
  deviceIds?: (string | null)[] | null,
): SecretEnvelopeItem[] {
  prune();
  const wanted =
    deviceIds && deviceIds.length ? deviceIds : [null];
  const taken: StoredEnvelope[] = [];
  for (const deviceId of wanted) {
    const key = queueKey(userId, deviceId);
    const items = queues.get(key) || [];
    queues.delete(key);
    setTotal(total() - items.length);
    taken.push(...items);
  }
  taken.sort((a, b) => a.seq - b.seq);
  return taken.map((item) => ({
    id: item.id,
    from: item.from,
    fromDeviceId: item.fromDeviceId || null,
    toDeviceId: item.toDeviceId || null,
    kind: item.kind,
    chatId: item.chatId,
    messageId: item.messageId,
    text: item.text,
    createdAt: item.createdAt,
  }));
}
