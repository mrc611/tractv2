"use client";

import { useState } from "react";
import { ArrowLeft, LoaderCircle, LockKeyhole } from "lucide-react";
import { api } from "@/lib/types";
import { haptic, tapHaptic } from "@/lib/haptics";
import {
  removePasscode,
  setPasscode,
  verifyPasscode,
  getAutoLock,
  setAutoLock,
  AUTO_LOCK_OPTIONS,
  autoLockLabel,
  type AutoLockMinutes,
} from "@/lib/passcode";
import { FormError } from "./ui";

const DOT_COUNT = 4;

// Настройка кода блокировки приложения: включение, смена и выключение.
// Хеш пишется и на сервер (аккаунт), и в localStorage устройства, так что
// экран блокировки работает офлайн и переживает смену браузера.
export function PasscodeSetup({
  userId,
  hasPasscode,
  onDone,
}: {
  userId: string;
  hasPasscode: boolean;
  onDone: (has: boolean) => void;
}) {
  const [step, setStep] = useState<"idle" | "current" | "new" | "confirm">(
    "idle",
  );
  const [intent, setIntent] = useState<"change" | "remove">("change");
  const [value, setValue] = useState("");
  const [newCode, setNewCode] = useState("");
  const [currentCode, setCurrentCode] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [autoLock, setAutoLockState] = useState<AutoLockMinutes>(() =>
    getAutoLock(userId),
  );

  const append = (digit: string) => {
    if (busy || value.length >= DOT_COUNT) return;
    tapHaptic();
    const next = value + digit;
    setValue(next);
    // Как в Telegram iOS: шаг продолжается сразу после ввода последней цифры.
    if (next.length === DOT_COUNT) void submit(next);
  };

  const back = () => {
    if (busy) return;
    tapHaptic();
    setValue((v) => v.slice(0, -1));
  };

  const submit = async (codeOverride?: string) => {
    const code = codeOverride ?? value;
    if (code.length !== DOT_COUNT || busy) return;
    setBusy(true);
    setError("");
    try {
      if (step === "current") {
        const result = await verifyPasscode(userId, code);
        if (!result.ok) {
          setError(
            result.lockUntilMs
              ? `Повторите через ${Math.ceil(result.lockUntilMs / 1000)} с`
              : "Неверный код",
          );
          haptic([10, 60, 10]);
          setValue("");
          return;
        }
        setCurrentCode(code);
        setValue("");
        if (intent === "remove") {
          await api("passcode-set", { passcode: null, current: code });
          removePasscode(userId);
          haptic(10);
          onDone(false);
        } else {
          setStep("new");
        }
      } else if (step === "new") {
        setNewCode(code);
        setValue("");
        setStep("confirm");
      } else if (step === "confirm") {
        if (code !== newCode) {
          setError("Коды не совпадают");
          haptic([10, 60, 10]);
          setValue("");
          return;
        }
        await api("passcode-set", {
          passcode: code,
          current: currentCode || undefined,
        });
        await setPasscode(userId, code);
        haptic(10);
        onDone(true);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "Не удалось сохранить код");
      haptic([10, 60, 10]);
      setValue("");
    } finally {
      setBusy(false);
    }
  };

  const dots = [...Array(DOT_COUNT)].map((_, i) => (
    <span
      key={i}
      className={`tg-passcode-dot${i < value.length ? " on" : ""}`}
      aria-hidden="true"
    />
  ));

  const stepLabel =
    step === "current"
      ? "Введите текущий код"
      : step === "new"
        ? "Придумайте код блокировки"
        : step === "confirm"
          ? "Повторите код"
          : "";

  return (
    <section
      className="tg-settings-page tg-passcode-settings"
      aria-label="Код блокировки"
    >
      <header className="tg-header">
        <button
          type="button"
          className="tg-circle"
          onClick={() => onDone(hasPasscode)}
        >
          <ArrowLeft size={22} />
        </button>
        <span className="tg-topbar-title">
          {hasPasscode ? "Код блокировки" : "Включить код блокировки"}
        </span>
      </header>
      <div className="tg-settings-scroll">
        {step === "idle" && (
          <div className="tg-card tg-section-group">
            {hasPasscode ? (
              <>
                <div className="tg-row static">
                  <span className="tg-icon blue">
                    <LockKeyhole size={17} />
                  </span>
                  <span className="tg-row-copy">
                    Код блокировки включён
                    <small>
                      Требуется при открытии приложения и после возвращения из
                      фона
                    </small>
                  </span>
                </div>
                <button
                  type="button"
                  className="tg-row"
                  onClick={() => {
                    tapHaptic();
                    setIntent("change");
                    setError("");
                    setValue("");
                    setStep("current");
                  }}
                >
                  <span className="tg-icon grey">
                    <LockKeyhole size={17} />
                  </span>
                  <span className="tg-row-copy">Изменить код</span>
                  <ArrowLeft size={17} className="tg-chevron" />
                </button>
                <button
                  type="button"
                  className="tg-row danger"
                  onClick={() => {
                    tapHaptic();
                    setIntent("remove");
                    setError("");
                    setValue("");
                    setStep("current");
                  }}
                >
                  <span className="tg-icon red">
                    <LockKeyhole size={17} />
                  </span>
                  <span className="tg-row-copy">Выключить код блокировки</span>
                </button>
                <div className="tg-row static" style={{ flexDirection: "column", alignItems: "stretch" }}>
                  <span className="tg-row-copy" style={{ marginBottom: 8 }}>
                    Автоблокировка
                    <small>Через сколько времени бездействия</small>
                  </span>
                  <div className="tg-pill-tabs" style={{ flexWrap: "wrap" }}>
                    {AUTO_LOCK_OPTIONS.map((m) => (
                      <button
                        key={m}
                        type="button"
                        className={m === autoLock ? "active" : ""}
                        onClick={() => {
                          tapHaptic();
                          setAutoLockState(m);
                          setAutoLock(userId, m);
                        }}
                      >
                        {autoLockLabel(m)}
                      </button>
                    ))}
                  </div>
                </div>
                <FormError error={error} />
              </>
            ) : (
              <>
                <button
                  type="button"
                  className="tg-row"
                  onClick={() => {
                    tapHaptic();
                    setIntent("change");
                    setError("");
                    setValue("");
                    setStep("new");
                  }}
                >
                  <span className="tg-icon blue">
                    <LockKeyhole size={17} />
                  </span>
                  <span className="tg-row-copy">Включить код блокировки</span>
                  <ArrowLeft size={17} className="tg-chevron" />
                </button>
                <p className="tg-help">
                  Придумайте 4-значный код. Он защищает содержимое приложения на
                  этом устройстве. Если забудете код — выйдете из аккаунта и
                  войдёте снова.
                </p>
              </>
            )}
          </div>
        )}
        {step !== "idle" && (
          <form
            className="tg-card tg-form tg-sub tg-passcode-setup"
            onSubmit={(e) => {
              e.preventDefault();
              void submit();
            }}
          >
            <div className="form-section-heading">{stepLabel}</div>
            <div className="tg-passcode-dots tg-passcode-dots-setup">
              {dots}
            </div>
            {busy && (
              <div className="tg-passcode-busy">
                <LoaderCircle size={18} className="spin" />
              </div>
            )}
            {error && (
              <div className="form-error" role="alert">
                {error}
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
                      disabled={busy || value.length >= DOT_COUNT}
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
                  disabled={busy || value.length >= DOT_COUNT}
                  onClick={() => append("0")}
                >
                  0
                </button>
                <button
                  type="button"
                  className="tg-passcode-key tg-passcode-key-del"
                  aria-label="Удалить"
                  disabled={busy || !value.length}
                  onClick={back}
                >
                  <ArrowLeft size={22} />
                </button>
              </div>
            </div>
            {step === "current" && (
              <p className="tg-help">
                Подтвердите текущий код, чтобы{" "}
                {intent === "remove" ? "выключить" : "сменить"} блокировку.
              </p>
            )}
            {step === "new" && (
              <p className="tg-help">
                Код из 4 цифр. Его нужно будет вводить при открытии Tract.
              </p>
            )}
            {step === "confirm" && (
              <p className="tg-help">Повторите код, чтобы подтвердить.</p>
            )}
          </form>
        )}
      </div>
    </section>
  );
}
