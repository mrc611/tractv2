"use client";

import { useCallback, useRef, useState } from "react";
import { ArrowLeft, LockKeyhole } from "lucide-react";
import { api } from "@/lib/types";
import { haptic } from "@/lib/haptics";
import { removePasscode, setPasscode, verifyPasscode } from "@/lib/passcode";
import { FormError } from "./ui";

const DOT_COUNT = 6;
const KEYS = ["123", "456", "789", "0"];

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
  const [value, setValue] = useState("");
  const [newCode, setNewCode] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);

  const stop = () => {
    if (timer.current) clearInterval(timer.current);
    timer.current = null;
  };

  const append = (digit: string) => {
    if (busy || value.length >= DOT_COUNT) return;
    setValue((v) => (v.length >= DOT_COUNT ? v : v + digit));
  };
  const back = () => setValue((v) => v.slice(0, -1));

  const submit = async () => {
    if (value.length !== DOT_COUNT || busy) return;
    setBusy(true);
    setError("");
    try {
      if (step === "current") {
        const result = await verifyPasscode(userId, value);
        if (!result.ok) {
          if (result.lockUntilMs) {
            setError(`Повторите через ${Math.ceil(result.lockUntilMs / 1000)} с`);
          } else {
            setError("Неверный код");
          }
          haptic([10, 60, 10]);
          setValue("");
          return;
        }
        // Текущий код верен: предлагаем придумать новый.
        setValue("");
        setStep("new");
      } else if (step === "new") {
        if (value.length < 4) {
          setError("Код должен быть не короче 4 цифр");
          haptic([10, 60, 10]);
          setValue("");
          return;
        }
        setNewCode(value);
        setValue("");
        setStep("confirm");
      } else if (step === "confirm") {
        if (value !== newCode) {
          setError("Коды не совпадают");
          haptic([10, 60, 10]);
          setValue("");
          return;
        }
        await finish(value);
      }
    } catch (e) {
      setError(
        e instanceof Error ? e.message : "Не удалось сохранить код",
      );
      haptic([10, 60, 10]);
      setValue("");
    } finally {
      setBusy(false);
    }
  };

  async function finish(code: string) {
    await api("passcode-set", { passcode: code });
    await setPasscode(userId, code);
    stop();
    onDone(true);
  }

  async function removeCode() {
    const result = await verifyPasscode(userId, value);
    if (!result.ok) {
      setError("Неверный код");
      haptic([10, 60, 10]);
      setValue("");
      return;
    }
    await api("passcode-set", { passcode: null });
    removePasscode(userId);
    stop();
    onDone(false);
  }

  const dots = (v: string) =>
    [...Array(DOT_COUNT)].map((_, i) => (
      <span
        key={i}
        className={`ps-dot${i < v.length ? " on" : ""}`}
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
    <section className="tg-settings-page" aria-label="Код блокировки">
      <header className="tg-header">
        <button className="tg-circle" onClick={() => onDone(hasPasscode)}>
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
                  className="tg-row"
                  onClick={() => {
                    haptic();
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
                  className="tg-row danger"
                  onClick={() => {
                    haptic();
                    setStep("current");
                  }}
                >
                  <span className="tg-icon red">
                    <LockKeyhole size={17} />
                  </span>
                  <span className="tg-row-copy">Выключить код блокировки</span>
                </button>
                <FormError error={error} />
              </>
            ) : (
              <>
                <button
                  className="tg-row"
                  onClick={() => {
                    haptic();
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
                  Код защищает содержимое приложения на этом устройстве. Если
                  забудете код — выйдете из аккаунта и войдёте снова.
                </p>
              </>
            )}
          </div>
        )}
        {step !== "idle" && (
          <form className="tg-card tg-form tg-sub" onSubmit={(e) => {
            e.preventDefault();
            void submit();
          }}>
            <div className="form-section-heading">{stepLabel}</div>
            <div className="tg-passcode-dots">{dots(value)}</div>
            {error && <div className="form-error" role="alert">{error}</div>}
            <div className="tg-settings-keypad">
              {KEYS.map((row) => (
                <div key={row} className="tg-settings-key-row">
                  {row.split("").map((d) => (
                    <button
                      key={d}
                      type="button"
                      className="tg-settings-key"
                      disabled={busy || value.length >= DOT_COUNT}
                      onClick={() => append(d)}
                    >
                      {d}
                    </button>
                  ))}
                  {row === "0" && (
                    <button
                      type="button"
                      className="tg-settings-key tg-settings-key-del"
                      disabled={busy || !value.length}
                      onClick={back}
                    >
                      <ArrowLeft size={22} />
                    </button>
                  )}
                </div>
              ))}
            </div>
            {step === "current" && (
              <p className="tg-help">
                Нужно подтвердить текущий код, чтобы{" "}
                {hasPasscode ? "сменить или выключить блокировку" : "включить"
                } блокировку.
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
