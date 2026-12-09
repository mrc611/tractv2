// 611/1 transport: secret envelopes live only in this process's memory.
// They are never written to PostgreSQL, are deleted as soon as a device
// fetches them, and disappear after a short TTL. A restart or an offline
// recipient loses undelivered envelopes by design.
export type SecretEnvelope = {
  id: string;
  from: string;
  to: string;
  kind: "invite" | "message" | "edit" | "delete" | "chat-delete";
  chatId: string;
  messageId: string | null;
  text: string;
  createdAt: string;
};

export type SecretEnvelopeItem = Omit<SecretEnvelope, "to">;

const TTL_MS = 5 * 60 * 1000;
const MAX_PER_USER = 200;
const MAX_TOTAL = 2000;

type StoredEnvelope = SecretEnvelope & { expiresAt: number };
const store = globalThis as typeof globalThis & {
  __tractSecretRelay?: Map<string, StoredEnvelope[]>;
  __tractSecretRelayTotal?: number;
};
const queues: Map<string, StoredEnvelope[]> = (store.__tractSecretRelay ||=
  new Map<string, StoredEnvelope[]>());

function total() {
  return store.__tractSecretRelayTotal || 0;
}

function setTotal(next: number) {
  store.__tractSecretRelayTotal = Math.max(0, next);
}

function prune(now = Date.now()) {
  let removed = 0;
  for (const [userId, items] of queues) {
    const alive = items.filter((item) => item.expiresAt > now);
    removed += items.length - alive.length;
    if (alive.length) queues.set(userId, alive);
    else queues.delete(userId);
  }
  if (removed) setTotal(total() - removed);
}

function trimTotal() {
  while (total() > MAX_TOTAL) {
    let oldestUser = "";
    let oldest = Number.POSITIVE_INFINITY;
    for (const [userId, items] of queues) {
      const first = items[0];
      if (first && first.expiresAt < oldest) {
        oldest = first.expiresAt;
        oldestUser = userId;
      }
    }
    if (!oldestUser) return;
    const items = queues.get(oldestUser);
    if (!items?.length) return;
    items.shift();
    setTotal(total() - 1);
    if (!items.length) queues.delete(oldestUser);
  }
}

export function putSecret(envelope: SecretEnvelope) {
  prune();
  const now = Date.now();
  // Round the stored timestamp to reduce metadata precision (who/when).
  const rounded = new Date(
    Math.floor(new Date(envelope.createdAt).getTime() / 60000) * 60000,
  ).toISOString();
  let items = queues.get(envelope.to);
  if (!items) {
    items = [];
    queues.set(envelope.to, items);
  }
  items.push({ ...envelope, createdAt: rounded, expiresAt: now + TTL_MS });
  setTotal(total() + 1);
  while (items.length > MAX_PER_USER) {
    items.shift();
    setTotal(total() - 1);
  }
  trimTotal();
}

// One-shot delivery: the recipient's fetch removes the envelopes from memory
// before the response is written. There is no server-side "ack" to retain.
export function takeSecrets(userId: string): SecretEnvelopeItem[] {
  prune();
  const items = queues.get(userId) || [];
  queues.delete(userId);
  setTotal(total() - items.length);
  return items.map((item) => ({
    id: item.id,
    from: item.from,
    kind: item.kind,
    chatId: item.chatId,
    messageId: item.messageId,
    text: item.text,
    createdAt: item.createdAt,
  }));
}
