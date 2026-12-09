"use client";

// Блокировка приложения кодом (как «Пасс-код» в Telegram iOS).
// Хеш хранится в localStorage устройства — как ключ в нативном Keychain — и
// никогда не уходит с клиента. Сервер дублирует хеш в users.passcode_hash,
// чтобы код не пропадал после очистки localStorage или смены браузера.

const ITERATIONS = 100_000;
const KEY_BITS = 256;
const MAX_FAILS = 5;
// Откат блокировки после неверных попыток (мс): 5 → 1 мин, 6 → 5 мин, 7+ → 15 мин.
const BACKOFF_MS = [60_000, 5 * 60_000, 15 * 60_000];

export function passcodeKey(userId: string) {
  return `tract-passcode:${userId}`;
}

export const PASSCODE_DIGITS = 4;

type Stored = {
  alg: "pbkdf2";
  digits: number;
  salt: string; // hex
  iterations: number;
  key: string; // hex, derived key
  fails: number;
  lockUntil: number; // ms
};

function readStored(userId: string): Stored | null {
  try {
    const raw = localStorage.getItem(passcodeKey(userId));
    if (!raw) return null;
    const s = JSON.parse(raw) as Stored;
    // Записи прошлой версии (6 цифр) больше не подходят: код теперь 4-значный.
    // Возвращаем null, чтобы человек мог задать новый код, а не оказался заперт.
    if (s.alg !== "pbkdf2" || !s.salt || !s.key || s.digits !== PASSCODE_DIGITS) {
      return null;
    }
    return s;
  } catch {
    return null;
  }
}

function writeStored(userId: string, stored: Stored) {
  try {
    localStorage.setItem(passcodeKey(userId), JSON.stringify(stored));
  } catch {
    /* Storage unavailable: app remains usable without a lock. */
  }
}

export function removePasscode(userId: string) {
  try {
    localStorage.removeItem(passcodeKey(userId));
  } catch {}
}

export function hasPasscode(userId: string) {
  return Boolean(readStored(userId));
}

// Автоблокировка: через сколько минут бездействия (или ухода в фон)
// приложение блокируется кодом. -1 — никогда, 0 — сразу при уходе в фон.
export const AUTO_LOCK_OPTIONS = [0, 1, 2, 5, 30, 60, -1] as const;
export type AutoLockMinutes = (typeof AUTO_LOCK_OPTIONS)[number];

function autoLockKey(userId: string) {
  return `tract-autolock:${userId}`;
}

export function getAutoLock(userId: string): AutoLockMinutes {
  try {
    const raw = localStorage.getItem(autoLockKey(userId));
    if (raw === null) return 5;
    const n = Number(raw);
    if (!Number.isFinite(n)) return 5;
    if (n === -1) return -1;
    if (AUTO_LOCK_OPTIONS.includes(n as AutoLockMinutes))
      return n as AutoLockMinutes;
    return 5;
  } catch {
    return 5;
  }
}

export function setAutoLock(userId: string, minutes: AutoLockMinutes) {
  try {
    localStorage.setItem(autoLockKey(userId), String(minutes));
  } catch {
    /* ignore */
  }
}

export function autoLockLabel(minutes: AutoLockMinutes) {
  if (minutes === -1) return "Никогда";
  if (minutes === 0) return "Сразу";
  if (minutes === 1) return "1 минута";
  if (minutes >= 2 && minutes <= 4) return `${minutes} минуты`;
  if (minutes === 5) return "5 минут";
  if (minutes < 60) return `${minutes} минут`;
  return "1 час";
}

async function deriveKey(passcode: string, salt: ArrayBuffer) {
  const enc = new TextEncoder();
  const material = await crypto.subtle.importKey(
    "raw",
    enc.encode(passcode),
    "PBKDF2",
    false,
    ["deriveBits"],
  );
  return crypto.subtle.deriveBits(
    { name: "PBKDF2", salt, iterations: ITERATIONS, hash: "SHA-256" },
    material,
    KEY_BITS,
  );
}
function hex(buf: ArrayBuffer) {
  return Array.from(new Uint8Array(buf))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

// Constant-ish compare for two hex strings of equal length.
function constEq(a: string, b: string) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export async function setPasscode(userId: string, passcode: string) {
  if (!/^\d{4}$/.test(passcode)) {
    throw new Error("Код должен состоять из 4 цифр");
  }
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const key = hex(await deriveKey(passcode, salt.buffer));
  writeStored(userId, {
    alg: "pbkdf2",
    digits: PASSCODE_DIGITS,
    salt: hex(salt.buffer),
    iterations: ITERATIONS,
    key,
    fails: 0,
    lockUntil: 0,
  });
}

// Проверяет код. При успехе сбрасывает счётчик неудач. При неудаче увеличивает
// его и, после MAX_FAILS, ставит временную блокировку.
export async function verifyPasscode(
  userId: string,
  passcode: string,
): Promise<{ ok: boolean; lockUntilMs?: number }> {
  if (!/^\d{4}$/.test(passcode)) return { ok: false };
  const stored = readStored(userId);
  if (!stored) return { ok: false };
  const now = Date.now();
  if (stored.lockUntil > now) {
    return { ok: false, lockUntilMs: stored.lockUntil };
  }
  const saltB = new Uint8Array(
    stored.salt.match(/[\da-f]{2}/g)!.map((h) => parseInt(h, 16)),
  );
  const candidate = hex(await deriveKey(passcode, saltB.buffer));
  if (constEq(candidate, stored.key)) {
    writeStored(userId, { ...stored, fails: 0, lockUntil: 0 });
    return { ok: true };
  }
  const next = { ...stored, fails: stored.fails + 1, lockUntil: 0 };
  if (next.fails >= MAX_FAILS) {
    next.lockUntil = now + BACKOFF_MS[Math.min(next.fails - MAX_FAILS, 2)];
  }
  writeStored(userId, next);
  return { ok: false, lockUntilMs: next.lockUntil || undefined };
}

export function lockRemaining(userId: string) {
  const stored = readStored(userId);
  if (!stored || stored.lockUntil <= Date.now()) return 0;
  return stored.lockUntil - Date.now();
}
