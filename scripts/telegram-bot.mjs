#!/usr/bin/env node
// Telegram bot for Tract. It hands out one-time registration links.
//
// The bot does not touch the database. It asks the app for a link through
// /api/bot/invite and proves itself with TELEGRAM_BOT_SECRET. Only Telegram
// accounts listed in TELEGRAM_BOT_ADMINS may get links: an invite creates a
// real account, so an open bot would be an open registration.
//
// Long polling only: no public port, no webhook, no TLS certificate.

const token = (process.env.TELEGRAM_BOT_TOKEN || "").trim();
const secret = (process.env.TELEGRAM_BOT_SECRET || "").trim();
const api = (process.env.TRACT_BOT_API || "http://app:3000").replace(/\/+$/, "");
const basePath = (process.env.TRACT_BASE_PATH || "").replace(/\/+$/, "");
const admins = new Set(
  (process.env.TELEGRAM_BOT_ADMINS || "")
    .split(/[\s,]+/)
    .map((id) => id.trim())
    .filter(Boolean),
);

if (!token) {
  console.error("telegram-bot: TELEGRAM_BOT_TOKEN is not set");
  process.exit(1);
}
if (!secret) {
  console.error("telegram-bot: TELEGRAM_BOT_SECRET is not set");
  process.exit(1);
}
if (!admins.size)
  console.warn("telegram-bot: TELEGRAM_BOT_ADMINS is empty, every request will be refused");

const HELP = [
  "Бот выдаёт одноразовые ссылки для регистрации в Tract.",
  "",
  "/invite — новая ссылка (одна регистрация)",
  "/help — эта подсказка",
  "",
  "Ссылка работает один раз и истекает через 24 часа.",
].join("\n");

// A simple guard against accidental floods: 10 links per hour per chat.
const issued = new Map();

function allowed(chatId) {
  return admins.has(String(chatId));
}

function tooMany(chatId) {
  const now = Date.now();
  const list = (issued.get(String(chatId)) || []).filter((t) => now - t < 3600000);
  issued.set(String(chatId), list);
  return list.length >= 10;
}

async function tg(method, payload) {
  const res = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(20000),
  });
  const data = await res.json().catch(() => ({}));
  if (!data.ok) console.error(`telegram-bot: ${method} failed`, data.description || res.status);
  return data;
}

async function newInvite() {
  const res = await fetch(`${api}${basePath}/api/bot/invite`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-bot-secret": secret },
    body: "{}",
    signal: AbortSignal.timeout(20000),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.url) throw new Error(data.error || `app answered ${res.status}`);
  return data;
}

async function handle(message) {
  const chatId = message.chat?.id;
  const fromId = message.from?.id;
  if (!chatId) return;
  const text = (message.text || "").trim().toLowerCase();
  const command = text.split(/\s/)[0].replace(/@.*$/, "");

  if (!allowed(fromId)) {
    // Show the numeric id so the owner can add it to TELEGRAM_BOT_ADMINS.
    await tg("sendMessage", {
      chat_id: chatId,
      text: `Доступ закрыт.\nВаш Telegram ID: ${fromId}\nПередайте его владельцу Tract.`,
    });
    return;
  }

  if (command === "/start" || command === "/help") {
    await tg("sendMessage", { chat_id: chatId, text: HELP });
    return;
  }
  if (command !== "/invite" && command !== "/new") {
    await tg("sendMessage", { chat_id: chatId, text: HELP });
    return;
  }
  if (tooMany(chatId)) {
    await tg("sendMessage", {
      chat_id: chatId,
      text: "Слишком много ссылок за час. Попробуйте позже.",
    });
    return;
  }

  try {
    const invite = await newInvite();
    issued.get(String(chatId)).push(Date.now());
    const until = new Date(invite.expiresAt).toLocaleString("ru-RU", {
      timeZone: "Europe/Moscow",
    });
    await tg("sendMessage", {
      chat_id: chatId,
      text: `Ссылка для регистрации (действует до ${until} МСК, один раз):\n\n${invite.url}`,
      reply_markup: {
        inline_keyboard: [[{ text: "Открыть Tract", url: invite.url }]],
      },
    });
  } catch (e) {
    console.error("telegram-bot: invite failed", e.message);
    await tg("sendMessage", {
      chat_id: chatId,
      text: `Не удалось создать ссылку: ${e.message}`,
    });
  }
}

let offset = 0;
let stopping = false;
for (const signal of ["SIGINT", "SIGTERM"])
  process.on(signal, () => {
    stopping = true;
  });

console.log("telegram-bot: polling started");
while (!stopping) {
  try {
    const res = await fetch(
      `https://api.telegram.org/bot${token}/getUpdates?timeout=50&offset=${offset}`,
      { signal: AbortSignal.timeout(70000) },
    );
    const data = await res.json().catch(() => ({}));
    if (!data.ok) {
      console.error("telegram-bot: getUpdates failed", data.description || res.status);
      await new Promise((r) => setTimeout(r, 5000));
      continue;
    }
    for (const update of data.result || []) {
      offset = Math.max(offset, update.update_id + 1);
      if (update.message) {
        await handle(update.message);
      }
    }
  } catch (e) {
    if (e.name === "AbortError" || e.name === "TimeoutError") continue;
    console.error("telegram-bot: network error", e.message);
    await new Promise((r) => setTimeout(r, 5000));
  }
}
console.log("telegram-bot: stopped");
