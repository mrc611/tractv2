import { randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import { ApiError } from "./server-errors";

export function hashPassword(password: unknown) {
  if (
    typeof password !== "string" ||
    password.length < 8 ||
    password.length > 128
  ) {
    throw new ApiError("Пароль должен содержать от 8 до 128 символов");
  }
  const salt = randomBytes(16).toString("hex");
  return `${salt}:${scryptSync(password, salt, 64).toString("hex")}`;
}

export function checkPassword(password: unknown, hash: string | null) {
  if (!hash || typeof password !== "string" || password.length > 128)
    return false;
  const [salt, expected] = hash.split(":");
  if (!salt || !/^[a-f0-9]{128}$/.test(expected || "")) return false;
  return timingSafeEqual(
    scryptSync(password, salt, 64),
    Buffer.from(expected, "hex"),
  );
}

// Код-пароль блокировки приложения сервер не хранит: как локальный
// passcode в Telegram, его хеш живёт только на устройстве
// (см. src/lib/passcode.ts). Серверного hashPasscode больше нет.
