"use client";

// Блокировка приложения кодом (как «Пасс-код» в Telegram iOS).
// Чисто локальная механика, как Local Passcode в Telegram: хеш хранится в
// localStorage только этого устройства — как ключ в нативном Keychain —
// никогда не уходит с клиента, и сервер о нём не знает. На новом
// устройстве код не появится сам: его включают отдельно на каждом
// устройстве. Забыт код — выход из аккаунта на этом устройстве
// (секретные чаты устройства при этом теряются, как в Telegram).

const ITERATIONS = 100_000;
const KEY_BITS = 256;
const MAX_FAILS = 5;
// Откат блокировки после неверных попыток (мс): 5 → 1 мин, 6 → 5 мин, 7+ → 15 мин.
const BACKOFF_MS = [60_000, 5 * 60_000, 15 * 60_000];

export function passcodeKey(userId: string) {
  return `tract-passcode:${userId}`;
}

// Виды кода-пароля, как в Telegram iOS: 6 цифр (по умолчанию), 4 цифры или
// буквенно-цифровой пароль. Тип хранится в записи устройства и в отдельной
// локальной настройке, чтобы экран разблокировки знал, что показывать.
export type PasscodeType = "pin6" | "pin4" | "alnum";
export const PASSCODE_LENGTHS: Record<"pin4" | "pin6", number> = {
  pin4: 4,
  pin6: 6,
};
export const PASSCODE_DIGITS = 4;

export function isValidPasscode(code: string, type: PasscodeType): boolean {
  if (type === "pin4") return /^\d{4}$/.test(code);
  if (type === "pin6") return /^\d{6}$/.test(code);
  if (code.length < 4 || code.length > 64 || !/^[A-Za-z0-9]+$/.test(code))
    return false;
  // Чисто цифровой пароль законной длины — это pin4/pin6, а не alnum:
  // иначе экран разблокировки не мог бы понять, каким типом вводить код.
  return !/^\d+$/.test(code) || code.length === 4 || code.length === 6;
}

type Stored = {
  alg: "pbkdf2";
  kind?: PasscodeType;
  digits: number;
  salt: string; // hex
  iterations: number;
  key: string; // hex, derived key
  fails: number;
  lockUntil: number; // ms
};

// When localStorage writes fail (quota, private mode), the record lives
// here for the session so the lock, fail counter and lockout keep working
// instead of silently disabling the passcode.
const memStored = new Map<string, Stored>();

function readStored(userId: string): Stored | null {
  const mem = memStored.get(userId);
  if (mem) return mem;
  try {
    const raw = localStorage.getItem(passcodeKey(userId));
    if (!raw) return null;
    const s = JSON.parse(raw) as Stored;
    // Легаси-записи без kind — это 4-значные коды прошлой версии.
    const kind =
      s.kind === "pin6" || s.kind === "pin4" || s.kind === "alnum"
        ? s.kind
        : s.digits === PASSCODE_DIGITS
          ? "pin4"
          : null;
    if (s.alg !== "pbkdf2" || !s.salt || !s.key || !kind) {
      return null;
    }
    return { ...s, kind };
  } catch {
    return null;
  }
}

function writeStored(userId: string, stored: Stored): boolean {
  try {
    localStorage.setItem(passcodeKey(userId), JSON.stringify(stored));
    memStored.delete(userId);
    return true;
  } catch {
    memStored.set(userId, stored);
    return false;
  }
}

export function removePasscode(userId: string) {
  memStored.delete(userId);
  try {
    localStorage.removeItem(passcodeKey(userId));
  } catch {}
}

export function hasPasscode(userId: string) {
  return Boolean(readStored(userId));
}

export function storedKind(userId: string): PasscodeType | null {
  return readStored(userId)?.kind ?? null;
}

function passcodeTypeKey(userId: string) {
  return `tract-passcode-type:${userId}`;
}

// Вид кода для экранов ввода: сначала тип установленной записи, затем выбор
// пользователя с этого устройства, и только потом дефолт Telegram — 6 цифр.
export function getPasscodeType(userId: string): PasscodeType {
  const kind = storedKind(userId);
  if (kind) return kind;
  try {
    const pref = localStorage.getItem(passcodeTypeKey(userId));
    if (pref === "pin6" || pref === "pin4" || pref === "alnum") return pref;
  } catch {}
  return "pin6";
}

export function setPasscodeTypePref(userId: string, type: PasscodeType) {
  try {
    localStorage.setItem(passcodeTypeKey(userId), type);
  } catch {}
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

export async function setPasscode(
  userId: string,
  passcode: string,
  type: PasscodeType = "pin4",
) {
  if (!isValidPasscode(passcode, type)) {
    throw new Error(
      type === "alnum"
        ? "Пароль: от 4 символов, буквы и цифры"
        : `Код должен состоять из ${PASSCODE_LENGTHS[type as "pin4" | "pin6"]} цифр`,
    );
  }
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const key = hex(await deriveKey(passcode, salt.buffer));
  writeStored(userId, {
    alg: "pbkdf2",
    kind: type,
    digits: type === "alnum" ? 0 : PASSCODE_LENGTHS[type as "pin4" | "pin6"],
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
  if (!passcode || passcode.length > 128) return { ok: false };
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
