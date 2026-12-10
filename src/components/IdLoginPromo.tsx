"use client";

import { useCallback, useEffect, useState } from "react";
import { AtSign, Check, Copy } from "lucide-react";
import { tapHaptic } from "@/lib/haptics";

// One-time promo shown right after entering Tract: sign-in is by @ID +
// password now (not phone), and the screen shows this account's own ID.
// Dismissal is stored per account on this device; a new device (or cleared
// site data) shows it again. There is deliberately no backdrop/Escape
// dismissal — the «Понятно» button is the way through.
const SEEN_PREFIX = "tract-id-login-promo-v1:";

export function IdLoginPromo({
  userId,
  handle,
}: {
  userId: string;
  handle?: string | null;
}) {
  const seenKey = SEEN_PREFIX + userId;
  const [open, setOpen] = useState(false);
  const [closing, setClosing] = useState(false);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    try {
      if (localStorage.getItem(seenKey)) return;
    } catch {
      return;
    }
    // Let the messenger paint first so the sheet slides over a ready app.
    const timer = window.setTimeout(() => setOpen(true), 500);
    return () => window.clearTimeout(timer);
  }, [seenKey]);

  const close = useCallback(() => {
    try {
      localStorage.setItem(seenKey, "1");
    } catch {
      /* Private mode: it will show again next time, which is harmless. */
    }
    tapHaptic();
    setClosing(true);
    window.setTimeout(() => setOpen(false), 220);
  }, [seenKey]);

  if (!open) return null;

  const idLabel = handle ? "@" + handle : "ID не задан";
  const copy = async () => {
    if (!handle) return;
    try {
      await navigator.clipboard.writeText("@" + handle);
      setCopied(true);
      tapHaptic();
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      /* Clipboard unavailable here; the ID is still visible on screen. */
    }
  };

  return (
    <div
      className={`id-login-promo${closing ? " closing" : ""}`}
      role="dialog"
      aria-modal="true"
      aria-labelledby="id-login-promo-title"
      aria-describedby="id-login-promo-text"
    >
      <section className="id-login-promo-sheet">
        <span className="tg-whats-new-grip" aria-hidden="true" />
        <span className="id-login-promo-icon" aria-hidden="true">
          <AtSign size={26} />
        </span>
        <small className="tg-whats-new-date">Вход в Tract</small>
        <h2 id="id-login-promo-title">Авторизация теперь по ID и паролю</h2>
        <p id="id-login-promo-text">
          Номер телефона больше не нужен для входа: используйте свой ID и
          прежний пароль. Сохраните этот ID — по нему вас находят в Tract.
        </p>
        <div className="id-login-promo-id">
          <span>Ваш ID</span>
          <strong>{idLabel}</strong>
          {handle && (
            <button
              type="button"
              className="id-login-promo-copy"
              onClick={() => void copy()}
              aria-label="Скопировать мой ID"
              title="Скопировать"
            >
              {copied ? <Check size={16} /> : <Copy size={16} />}
              {copied ? "Скопировано" : "Копировать"}
            </button>
          )}
        </div>
        {!handle && (
          <p className="id-login-promo-note">
            Задайте ID в настройках профиля, чтобы входить без номера телефона.
          </p>
        )}
        <button
          type="button"
          className="id-login-promo-btn"
          onClick={close}
          autoFocus
        >
          Понятно
        </button>
      </section>
    </div>
  );
}
