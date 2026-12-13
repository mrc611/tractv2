#!/usr/bin/env node
// Telegram bot for Tract. It hands out one-time registration links.
//
// The bot is open: anyone who writes to it gets a link. One link opens one
// account, so the bot works as a simple invite gate.
//
// The bot does not touch the database. It asks the app for a link through
// /api/bot/invite and proves itself with TELEGRAM_BOT_SECRET. The app records
// who asked for each link; admins listed in TELEGRAM_BOT_ADMINS can read the
// summary with /stats.
//
// Long polling only: no public port, no webhook, no TLS certificate.
//
// The network may give a wrong address for api.telegram.org. The compose file
// pins the working address in extra_hosts for that case.

const token = (process.env.TELEGRAM_BOT_TOKEN || "").trim();
const secret = (process.env.TELEGRAM_BOT_SECRET || "").trim();
const api = (process.env.TRACT_BOT_API || "http://app:3000").replace(/\/+$/, "");
const basePath = (process.env.TRACT_BASE_PATH || "").replace(/\/+$/, "");
// The owner is always an admin, so /stats can never be locked out by a
// missing or broken TELEGRAM_BOT_ADMINS env on the server. Additional
// admins (usernames or numeric ids) come from the env.
const admins = new Set(
  [
    "marco_611",
    ...(process.env.TELEGRAM_BOT_ADMINS || "").split(/[\s,]+/),
  ]
    .map((v) => v.trim().replace(/^@/, "").toLowerCase())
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

const HELP = [
  "Бот выдаёт одноразовые ссылки для регистрации в Tract.",
  "",
  "Нажмите кнопку \"Получить инвайт\" под полем ввода — и бот пришлёт ссылку.",
  "Ссылка работает один раз и истекает через 24 часа.",
  "",
  "Администратор: /stats — кто получил ссылки и кто зарегистрировался.",
].join("\n");

const WELCOME = [
  "Добро пожаловать в Tract — мессенджер с обычными и секретными чатами.",
  "",
  "Регистрация — только по одноразовой ссылке. Нажмите кнопку ниже, и бот пришлёт вашу ссылку: она действует 24 часа и работает один раз.",
].join("\n");

// Reply keyboard: tapping the button sends its label as a normal message,
// which the handler below treats as an invite request.
const INVITE_KEYBOARD = {
  keyboard: [[{ text: "Получить инвайт" }]],
  resize_keyboard: true,
  one_time_keyboard: false,
};

function isAdmin(from) {
  if (!from) return false;
  if (admins.has(String(from.id))) return true;
  return Boolean(from.username && admins.has(from.username.toLowerCase()));
}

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

async function newInvite(from) {
  const res = await fetch(`${api}${basePath}/api/bot/invite`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-bot-secret": secret },
    body: JSON.stringify({
      telegramId: from?.id ? String(from.id) : "",
      username: from?.username || "",
      name: [from?.first_name, from?.last_name].filter(Boolean).join(" "),
    }),
    signal: AbortSignal.timeout(20000),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.url) throw new Error(data.error || `app answered ${res.status}`);
  return data;
}

async function fetchStats() {
  const res = await fetch(`${api}${basePath}/api/bot/stats`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-bot-secret": secret },
    body: "{}",
    signal: AbortSignal.timeout(20000),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `app answered ${res.status}`);
  return data;
}

function fmtTs(value) {
  return new Date(value).toLocaleString("ru-RU", {
    timeZone: "Europe/Moscow",
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function formatStats(stats) {
  const t = stats.totals || {};
  const issued = Number(t.issued) || 0;
  const used = Number(t.used) || 0;
  const share = issued ? ` (${Math.round((used / issued) * 100)}%)` : "";
  const lines = [
    "Статистика бота",
    `Выдано ссылок: ${issued}`,
    `Зарегистрировались: ${used}${share}`,
    `Ссылка активна: ${Number(t.active) || 0}`,
    `Истекли без регистрации: ${Number(t.expired) || 0}`,
    `Уникальных получателей: ${Number(t.uniquePeople) || 0}`,
  ];
  const recent = stats.recent || [];
  if (recent.length) {
    lines.push("", "Последние ссылки:");
    for (const r of recent) {
      const who = r.username
        ? `@${r.username}`
        : r.name || `id ${r.telegramId || "?"}`;
      let status;
      if (r.usedAt)
        status = `зарегистрирован${r.userHandle ? ` → @${r.userHandle}` : ""}`;
      else if (new Date(r.expiresAt).getTime() > Date.now())
        status = "ждёт регистрации";
      else status = "истекла";
      lines.push(`${fmtTs(r.createdAt)} · ${who} · ${status}`);
    }
  }
  return lines.join("\n").slice(0, 3900);
}

async function handle(message) {
  const chatId = message.chat?.id;
  if (!chatId) return;
  // Ignore bots and service messages without text.
  if (message.from?.is_bot) return;
  const sender = message.from;
  console.log(
    `telegram-bot: message from id=${sender?.id ?? "-"} username=${sender?.username ? "@" + sender.username : "-"} name=${[sender?.first_name, sender?.last_name].filter(Boolean).join(" ") || "-"}`,
  );

  const text = (message.text || "").trim().toLowerCase();
  const command = text.split(/\s/)[0].replace(/@.*$/, "");

  if (command === "/start") {
    await tg("sendMessage", {
      chat_id: chatId,
      text: WELCOME,
      reply_markup: INVITE_KEYBOARD,
    });
    return;
  }
  if (command === "/help") {
    await tg("sendMessage", {
      chat_id: chatId,
      text: HELP,
      reply_markup: INVITE_KEYBOARD,
    });
    return;
  }
  if (command === "/stats") {
    if (!isAdmin(sender)) {
      await tg("sendMessage", {
        chat_id: chatId,
        text: "Статистика доступна только администратору.",
      });
      return;
    }
    try {
      await tg("sendMessage", {
        chat_id: chatId,
        text: formatStats(await fetchStats()),
      });
    } catch (e) {
      console.error("telegram-bot: stats failed", e.message);
      await tg("sendMessage", {
        chat_id: chatId,
        text: "Не удалось получить статистику.",
      });
    }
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
    const invite = await newInvite(sender);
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
    await tg("sendMessage", {
      chat_id: chatId,
      text: "Потеряли ссылку или регистрируете друга? Нажмите кнопку ниже.",
      reply_markup: INVITE_KEYBOARD,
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
