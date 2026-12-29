import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import type { Message, Chat, Snapshot } from "../src/lib/types";
import {
  postPrivate,
  pumpPrivate,
  mergePrivate,
  privateAction,
} from "../src/lib/private-chat";
import { readVault, writeVault } from "../src/lib/device-vault";
import { cleanMedia, cleanDocument } from "../src/lib/clean-upload";
import { currentDeviceId, publishKey } from "../src/lib/secret";

async function run() {
  const ls = new Map<string, string>();
  Object.defineProperties(globalThis, {
    window: { value: globalThis },
    navigator: { value: { onLine: true }, configurable: true },
    localStorage: {
      value: {
        getItem: (k: string) => ls.get(k) ?? null,
        setItem: (k: string, v: string) => ls.set(k, v),
      },
    },
  });
  const chat = {
    kind: "direct",
    id: crypto.randomUUID(),
    memberIds: ["alice", "bob"],
  } as Chat;
  const saved = { kind: "saved", id: "saved", memberIds: ["alice"] } as Chat;
  const sample = "private-test-611";
  const m = {
    id: crypto.randomUUID(),
    senderId: "alice",
    text: sample,
    chatId: chat.id,
    type: "file",
    media: "data:text/plain;base64," + btoa("A".repeat(150000)),
    fileName: "document.txt",
    duration: 0,
    createdAt: new Date().toISOString(),
  } as Message;
  const packets: Record<string, unknown>[] = [];
  let acks = 0;
  globalThis.fetch = async (_, opts) => {
    const body = JSON.parse(String(opts?.body));
    assert(!String(opts?.body).includes(sample));
    if (body.action === "private-send") {
      packets.push({
        from: "alice",
        id: body.id,
        device: body.device,
        cipher: body.cipher,
        chat: body.chatId,
      });
    } else if (body.action === "private-fetch")
      return Response.json({
        items: body.device === (await currentDeviceId("bob")) ? packets : [],
      });
    else if (body.action === "private-ack") {
      const row = await readVault<{ messages: Message[] }>("bob", "history");
      assert.equal(row.value?.messages[0].text, sample);
      acks++;
    } else assert.equal(body.action, "device-key");
    return Response.json({ ok: true });
  };
  const people = await Promise.all(
    ["alice", "bob"].map(async (id) => {
      const publicKey = await publishKey(id);
      return {
        id,
        publicKey,
        devices: [{ id: await currentDeviceId(id), publicKey }],
      };
    }),
  );
  const snap = (id: string) =>
    ({
      me: { id },
      messages: [],
      chats: [chat, saved],
      people,
    }) as unknown as Snapshot;
  const a = snap("alice"),
    b = snap("bob");
  await postPrivate(a, chat, { op: "send", message: m });
  assert.equal(mergePrivate(a).messages[0].pending, true);
  await pumpPrivate(a);
  assert.equal(packets.length, 1);
  await pumpPrivate(b);
  await pumpPrivate(b);
  assert.equal(acks, 2);
  assert.equal(mergePrivate(b).messages.length, 1);
  assert.equal(mergePrivate(b).messages[0].media, m.media);
  await privateAction(mergePrivate(b), "save-message", { id: m.id });
  assert.equal(mergePrivate(b).messages.length, 2);
  assert(!JSON.stringify([...ls]).includes(sample));
  await assert.rejects(writeVault("alice", "history", {}, 0));
  await assert.rejects(cleanDocument(new File(["bad"], "report.bin")));
  if (process.argv[2]) {
    const media = await cleanMedia(
      new Blob([await readFile(process.argv[2])], { type: "video/mp4" }),
    );
    const bytes = Buffer.from(await media.arrayBuffer());
    assert(!bytes.includes(sample));
    await writeFile(process.argv[3], bytes);
  }
  console.log(
    "PASS encrypted delivery, duplicate fetch, durable ACK, saved messages, stale-write guard, upload policy",
  );
}
run().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
