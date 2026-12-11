"use client";

import { useEffect, useState } from "react";
import { Check, ChevronRight, Clock, Lock, LoaderCircle } from "lucide-react";
import { haptic, tapHaptic } from "@/lib/haptics";
import {
  removePasscode,
  setPasscode,
  setPasscodeTypePref,
  verifyPasscode,
  getPasscodeType,
  isValidPasscode,
  PASSCODE_LENGTHS,
  getAutoLock,
  setAutoLock,
  AUTO_LOCK_OPTIONS,
  autoLockLabel,
  type AutoLockMinutes,
  type PasscodeType,
} from "@/lib/passcode";
import {
  PasscodeDots,
  PasscodeIntroIcon,
  PasscodeKeypad,
  PasscodeTypeSheet,
} from "./PasscodeEntry";
import { FormError } from "./ui";

// Настройка код-пароля: включение, смена и выключение — в дизайне Telegram
// iOS (экран с фирменной иконкой Tract, виды кода, своя клавиатура).
// Код чисто локальный, как Local Passcode в Telegram: хеш живёт только в
// localStorage этого устройства, сервер о нём не знает, экран блокировки
// работает офлайн, а на новом устройстве код включают заново отдельно.
export function PasscodeSetup({
  userId,
  hasPasscode,
  onDone,
}: {
  userId: string;
  // Только локальная запись этого устройства: сервер код не хранит.
  hasPasscode: boolean;
  onDone: (has: boolean) => void;
}) {
  const [step, setStep] = useState<"idle" | "current" | "new" | "confirm">(
    "idle",
  );
  const [intent, setIntent] = useState<"change" | "remove">("change");
  const [type, setType] = useState<PasscodeType>(() => getPasscodeType(userId));
  const [sheetOpen, setSheetOpen] = useState(false);
  const [lockSheet, setLockSheet] = useState(false);
  const [value, setValue] = useState("");
  const [newCode, setNewCode] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [autoLock, setAutoLockState] = useState<AutoLockMinutes>(() =>
    getAutoLock(userId),
  );

  const pinLen = type === "alnum" ? 0 : PASSCODE_LENGTHS[type];
  const complete = (code: string) =>
    type === "alnum" ? isValidPasscode(code, "alnum") : code.length === pinLen;

  const append = (digit: string) => {
    if (busy || (type !== "alnum" && value.length >= pinLen)) return;
    tapHaptic();
    const next = value + digit;
    setValue(next);
    // Как в Telegram iOS: шаг продолжается сразу после ввода последней цифры.
    if (type !== "alnum" && next.length === pinLen) void submit(next);
  };

  const back = () => {
    if (busy) return;
    tapHaptic();
    setValue((v) => v.slice(0, -1));
  };

  const pickType = (next: PasscodeType) => {
    setType(next);
    setPasscodeTypePref(userId, next);
    setSheetOpen(false);
    setValue("");
    setError("");
    // Смена вида посреди подтверждения начинает цепочку заново.
    if (step === "confirm") {
      setNewCode("");
      setStep("new");
    }
  };

  const submit = async (codeOverride?: string) => {
    const code = codeOverride ?? value;
    if (busy || !complete(code)) return;
    setBusy(true);
    setError("");
    try {
      if (step === "current") {
        // Проверка только локальная: сервер код не знает (как в Telegram).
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
        setValue("");
        if (intent === "remove") {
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
        await setPasscode(userId, code, type);
        setPasscodeTypePref(userId, type);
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

  const stepLabel =
    step === "current"
      ? "Введите текущий код-пароль"
      : step === "new"
        ? "Введите код-пароль"
        : step === "confirm"
          ? "Повторите код-пароль"
          : "";

  const introBoxes = type === "alnum" ? 4 : PASSCODE_LENGTHS[type];

  return (
    <section
      className="tg-settings-page tg-passcode-settings"
      aria-label="Код-пароль"
    >
      <div className="tg-settings-scroll">
        {step === "idle" && !hasPasscode && (
          <div className="tg-passcode-intro">
            <div className="passcode-boxes" aria-hidden="true">
              {[...Array(introBoxes)].map((_, i) => (
                <span key={i} className="passcode-box">
                  *
                </span>
              ))}
            </div>
            <PasscodeIntroIcon />
            <h3 className="tg-passcode-intro-title">Код-пароль</h3>
            <p className="tg-passcode-intro-text">
              После установки кода-пароля над списком чатов появится значок
              замка для блокировки и разблокировки приложения.
            </p>
            <button
              type="button"
              className="tg-passcode-pill tg-passcode-pill-wide"
              onClick={() => {
                tapHaptic();
                setIntent("change");
                setError("");
                setValue("");
                setStep("new");
              }}
            >
              Включить код-пароль
            </button>
            <p className="tg-passcode-intro-warn">
              Важно: если Вы забудете код-пароль, Вам придётся выйти из
              аккаунта, и все секретные чаты на этом устройстве будут утеряны.
            </p>
          </div>
        )}
        {step === "idle" && hasPasscode && (
          <div className="tg-card tg-section-group">
            <div className="tg-row static">
              <span className="tg-icon green">
                <Lock size={17} />
              </span>
              <span className="tg-row-copy">
                Код-пароль включён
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
                <Lock size={17} />
              </span>
              <span className="tg-row-copy">Сменить код-пароль</span>
              <ChevronRight size={17} className="tg-chevron" />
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
                <Lock size={17} />
              </span>
              <span className="tg-row-copy">Выключить код-пароль</span>
            </button>
            <button
              type="button"
              className="tg-row"
              onClick={() => {
                tapHaptic();
                setLockSheet(true);
              }}
            >
              <span className="tg-icon grey">
                <Clock size={17} />
              </span>
              <span className="tg-row-copy">
                Автоблокировка
                <small>Через сколько времени бездействия</small>
              </span>
              <span className="tg-row-extra">{autoLockLabel(autoLock)}</span>
              <ChevronRight size={17} className="tg-chevron" />
            </button>
            <FormError error={error} />
            {lockSheet && (
              <AutoLockSheet
                value={autoLock}
                onPick={(minutes) => {
                  tapHaptic();
                  setAutoLockState(minutes);
                  setAutoLock(userId, minutes);
                  setLockSheet(false);
                }}
                onClose={() => setLockSheet(false)}
              />
            )}
          </div>
        )}
        {step !== "idle" && (
          <form
            className="tg-passcode-entry"
            onSubmit={(e) => {
              e.preventDefault();
              void submit();
            }}
          >
            <div className="tg-passcode-entry-main">
              <div className="tg-passcode-entry-title">{stepLabel}</div>
              {type === "alnum" ? (
                <input
                  className="tg-passcode-alnum"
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
                  onChange={(e) =>
                    setValue(e.target.value.replace(/[^A-Za-z0-9]/g, ""))
                  }
                />
              ) : (
                <PasscodeDots type={type} value={value} wrong={!!error} />
              )}
              <div className="tg-passcode-entry-status" role="alert">
                {error ||
                  (busy ? (
                    <LoaderCircle size={18} className="spin" />
                  ) : null)}
              </div>
              <button
                type="button"
                className="tg-passcode-type-link"
                onClick={() => {
                  tapHaptic();
                  setSheetOpen(true);
                }}
              >
                Виды кода-пароля
              </button>
            </div>
            {type === "alnum" ? (
              <button
                type="submit"
                className="tg-passcode-pill"
                disabled={busy || !isValidPasscode(value, "alnum")}
              >
                Продолжить
              </button>
            ) : (
              <PasscodeKeypad
                onDigit={append}
                onDelete={back}
                disabled={busy}
              />
            )}
            <PasscodeTypeSheet
              open={sheetOpen}
              type={type}
              onPick={pickType}
              onClose={() => setSheetOpen(false)}
            />
          </form>
        )}
      </div>
    </section>
  );
}

// Список вариантов автоблокировки — тот же лист, что и «Виды кода-пароля».
function AutoLockSheet({
  value,
  onPick,
  onClose,
}: {
  value: AutoLockMinutes;
  onPick: (minutes: AutoLockMinutes) => void;
  onClose: () => void;
}) {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <div
      className="tg-passcode-sheet-backdrop"
      role="presentation"
      onClick={onClose}
    >
      <div className="tg-passcode-sheet-wrap" onClick={(e) => e.stopPropagation()}>
        <div
          className="tg-passcode-sheet"
          role="radiogroup"
          aria-label="Автоблокировка"
        >
          {AUTO_LOCK_OPTIONS.map((minutes) => (
            <button
              key={minutes}
              type="button"
              role="radio"
              aria-checked={value === minutes}
              className="tg-passcode-sheet-option"
              onClick={() => onPick(minutes)}
            >
              <span className="tg-passcode-sheet-check">
                {value === minutes ? <Check size={20} /> : null}
              </span>
              <span>{autoLockLabel(minutes)}</span>
            </button>
          ))}
        </div>
        <div className="tg-passcode-sheet-caption">Автоблокировка</div>
      </div>
    </div>
  );
}
