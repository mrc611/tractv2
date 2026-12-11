"use client";

import { useEffect } from "react";
import { Check, Delete } from "lucide-react";
import { tapHaptic } from "@/lib/haptics";
import { withBase } from "@/lib/base";
import { PASSCODE_LENGTHS, type PasscodeType } from "@/lib/passcode";

// Общие кусочки экрана код-пароля в стиле Telegram iOS: точки ввода,
// фирменная прямоугольная клавиатура с буквами под цифрами и шит выбора
// вида кода («6-значный / 4-значный / Пароль из чисел и букв»).

export const PASSCODE_TYPE_OPTIONS: { type: PasscodeType; label: string }[] = [
  { type: "pin6", label: "6-значный код" },
  { type: "pin4", label: "4-значный код" },
  { type: "alnum", label: "Пароль из чисел и букв" },
];

export function PasscodeDots({
  type,
  value,
  wrong = false,
}: {
  type: PasscodeType;
  value: string;
  wrong?: boolean;
}) {
  if (type === "alnum") return null;
  const count = PASSCODE_LENGTHS[type];
  return (
    <div
      className={`tg-passcode-dots${wrong ? " tg-passcode-dots-wrong" : ""}`}
      aria-hidden="true"
    >
      {[...Array(count)].map((_, i) => (
        <span
          key={i}
          className={`tg-passcode-dot${i < value.length ? " on" : ""}${
            wrong ? " tg-passcode-dot-wrong" : ""
          }`}
        />
      ))}
    </div>
  );
}

const KEY_ROWS: [string, string][][] = [
  [
    ["1", ""],
    ["2", "ABC"],
    ["3", "DEF"],
  ],
  [
    ["4", "GHI"],
    ["5", "JKL"],
    ["6", "MNO"],
  ],
  [
    ["7", "PQRS"],
    ["8", "TUV"],
    ["9", "WXYZ"],
  ],
];

export function PasscodeKeypad({
  onDigit,
  onDelete,
  disabled = false,
}: {
  onDigit: (digit: string) => void;
  onDelete: () => void;
  disabled?: boolean;
}) {
  return (
    <div className="tg-passcode-keypad">
      {KEY_ROWS.map((row) => (
        <div key={row[0][0]} className="tg-passcode-key-row">
          {row.map(([digit, letters]) => (
            <button
              key={digit}
              type="button"
              className="tg-passcode-key"
              aria-label={digit}
              disabled={disabled}
              onClick={() => onDigit(digit)}
            >
              <span className="tg-passcode-key-digit">{digit}</span>
              <span className="tg-passcode-key-letters">{letters}</span>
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
          disabled={disabled}
          onClick={() => onDigit("0")}
        >
          <span className="tg-passcode-key-digit">0</span>
          <span className="tg-passcode-key-letters" />
        </button>
        <button
          type="button"
          className="tg-passcode-key tg-passcode-key-del"
          aria-label="Удалить"
          disabled={disabled}
          onClick={onDelete}
        >
          <Delete size={27} />
        </button>
      </div>
    </div>
  );
}

export function PasscodeTypeSheet({
  open,
  type,
  onPick,
  onClose,
}: {
  open: boolean;
  type: PasscodeType;
  onPick: (type: PasscodeType) => void;
  onClose: () => void;
}) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open) return null;
  return (
    <div
      className="tg-passcode-sheet-backdrop"
      role="presentation"
      onClick={onClose}
    >
      <div
        className="tg-passcode-sheet-wrap"
        onClick={(e) => e.stopPropagation()}
      >
        <div
          className="tg-passcode-sheet"
          role="radiogroup"
          aria-label="Виды кода-пароля"
        >
          {PASSCODE_TYPE_OPTIONS.map((option) => (
            <button
              key={option.type}
              type="button"
              role="radio"
              aria-checked={type === option.type}
              className="tg-passcode-sheet-option"
              onClick={() => {
                tapHaptic();
                onPick(option.type);
              }}
            >
              <span className="tg-passcode-sheet-check">
                {type === option.type ? <Check size={20} /> : null}
              </span>
              <span>{option.label}</span>
            </button>
          ))}
        </div>
        <div className="tg-passcode-sheet-caption">Виды кода-пароля</div>
      </div>
    </div>
  );
}

// Фирменный знак Tract на экране включения код-пароля.
export function PasscodeIntroIcon() {
  return (
    <img
      className="passcode-art"
      src={withBase("/icon-192-v3.png")}
      alt="Tract"
      width={192}
      height={192}
      draggable={false}
    />
  );
}

// Круглая клавиатура лок-скрина: большие круглые клавиши с буквами,
// ноль по центру; «Удалить» рендерит сам экран под клавиатурой.
// Анимация нажатия круглой клавиши: класс снимается в конце анимации,
// поэтому повторный тап по той же цифре проигрывает её заново.
function playKeyPress(el: HTMLButtonElement) {
  el.classList.remove("tg-key-press");
  void el.offsetWidth;
  el.classList.add("tg-key-press");
}

export function PasscodeRoundKeypad({
  onDigit,
  disabled = false,
}: {
  onDigit: (digit: string) => void;
  disabled?: boolean;
}) {
  return (
    <div className="tg-passcode-round-keypad">
      {KEY_ROWS.map((row) => (
        <div key={row[0][0]} className="tg-passcode-round-row">
          {row.map(([digit, letters]) => (
            <button
              key={digit}
              type="button"
              className="tg-passcode-round-key"
              aria-label={digit}
              disabled={disabled}
              onClick={(e) => {
                playKeyPress(e.currentTarget);
                onDigit(digit);
              }}
              onAnimationEnd={(e) =>
                e.currentTarget.classList.remove("tg-key-press")
              }
            >
              <span className="tg-passcode-key-digit">{digit}</span>
              <span className="tg-passcode-key-letters">{letters}</span>
            </button>
          ))}
        </div>
      ))}
      <div className="tg-passcode-round-row">
        <span className="tg-passcode-round-spacer" />
        <button
          type="button"
          className="tg-passcode-round-key"
          aria-label="0"
          disabled={disabled}
          onClick={(e) => {
            playKeyPress(e.currentTarget);
            onDigit("0");
          }}
          onAnimationEnd={(e) =>
            e.currentTarget.classList.remove("tg-key-press")
          }
        >
          <span className="tg-passcode-key-digit">0</span>
          <span className="tg-passcode-key-letters" />
        </button>
        <span className="tg-passcode-round-spacer" />
      </div>
    </div>
  );
}
