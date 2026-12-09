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

// Хеш блокирующего кода (пасс-кода): 4–128 символов, тот же scrypt, что и пароль аккаунта.
export function hashPasscode(code: unknown) {
  if (typeof code !== "string" || code.length < 4 || code.length > 128) {
    throw new ApiError("Код должен содержать от 4 до 128 символов");
  }
  const salt = randomBytes(16).toString("hex");
  return `${salt}:${scryptSync(code, salt, 64).toString("hex")}`;
}
