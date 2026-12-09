"use client";

import { useEffect, useRef, useState } from "react";
import { ArrowLeft, Lock, LoaderCircle, X } from "lucide-react";
import { haptic, tapHaptic } from "@/lib/haptics";
import { verifyPasscode, lockRemaining } from "@/lib/passcode";

// Экран блокировки приложения кодом, как «Пасс-код» в Telegram iOS.
// Полностью перекрывает мессенджер и не отпускает, пока код не введён верно.
// onForgot — сброс через выход из аккаунта (как в Telegram: нет кода — нет доступа).
export function PasscodeLock({
  userId,
  onUnlock,
  onForgot,
}: {
  userId: string;
  onUnlock: () => void;
  onForgot: () => void;
}) {
  const [value, setValue] = useState("");
  const [wrong, setWrong] = useState(false);
  const [lockUntilMs, setLockUntilMs] = useState(() => lockRemaining(userId));
  const [busy, setBusy] = useState(false);
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);

  const stop = () => {
    if (timer.current) clearInterval(timer.current);
    timer.current = null;
  };

  const DOT_COUNT = 4;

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

  const append = (digit: string) => {
    if (busy || isLocked || value.length >= DOT_COUNT) return;
    tapHaptic();
    const next = value + digit;
    setValue(next);
    // Как в Telegram iOS: код проверяется сразу после ввода последней цифры.
    if (next.length === DOT_COUNT) void submit(next);
  };

  const back = () => {
    if (busy || isLocked) return;
    tapHaptic();
    setValue((v) => v.slice(0, -1));
  };

  const submit = async (codeOverride?: string) => {
    const code = codeOverride ?? value;
    if (code.length !== DOT_COUNT || busy || isLocked) return;
    setBusy(true);
    try {
      const result = await verifyPasscode(userId, code);
      if (result.ok) {
        haptic(10);
        onUnlock();
      } else {
        setWrong(true);
        haptic([10, 60, 10]);
        setValue("");
        if (result.lockUntilMs) setLockUntilMs(result.lockUntilMs);
        window.setTimeout(() => setWrong(false), 420);
      }
    } finally {
      setBusy(false);
    }
  };

  const formattedRemaining = () => {
    const total = Math.ceil(lockUntilMs / 1000);
    const m = Math.floor(total / 60);
    const s = total % 60;
    return `${m}:${String(s).padStart(2, "0")}`;
  };

  return (
    <div
      className="tg-passcode-lock"
      aria-modal="true"
      role="dialog"
      aria-label="Введите код блокировки"
    >
      <div className="tg-passcode-backdrop" />
      <div className={`tg-passcode-card${wrong ? " tg-passcode-wrong" : ""}`}>
        <div className="tg-passcode-head">
          <Lock size={26} className="tg-passcode-icon" />
          <div className="tg-passcode-copy">
            <strong className="tg-passcode-title">Введите код</strong>
            <span className="tg-passcode-subtitle">
              Введите 4-значный код, чтобы открыть Tract.
            </span>
          </div>
        </div>
        <div className="tg-passcode-dots">
          {[...Array(DOT_COUNT)].map((_, i) => (
            <span
              key={i}
              className={`tg-passcode-dot${i < value.length ? " on" : ""}${
                wrong ? " tg-passcode-dot-wrong" : ""
              }`}
              aria-hidden="true"
            />
          ))}
        </div>
        {busy && !wrong && (
          <div className="tg-passcode-busy">
            <LoaderCircle size={18} className="spin" />
          </div>
        )}
        {isLocked && (
          <div className="tg-passcode-lockout">
            <X size={16} />
            <span>
              Попробуйте ещё раз через <strong>{formattedRemaining()}</strong>
            </span>
          </div>
        )}
        <div className="tg-passcode-keypad">
          {["123", "456", "789"].map((row) => (
            <div key={row} className="tg-passcode-key-row">
              {row.split("").map((d) => (
                <button
                  key={d}
                  type="button"
                  className="tg-passcode-key"
                  aria-label={d}
                  disabled={busy || isLocked || value.length >= DOT_COUNT}
                  onClick={() => append(d)}
                >
                  {d}
                </button>
              ))}
            </div>
          ))}
          <div className="tg-passcode-key-row">
            <span className="tg-passcode-key-spacer" />
            <button
              type="button"
              className="tg-passcode-key"
              aria-label="0"
              disabled={busy || isLocked || value.length >= DOT_COUNT}
              onClick={() => append("0")}
            >
              0
            </button>
            <button
              type="button"
              className="tg-passcode-key tg-passcode-key-del"
              aria-label="Удалить"
              disabled={busy || isLocked || !value.length}
              onClick={back}
            >
              <ArrowLeft size={22} />
            </button>
          </div>
        </div>
        <div className="tg-passcode-actions">
          <button
            type="button"
            className="tg-passcode-forgot"
            disabled={busy || isLocked}
            onClick={() => {
              tapHaptic();
              onForgot();
            }}
          >
            Забыли код?
          </button>
        </div>
        <div className="tg-passcode-error" role="alert" aria-live="polite">
          {wrong ? "Неверный код. Попробуйте ещё раз." : null}
        </div>
      </div>
    </div>
  );
}
