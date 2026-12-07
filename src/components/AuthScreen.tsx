"use client";

import { useEffect, useState } from "react";
import {
  ArrowRight,
  Check,
  LoaderCircle,
  LockKeyhole,
  ShieldCheck,
} from "lucide-react";
import { api } from "@/lib/types";
import { startPwa } from "@/lib/pwa";
import { Brand, FormError } from "./ui";
import { PhoneInput } from "./PhoneInput";

export function AuthScreen({
  registrationEnabled = true,
  sessionExpired = false,
  build = "",
}: {
  registrationEnabled?: boolean;
  sessionExpired?: boolean;
  build?: string;
}) {
  const [registration, setRegistration] = useState(false);
  const [invite, setInvite] = useState("");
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
    if ("serviceWorker" in navigator) startPwa(build);
    const token =
      new URLSearchParams(window.location.search).get("invite") || "";
    if (token) {
      const timer = window.setTimeout(() => {
        setInvite(token);
        setRegistration(true);
      }, 0);
      return () => window.clearTimeout(timer);
    }
  }, [build]);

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
        ...(wasRegistration && invite ? { invite } : {}),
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
    <main className="auth-screen auth-simple">
      <div className="auth-background" aria-hidden="true" />
      <section
        className="auth-simple-form"
        aria-label={registration ? "Регистрация" : "Вход"}
      >
        <div className="auth-form-brand">
          <Brand />
          <span>Tract</span>
        </div>
        <h1>{registration ? "Создать аккаунт" : "Вход"}</h1>
        {sessionExpired && (
          <p className="auth-session-note">
            <ShieldCheck size={15} /> Сеанс завершён. Войдите снова.
          </p>
        )}
        <form className="auth-form" onSubmit={submit}>
          {registration && (
            <label className="auth-field">
              Ваше имя
              <input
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
            <PhoneInput
              name="phone"
              required
              value={phone}
              onChange={setPhone}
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
            {registration ? "Создать аккаунт" : "Войти"}
            <ArrowRight size={17} />
          </button>
        </form>
        {registrationEnabled || invite ? (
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
          <p className="auth-registration-note">
            Регистрация закрыта. Обратитесь к администратору сервера.
          </p>
        )}
      </section>
    </main>
  );
}
