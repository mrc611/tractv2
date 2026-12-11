"use client";

import { useEffect, useRef, useState } from "react";
import { LoaderCircle, X } from "lucide-react";
import { haptic, tapHaptic } from "@/lib/haptics";
import {
  verifyPasscode,
  lockRemaining,
  getPasscodeType,
  isValidPasscode,
  PASSCODE_LENGTHS,
  type PasscodeType,
} from "@/lib/passcode";
import { PasscodeDots, PasscodeRoundKeypad } from "./PasscodeEntry";

// Экран блокировки приложения кодом-паролем: тёмно-фиолетовый лок-скрин
// с замком, заголовком «Приложение заблокировано», точками ввода и круглой
// клавиатурой. Messenger при блокировке не рендерится вообще, а sync,
// секрет-релей, пуш-события и очередь отправки стоят на паузе (см. гейты
// в Messenger.tsx по passcodeLocked), так что контент недоступен, пока
// код не введён. onForgot — сброс через выход из аккаунта (как в Telegram:
// нет кода — нет доступа).
export function PasscodeLock({
  userId,
  onUnlock,
  onForgot,
}: {
  userId: string;
  onUnlock: () => void;
  onForgot: () => void;
}) {
  const [type] = useState<PasscodeType>(() => getPasscodeType(userId));
  const [value, setValue] = useState("");
  const [wrong, setWrong] = useState(false);
  const [errorText, setErrorText] = useState("");
  const [lockUntilMs, setLockUntilMs] = useState(() => lockRemaining(userId));
  const [busy, setBusy] = useState(false);
  // Верный код: замок открывается, затем экран блокировки гаснет.
  const [unlocking, setUnlocking] = useState(false);
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);

  const stop = () => {
    if (timer.current) clearInterval(timer.current);
    timer.current = null;
  };

  const pinLen = type === "alnum" ? 0 : PASSCODE_LENGTHS[type];

  useEffect(() => {
    const tick = () => {
      const remaining = lockRemaining(userId);
      if (remaining <= 0) {
        setLockUntilMs(0);
        stop();
        return;
      }
      setLockUntilMs(remaining);
    };
    tick();
    timer.current = setInterval(tick, 1000);
    return stop;
  }, [userId]);

  const isLocked = lockUntilMs > 0;

  const submit = async (codeOverride?: string) => {
    const code = codeOverride ?? value;
    if (busy || isLocked) return;
    const ready =
      type === "alnum" ? isValidPasscode(code, "alnum") : code.length === pinLen;
    if (!ready) return;
    setBusy(true);
    try {
      const result = await verifyPasscode(userId, code);
      if (result.ok) {
        haptic(10);
        setUnlocking(true);
        window.setTimeout(onUnlock, 540);
      } else {
        setWrong(true);
        setErrorText("Неверный код. Попробуйте ещё раз.");
        haptic([10, 60, 10]);
        setValue("");
        if (result.lockUntilMs) setLockUntilMs(result.lockUntilMs);
        window.setTimeout(() => setWrong(false), 420);
      }
    } finally {
      setBusy(false);
    }
  };

  const append = (digit: string) => {
    if (
      busy ||
      unlocking ||
      isLocked ||
      (type !== "alnum" && value.length >= pinLen)
    )
      return;
    tapHaptic();
    setErrorText("");
    const next = value + digit;
    setValue(next);
    // Код проверяется сразу после ввода последней цифры.
    if (type !== "alnum" && next.length === pinLen) void submit(next);
  };

  const back = () => {
    if (busy || isLocked) return;
    tapHaptic();
    setValue((v) => v.slice(0, -1));
  };

  // Физическая клавиатура на десктопе: цифры и Backspace.
  useEffect(() => {
    if (type === "alnum") return;
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (/^\d$/.test(e.key)) append(e.key);
      else if (e.key === "Backspace") back();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const formattedRemaining = () => {
    const total = Math.ceil(lockUntilMs / 1000);
    const m = Math.floor(total / 60);
    const s = total % 60;
    return `${m}:${String(s).padStart(2, "0")}`;
  };

  return (
    <div
      className={`tg-passcode-lock${unlocking ? " is-unlocking" : ""}`}
      aria-modal="true"
      role="dialog"
      aria-label="Приложение заблокировано"
    >
      <form
        className="tg-passcode-lock-form"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <div className="tg-passcode-lock-head">
          <svg
            className={`tg-passcode-lock-icon${unlocking ? " is-open" : ""}`}
            width="36"
            height="36"
            viewBox="0 0 24 24"
            aria-hidden="true"
          >
            <g className="tg-passcode-lock-shackle">
              <path
                d="M7 11V7a5 5 0 0 1 10 0v4"
                fill="none"
                stroke="currentColor"
                strokeWidth="2.2"
                strokeLinecap="round"
              />
            </g>
            <rect x="4.5" y="11" width="15" height="9.5" rx="2.4" fill="currentColor" />
          </svg>
          <div className="tg-passcode-lock-title">Приложение заблокировано</div>
          {type === "alnum" ? (
            <input
              className="tg-passcode-alnum tg-passcode-lock-alnum"
              type="password"
              value={value}
              autoFocus
              autoComplete="off"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              maxLength={64}
              placeholder="Пароль"
              aria-label="Код-пароль"
              disabled={unlocking || isLocked}
              onChange={(e) =>
                setValue(e.target.value.replace(/[^A-Za-z0-9]/g, ""))
              }
            />
          ) : (
            <PasscodeDots type={type} value={value} wrong={wrong} />
          )}
          <div className="tg-passcode-entry-status" role="alert">
            {isLocked ? (
              <span className="tg-passcode-lockout">
                <X size={15} />
                <span>
                  Попробуйте ещё раз через{" "}
                  <strong>{formattedRemaining()}</strong>
                </span>
              </span>
            ) : errorText ? (
              errorText
            ) : busy ? (
              <LoaderCircle size={18} className="spin" />
            ) : null}
          </div>
        </div>
        {type === "alnum" ? (
          <>
            <button
              type="submit"
              className="tg-passcode-pill tg-passcode-lock-pill"
              disabled={busy || isLocked || !isValidPasscode(value, "alnum")}
            >
              Продолжить
            </button>
            <div className="tg-passcode-lock-bottom">
              <button
                type="button"
                className="tg-passcode-lock-forgot"
                disabled={busy || unlocking || isLocked}
                onClick={() => {
                  tapHaptic();
                  onForgot();
                }}
              >
                Забыли код?
              </button>
              <span />
            </div>
          </>
        ) : (
          <>
            <div className="tg-passcode-lock-keys">
              <PasscodeRoundKeypad
                onDigit={append}
                disabled={busy || unlocking || isLocked}
              />
            </div>
            <div className="tg-passcode-lock-bottom">
              <button
                type="button"
                className="tg-passcode-lock-forgot"
                disabled={busy || unlocking || isLocked}
                onClick={() => {
                  tapHaptic();
                  onForgot();
                }}
              >
                Забыли код?
              </button>
              <button
                type="button"
                className="tg-passcode-lock-delete"
                aria-label="Удалить"
                disabled={busy || unlocking || isLocked}
                onClick={back}
              >
                Удалить
              </button>
            </div>
          </>
        )}
      </form>
    </div>
  );
}
