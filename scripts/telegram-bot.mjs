#!/usr/bin/env node
// Telegram bot for Tract. It hands out one-time registration links.
//
// The bot is open: anyone who writes to it gets a link. One link opens one
// account, so the bot works as a simple invite gate.
//
// The bot does not touch the database. It asks the app for a link through
// /api/bot/invite and proves itself with TELEGRAM_BOT_SECRET.
//
// Long polling only: no public port, no webhook, no TLS certificate.
//
// The network may give a wrong address for api.telegram.org. The compose file
// pins the working address in extra_hosts for that case.

const token = (process.env.TELEGRAM_BOT_TOKEN || "").trim();
const secret = (process.env.TELEGRAM_BOT_SECRET || "").trim();
const api = (process.env.TRACT_BOT_API || "http://app:3000").replace(/\/+$/, "");
const basePath = (process.env.TRACT_BASE_PATH || "").replace(/\/+$/, "");

if (!token) {
  console.error("telegram-bot: TELEGRAM_BOT_TOKEN is not set");
  process.exit(1);
}
if (!secret) {
  console.error("telegram-bot: TELEGRAM_BOT_SECRET is not set");
  process.exit(1);
}

const HELP = [
  "Бот выдаёт одноразовые ссылки для регистрации в Tract.",
  "",
  "Напишите что угодно или /invite — и получите ссылку.",
  "Ссылка работает один раз и истекает через 24 часа.",
].join("\n");

// A simple guard against floods: 5 links per hour per chat.
const issued = new Map();
const PER_HOUR = 5;

function tooMany(chatId) {
  const now = Date.now();
  const list = (issued.get(String(chatId)) || []).filter((t) => now - t < 3600000);
  issued.set(String(chatId), list);
  return list.length >= PER_HOUR;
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
  if (!chatId) return;
  // Ignore bots and service messages without text.
  if (message.from?.is_bot) return;

  const text = (message.text || "").trim().toLowerCase();
  const command = text.split(/\s/)[0].replace(/@.*$/, "");

  if (command === "/help") {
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
    if (!issued.has(String(chatId))) issued.set(String(chatId), []);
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
