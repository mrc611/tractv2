import { api } from "./types";
import {
  ENVELOPE_PREFIX,
  LEGACY_ENVELOPE_PREFIX,
  ENVELOPE_RE,
  PROTOCOL_NAME,
  LEGACY_PROTOCOL_NAME,
} from "./protocol";
const b64 = (a: ArrayBuffer) => {
  const bytes = new Uint8Array(a);
  let result = "";
  for (let i = 0; i < bytes.length; i += 8192)
    result += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return btoa(result);
};
const bytes = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const ids = new Map<string, Promise<CryptoKeyPair>>();
// A device id is derived from this device's own public key (first 16 bytes
// of its SHA-256, hex). The same browser identity therefore always maps to
// the same device slot even if localStorage is cleared, while a fresh
// browser/device gets a different identity and hence a different slot. No
// server-side slot ever has to be overwritten or hijacked to log in here.
export async function deviceIdFromPublicKey(publicKey: string): Promise<string> {
  const hash = await crypto.subtle.digest("SHA-256", bytes(publicKey));
  return Array.from(new Uint8Array(hash))
    .slice(0, 16)
    .map((x) => x.toString(16).padStart(2, "0"))
    .join("");
}
export async function currentDeviceId(id: string): Promise<string | null> {
  try {
    const cached = localStorage.getItem("tract-device-id:" + id);
    if (cached && /^[a-z0-9-]{1,80}$/i.test(cached)) return cached;
  } catch {}
  const pub = await localPublicKey(id);
  if (!pub) return null;
  const deviceId = await deviceIdFromPublicKey(pub);
  try {
    localStorage.setItem("tract-device-id:" + id, deviceId);
  } catch {}
  return deviceId;
}
function identity(id: string): Promise<CryptoKeyPair> {
  if (!ids.has(id))
    ids.set(
      id,
      (async () => {
        if (!crypto.subtle || !window.indexedDB)
          throw new Error("Секретным чатам нужен HTTPS и современный браузер");
        const store = await new Promise<IDBDatabase>((res, rej) => {
          const r = indexedDB.open("tract-device-keys", 1);
          r.onupgradeneeded = () => r.result.createObjectStore("identities");
          r.onsuccess = () => res(r.result);
          r.onerror = () => rej(r.error);
        });
        const pair = await new Promise<CryptoKeyPair | undefined>(
          (res, rej) => {
            const r = store
              .transaction("identities")
              .objectStore("identities")
              .get(id);
            r.onsuccess = () => res(r.result);
            r.onerror = () => rej(r.error);
          },
        );
        if (pair) {
          store.close();
          return pair;
        }
        const generated = (await crypto.subtle.generateKey(
          { name: "X25519" },
          false,
          ["deriveBits"],
        )) as CryptoKeyPair;
        try {
          await new Promise<void>((res, rej) => {
            const tx = store.transaction("identities", "readwrite");
            // add(), not put(): if another tab/context created the identity
            // first, adopt the stored pair instead of overwriting it — an
            // unconditional put destroyed the private key matching the
            // already-published public key.
            tx.objectStore("identities").add(generated, id);
            tx.oncomplete = () => res();
            tx.onerror = () => rej(tx.error);
          });
          store.close();
          return generated;
        } catch {
          const stored = await new Promise<CryptoKeyPair | undefined>(
            (res, rej) => {
              const r = store
                .transaction("identities")
                .objectStore("identities")
                .get(id);
              r.onsuccess = () => res(r.result);
              r.onerror = () => rej(r.error);
            },
          );
          store.close();
          return stored ?? generated;
        }
      })(),
    );
  return ids.get(id)!;
}
export async function localPublicKey(id: string): Promise<string | null> {
  if (!window.indexedDB) return null;
  return new Promise<string | null>((resolve) => {
    const request = indexedDB.open("tract-device-keys", 1);
    request.onupgradeneeded = () =>
      request.result.createObjectStore("identities");
    request.onsuccess = () => {
      const database = request.result;
      if (!database.objectStoreNames.contains("identities")) {
        database.close();
        resolve(null);
        return;
      }
      const read = database
        .transaction("identities")
        .objectStore("identities")
        .get(id);
      read.onsuccess = async () => {
        const pair = read.result as CryptoKeyPair | undefined;
        database.close();
        if (!pair?.publicKey) {
          resolve(null);
          return;
        }
        resolve(b64(await crypto.subtle.exportKey("raw", pair.publicKey)));
      };
      read.onerror = () => {
        database.close();
        resolve(null);
      };
    };
    request.onerror = () => resolve(null);
  });
}
export async function hasDeviceIdentity(id: string) {
  if (!window.indexedDB) return false;
  return new Promise<boolean>((resolve) => {
    const request = indexedDB.open("tract-device-keys", 1);
    request.onupgradeneeded = () =>
      request.result.createObjectStore("identities");
    request.onsuccess = () => {
      const database = request.result;
      if (!database.objectStoreNames.contains("identities")) {
        database.close();
        resolve(false);
        return;
      }
      const read = database
        .transaction("identities")
        .objectStore("identities")
        .get(id);
      read.onsuccess = () => {
        database.close();
        resolve(Boolean(read.result));
      };
      read.onerror = () => {
        database.close();
        resolve(false);
      };
    };
    request.onerror = () => resolve(false);
  });
}
// Registers this device's public key as an additional device identity for
// the account. Any number of devices may be registered; registering a new
// one never replaces or invalidates the keys of the devices already there.
// `existing` is accepted only for call-site compatibility and ignored.
const publishedDevices = new Set<string>();
export async function publishKey(id: string, _existing?: string | null) {
  const pair = await identity(id),
    key = b64(await crypto.subtle.exportKey("raw", pair.publicKey));
  const deviceId = await deviceIdFromPublicKey(key);
  try {
    localStorage.setItem("tract-device-id:" + id, deviceId);
  } catch {}
  // Registration is idempotent, so once it succeeded in this page load a
  // repeat call (e.g. before every secret send) is a no-op. A fresh load
  // re-registers, which also revives a slot evicted server-side.
  const cacheKey = id + ":" + deviceId;
  if (publishedDevices.has(cacheKey)) return key;
  await api("device-key", { deviceId, publicKey: key });
  publishedDevices.add(cacheKey);
  return key;
}
// 611/1 is the wire protocol for secret chats: X25519 identity keys,
// HKDF-SHA-256 bound to the chat id, and AES-256-GCM with the chat id as
// associated data. The same string is documented in docs/611-protocol.md.

