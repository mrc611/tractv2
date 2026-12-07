"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import {
  ArrowRight,
  Check,
  LoaderCircle,
  LockKeyhole,
  MessageCircle,
  ShieldCheck,
  Smartphone,
} from "lucide-react";
import { api } from "@/lib/types";
import { Brand, FormError } from "./ui";

export function AuthScreen({
  registrationEnabled = true,
  sessionExpired = false,
}: {
  registrationEnabled?: boolean;
  sessionExpired?: boolean;
}) {
  const [registration, setRegistration] = useState(false);
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    try {
      // Discard the obsolete demo-client flag; authentication is determined by
      // the HttpOnly server session, never by a stale browser-storage marker.
      localStorage.removeItem("tract-signed-out");
    } catch {}
    if ("serviceWorker" in navigator) {
      void navigator.serviceWorker
        .register("/sw.js", { scope: "/" })
        .catch(() => {});
    }
  }, []);

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      const wasRegistration = registration;
      await api(wasRegistration ? "register" : "login", {
        name,
        phone,
        password,
      });
      const session = await fetch("/api/tract", {
        cache: "no-store",
        credentials: "same-origin",
      });
      if (session.status === 401) {
        throw new Error(
          wasRegistration
            ? "Аккаунт создан, но браузер не сохранил сессию. Откройте Tract в отдельной вкладке и войдите с теми же данными."
            : "Браузер принял данные, но заблокировал сессионную cookie. Откройте Tract в отдельной вкладке HTTPS, затем попробуйте войти снова.",
        );
      }
      if (!session.ok)
        throw new Error("Не удалось проверить сессию. Попробуйте ещё раз.");
      window.location.replace("/");
    } catch (cause) {
      setError(
        cause instanceof Error ? cause.message : "Не удалось выполнить вход",
      );
      setBusy(false);
    }
  }

  return (
    <main className="auth-screen">
      <div className="auth-background" aria-hidden="true" />
      <Link className="auth-brand" href="/" aria-label="Tract">
        <Brand />
        <span>Tract</span>
      </Link>
      <section className="auth-layout">
        <div className="auth-intro">
          <span className="auth-eyebrow">
            <span /> ВАШИ ЛЮДИ. ВАШИ РАЗГОВОРЫ.
          </span>
          <h1>
            Близко, даже
            <br />
            если далеко.
          </h1>
          <p>
            Спокойное пространство для настоящего общения. Чаты, приватные
            диалоги и звонки — без лишнего шума.
          </p>
          <div className="auth-highlights">
            <div>
              <span>
                <LockKeyhole size={17} />
              </span>
              <p>
                <strong>Приватные переписки</strong>
                <small>Секретные чаты защищаются на устройствах</small>
              </p>
            </div>
            <div>
              <span>
                <MessageCircle size={17} />
              </span>
              <p>
                <strong>Ваше личное пространство</strong>
                <small>Сообщения остаются доступными после входа</small>
              </p>
            </div>
            <div>
              <span>
                <Smartphone size={17} />
              </span>
              <p>
                <strong>Работает на ваших устройствах</strong>
                <small>Установите Tract как PWA-приложение</small>
              </p>
            </div>
          </div>
        </div>

        <section
          className="auth-card"
          aria-label={registration ? "Регистрация" : "Вход"}
        >
          <div className="auth-card-mark">
            <Brand />
          </div>
          <span className="auth-card-kicker">БЕЗОПАСНЫЙ ВХОД</span>
          <h2>{registration ? "Создать аккаунт" : "Войти в Tract"}</h2>
          <p className="auth-card-description">
            {registration
              ? "Создайте профиль, чтобы начать общаться."
              : "Введите телефон и пароль, чтобы открыть свои чаты."}
          </p>
          {sessionExpired && (
            <div className="auth-session-note">
              <ShieldCheck size={15} /> Сеанс завершён. Войдите снова, чтобы
              продолжить.
            </div>
          )}
          <form className="auth-form" onSubmit={submit}>
            {registration && (
              <label className="auth-field">
                Ваше имя
                <input
                  autoFocus
                  name="name"
                  autoComplete="name"
                  placeholder="Имя и фамилия"
                  required
                  minLength={2}
                  maxLength={60}
                  value={name}
                  onChange={(event) => setName(event.target.value)}
                />
              </label>
            )}
            <label className="auth-field">
              Номер телефона
              <input
                autoFocus={!registration}
                type="tel"
                name="phone"
                inputMode="tel"
                autoComplete="tel"
                placeholder="+7 999 123-45-67"
                required
                value={phone}
                onChange={(event) => setPhone(event.target.value)}
              />
            </label>
            <label className="auth-field">
              Пароль
              <input
                type="password"
                name="password"
                autoComplete={
                  registration ? "new-password" : "current-password"
                }
                minLength={registration ? 8 : 1}
                maxLength={128}
                placeholder={
                  registration ? "Не менее 8 символов" : "Введите пароль"
                }
                required
                value={password}
                onChange={(event) => setPassword(event.target.value)}
              />
            </label>
            <FormError error={error} />
            <button className="auth-submit" type="submit" disabled={busy}>
              {busy ? (
                <LoaderCircle className="spin" size={18} />
              ) : registration ? (
                <Check size={18} />
              ) : (
                <LockKeyhole size={17} />
              )}
              {registration ? "Создать аккаунт" : "Войти в аккаунт"}
              <ArrowRight size={17} />
            </button>
          </form>
          {registrationEnabled ? (
            <button
              className="auth-switch"
              onClick={() => {
                setRegistration(!registration);
                setError("");
              }}
              type="button"
            >
              {registration ? "Уже есть аккаунт? " : "Впервые в Tract? "}
              <strong>{registration ? "Войти" : "Создать аккаунт"}</strong>
            </button>
          ) : (
            <div className="auth-registration-note">
              Регистрация закрыта. Обратитесь к администратору сервера.
            </div>
          )}
          {registration && (
            <div className="auth-first-admin">
              <ShieldCheck size={14} /> Первый пользователь нового сервера
              автоматически получает права администратора.
            </div>
          )}
          <div className="auth-security">
            <LockKeyhole size={13} /> Сессия защищена и хранится только на
            сервере
          </div>
        </section>
      </section>
      <footer className="auth-footer">
        <span>Tract Messenger</span>
        <span>Ваше общение — под вашим контролем</span>
        <a
          href="https://github.com/markazhusin/Tract"
          target="_blank"
          rel="noreferrer"
        >
          Проект Tract ↗
        </a>
      </footer>
    </main>
  );
}
