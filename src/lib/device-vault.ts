// Only a non-exportable browser key and authenticated ciphertext go to disk.
// This protects stored values, not a compromised running page.
const utf8 = new TextEncoder();
type Sealed = {
  iv: Uint8Array<ArrayBuffer>;
  body: ArrayBuffer;
  revision: number;
};
type Vault = { db: IDBDatabase; key: CryptoKey };
const opened = new Map<string, Promise<Vault>>();
function completed(tx: IDBTransaction) {
  return new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onabort = () =>
      reject(tx.error || new Error("Запись на устройство не завершена"));
  });
}
async function open(uid: string): Promise<Vault> {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const r = indexedDB.open("tract-private:" + uid, 1);
    r.onupgradeneeded = () => r.result.createObjectStore("vault");
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
  const candidate = await crypto.subtle.generateKey(
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
  const tx = db.transaction("vault", "readwrite"),
    store = tx.objectStore("vault");
  const r = store.get("key");
  r.onsuccess = () => {
    if (!r.result) store.add(candidate, "key");
  };
  await completed(tx);
  return { db, key: r.result || candidate };
}
function vault(uid: string) {
  if (!opened.has(uid))
    opened.set(
      uid,
      open(uid).catch((e) => {
        opened.delete(uid);
        throw e;
      }),
    );
  return opened.get(uid)!;
}
export async function readVault<T>(uid: string, name: string) {
  const { db, key } = await vault(uid);
  const tx = db.transaction("vault"),
    r = tx.objectStore("vault").get("data:" + name);
  await completed(tx);
  const row = r.result as Sealed | undefined;
  if (!row) return { revision: 0, value: undefined };
  const plain = await crypto.subtle.decrypt(
    {
      name: "AES-GCM",
      iv: row.iv,
      additionalData: utf8.encode(uid + ":" + name),
    },
    key,
    row.body,
  );
  return {
    revision: row.revision,
    value: JSON.parse(new TextDecoder().decode(plain)) as T,
  };
}
export async function writeVault(
  uid: string,
  name: string,
  value: unknown,
  revision: number,
) {
  const { db, key } = await vault(uid);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const body = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv, additionalData: utf8.encode(uid + ":" + name) },
    key,
    utf8.encode(JSON.stringify(value)),
  );
  const tx = db.transaction("vault", "readwrite", { durability: "strict" }),
    store = tx.objectStore("vault");
  const id = "data:" + name,
    r = store.get(id);
  r.onsuccess = () => {
    if ((r.result?.revision ?? 0) !== revision) {
      tx.abort();
      return;
    }
    store.put({ body, iv, revision: revision + 1 }, id);
  };
  await completed(tx);
}