const protocolAad = (protocol: string, chat: string) =>
  new TextEncoder().encode(protocol + "|" + chat);

// Trust-on-first-use pins are kept per peer device id: a chat can learn the
// keys of several of the peer's devices over time, and each device slot is
// only ever allowed its first-seen key. Older clients stored a single raw
// key string; that is read back as the "legacy" slot.
function readPinned(id: string, chat: string): Record<string, string> {
  try {
    const raw = localStorage.getItem("tract-trust:" + id + ":" + chat);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed))
      return parsed as Record<string, string>;
    return {};
  } catch {
    try {
      const raw = localStorage.getItem("tract-trust:" + id + ":" + chat);
      return raw ? { legacy: raw } : {};
    } catch {
      return {};
    }
  }
}
function pinPeerKey(
  id: string,
  chat: string,
  peerDeviceId: string | null | undefined,
  peer: string | null,
) {
  if (!peer) return;
  const slot = peerDeviceId || "legacy";
  const pinned = readPinned(id, chat);
  if (pinned[slot] && pinned[slot] !== peer)
    throw new Error(
      "Ключ устройства собеседника изменился. Создайте новый секретный чат после проверки.",
    );
  pinned[slot] = peer;
  try {
    localStorage.setItem(
      "tract-trust:" + id + ":" + chat,
      JSON.stringify(pinned),
    );
  } catch {}
}

export type SecretDeviceTarget = { id: string; publicKey: string };

// Legacy 611/1: static X25519 shared secret, kept only to decrypt old envelopes.
async function sharedLegacy(
  id: string,
  peer: string | null,
  chat: string,
  peerDeviceId?: string | null,
) {
  if (!peer)
    throw new Error(
      "Подождите, пока собеседник войдёт в Tract: для шифрования нужен ключ его устройства.",
    );
  pinPeerKey(id, chat, peerDeviceId, peer);
  const pair = await identity(id),
    pub = await crypto.subtle.importKey(
      "raw",
      bytes(peer),
      { name: "X25519" },
      false,
      [],
    ),
    bits = await crypto.subtle.deriveBits(
      { name: "X25519", public: pub },
      pair.privateKey,
      256,
    ),
    key = await crypto.subtle.importKey("raw", bits, "HKDF", false, [
      "deriveKey",
    ]);
  const derived = await crypto.subtle.deriveKey(
    {
      name: "HKDF",
      hash: "SHA-256",
      salt: new TextEncoder().encode(LEGACY_PROTOCOL_NAME + ":" + chat),
      info: new TextEncoder().encode("Tract 611 Secret Chat v1"),
    },
    key,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
  return derived;
}

// 611/2: per-message ephemeral X25519 key. The sender discards the ephemeral
// private key after sealing. The recipient key is static, so archived
// ciphertext is not protected against later compromise of that key.
export async function encrypt(
  id: string,
  peer: string | null,
  chat: string,
  text: string,
  peerDeviceId?: string | null,
) {
  if (!peer)
    throw new Error(
      "Подождите, пока собеседник войдёт в Tract: для шифрования нужен ключ его устройства.",
    );
  // A private transport context includes a unique event ID. Keep one
  // fingerprint per room/device instead of leaking an entry per message.
  const scope = chat.startsWith('["tract-private-v1",') ? JSON.parse(chat)[1] : chat;
  pinPeerKey(id, scope, peerDeviceId, peer);
  const eph = (await crypto.subtle.generateKey(
    { name: "X25519" },
    true,
    ["deriveBits"],
  )) as CryptoKeyPair;
  const ephPubRaw = await crypto.subtle.exportKey("raw", eph.publicKey);
  const ephPubB64 = b64(ephPubRaw);
  const peerPub = await crypto.subtle.importKey(
    "raw",
    bytes(peer),
    { name: "X25519" },
    false,
    [],
  );
  const bits = await crypto.subtle.deriveBits(
    { name: "X25519", public: peerPub },
    eph.privateKey,
    256,
  );
  const hkdf = await crypto.subtle.importKey("raw", bits, "HKDF", false, [
    "deriveKey",
  ]);
  const key = await crypto.subtle.deriveKey(
    {
      name: "HKDF",
      hash: "SHA-256",
      salt: new TextEncoder().encode(PROTOCOL_NAME + ":" + chat),
      info: new TextEncoder().encode("Tract 611 Secret Chat v2"),
    },
    hkdf,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt"],
  );
  const iv = crypto.getRandomValues(new Uint8Array(12));
  // The terminator doubles as the truncation marker on decrypt, so an
  // embedded NUL would cut the text short; reject it up front. Padding is
  // measured in encoded bytes, not UTF-16 code units.
  if (text.includes("\u0000"))
    throw new Error("Сообщение содержит недопустимый символ");
  const encoder = new TextEncoder();
  const terminated = text + "\u0000";
  const padded = terminated + " ".repeat((256 - encoder.encode(terminated).length % 256) % 256);
  const sealed = await crypto.subtle.encrypt(
    {
      name: "AES-GCM",
      iv,
      additionalData: protocolAad(PROTOCOL_NAME, chat),
    },
    key,
          encoder.encode(padded),
    );
  // Pad to a fixed block size to hide message length (metadata).
  return `${ENVELOPE_PREFIX}${ephPubB64}.${b64(iv.buffer)}.${b64(sealed)}`;
}

// Encrypts one independent envelope copy for every target device. A
// recipient device can only open the copy sealed to its own key; the copies
// for the peer's other devices (and for the sender's own other devices, used
// as sync copies) are opaque to it.
export async function encryptForDevices(
  id: string,
  devices: SecretDeviceTarget[],
  chat: string,
  text: string,
): Promise<{ deviceId: string; text: string }[]> {
  const out: { deviceId: string; text: string }[] = [];
  for (const device of devices)
    out.push({
      deviceId: device.id,
      text: await encrypt(id, device.publicKey, chat, text, device.id),
    });
  return out;
}

export async function decrypt(
  id: string,
  peer: string | null,
  chat: string,
  cipher: string,
  peerDeviceId?: string | null,
) {
  if (cipher.startsWith(LEGACY_ENVELOPE_PREFIX)) {
    const match = /^611\.1\.([A-Za-z0-9+/=]+)\.([A-Za-z0-9+/=]+)$/.exec(
      cipher,
    );
    if (!match) throw new Error("Некорректный формат 611/1");
    const [, iv, body] = match;
    const key = await sharedLegacy(id, peer, chat, peerDeviceId);
    return new TextDecoder().decode(
      await crypto.subtle.decrypt(
        {
          name: "AES-GCM",
          iv: bytes(iv),
          additionalData: protocolAad(LEGACY_PROTOCOL_NAME, chat),
        },
        key,
        bytes(body),
      ),
    );
  }
  if (!cipher.startsWith(ENVELOPE_PREFIX))
    throw new Error("Некорректный формат 611/2");
  const parts = cipher.slice(ENVELOPE_PREFIX.length).split(".");
  if (parts.length !== 3) throw new Error("Некорректный формат 611/2");
  const [ephPubB64, ivB64, bodyB64] = parts;
  // 611/2 does not use the sender's long-term key at all; the pin only
  // records which of the peer's devices sent, when the caller knows it.
  // Callers without a device id (render-time fallback) skip pinning rather
  // than rejecting a message that came from a non-primary device.
  if (peer && peerDeviceId) pinPeerKey(id, chat, peerDeviceId, peer);
  const pair = await identity(id);
  const ephPub = await crypto.subtle.importKey(
    "raw",
    bytes(ephPubB64),
    { name: "X25519" },
    false,
    [],
  );
  const bits = await crypto.subtle.deriveBits(
    { name: "X25519", public: ephPub },
    pair.privateKey,
    256,
  );
  const hkdf = await crypto.subtle.importKey("raw", bits, "HKDF", false, [
    "deriveKey",
  ]);
  const key = await crypto.subtle.deriveKey(
    {
      name: "HKDF",
      hash: "SHA-256",
      salt: new TextEncoder().encode(PROTOCOL_NAME + ":" + chat),
      info: new TextEncoder().encode("Tract 611 Secret Chat v2"),
    },
    hkdf,
    { name: "AES-GCM", length: 256 },
    false,
    ["decrypt"],
  );
  const raw = new TextDecoder().decode(
    await crypto.subtle.decrypt(
      {
        name: "AES-GCM",
        iv: bytes(ivB64),
        additionalData: protocolAad(PROTOCOL_NAME, chat),
      },
      key,
      bytes(bodyB64),
    ),
  );
  const idx = raw.indexOf("\u0000");
  return idx >= 0 ? raw.slice(0, idx) : raw;
}
export async function fingerprint(key: string) {
  const hash = await crypto.subtle.digest("SHA-256", bytes(key));
  return Array.from(new Uint8Array(hash))
    .slice(0, 16)
    .map((x) => x.toString(16).padStart(2, "0"))
    .join("")
    .toUpperCase()
    .match(/.{4}/g)
    ?.join(" ");
}
