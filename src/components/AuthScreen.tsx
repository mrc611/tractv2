"use client";

import { withBase } from "@/lib/base";
import { useEffect, useState } from "react";
import {
  ArrowRight,
  KeyRound,
  Check,
  LoaderCircle,
  LockKeyhole,
  ShieldCheck,
} from "lucide-react";
import { api } from "@/lib/types";
import { markAppReady } from "./Splash";
import { clearMediaCache, startPwa } from "@/lib/pwa";
import { useKeyboard } from "@/lib/keyboard";
import { Brand, FormError } from "./ui";
import { isStandalone } from "./InstallGuide";

export function AuthScreen({
  sessionExpired = false,
  build = "",
}: {
  sessionExpired?: boolean;
  build?: string;
}) {
  const [registration, setRegistration] = useState(false);
  const [invite, setInvite] = useState("");
  const [name, setName] = useState("");
  const [login, setLogin] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  // Installed iOS app has its own cookie jar: allow signing in with the
  // one-time code shown by the install guide in Safari.
  const [standalone, setStandalone] = useState(false);
  const [codeMode, setCodeMode] = useState(false);
  const [handoff, setHandoff] = useState("");
  const [recoveryMode, setRecoveryMode] = useState(false);
  const [recoveryLogin, setRecoveryLogin] = useState("");
  const [recoveryCode, setRecoveryCode] = useState("");
  const [recoveryPassword, setRecoveryPassword] = useState("");
  const [recoveryRepeat, setRecoveryRepeat] = useState("");
  useKeyboard();

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setStandalone(isStandalone());
      if (new URLSearchParams(window.location.search).get("handoff") === "1")
        setCodeMode(true);
    }, 0);
    return () => window.clearTimeout(timer);
  }, []);

  useEffect(() => {
    try {
      // Discard the obsolete demo-client flag; authentication is determined by
      // the HttpOnly server session, never by a stale browser-storage marker.
      localStorage.removeItem("tract-signed-out");
    } catch {}
    markAppReady();
    if ("serviceWorker" in navigator) startPwa(build);
    // No authenticated media may survive on a signed-out device.
    void clearMediaCache();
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
      if (recoveryMode) {
        if (recoveryPassword !== recoveryRepeat) {
          throw new Error("Пароли не совпадают");
        }
        await api("recovery-redeem", {
          login: recoveryLogin,
          code: recoveryCode,
          password: recoveryPassword,
        });
        setRecoveryMode(false);
        setLogin(recoveryLogin);
        setPassword("");
        setRecoveryCode("");
        setRecoveryPassword("");
        setRecoveryRepeat("");
        setError("");
        setBusy(false);
        return;
      }
      const wasRegistration = registration;
      if (codeMode) await api("handoff-login", { code: handoff });
      else
        await api(wasRegistration ? "register" : "login", {
          name,
          login,
          password,
          ...(wasRegistration && invite ? { invite } : {}),
        });
      const session = await fetch(withBase("/api/tract"), {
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
      // A new login must not inherit the previous account's device-only media.
      await clearMediaCache();
      window.location.replace(withBase("/"));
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
      <div className="auth-preface">
        <div className="auth-form-brand">
          <Brand />
          <span>Tract</span>
        </div>
        <p className="auth-pitch">Ваши люди.<br /><em>Ваши разговоры.</em></p>
        <p className="auth-preface-note">Чаты, звонки и секретные переписки на вашем сервере.</p>
      </div>
      <section className="auth-simple-form" aria-labelledby="auth-title">
        <div className="auth-form-brand">
          <Brand />
          <span>Tract</span>
        </div>
        <h1 id="auth-title">
          {recoveryMode
            ? "Восстановление доступа"
            : registration
              ? "Создать аккаунт"
              : codeMode
                ? "Вход по коду"
                : "Вход в Tract"}
        </h1>
        {!registration && !codeMode && (
          <p className="auth-form-note">Войдите, чтобы открыть свои чаты.</p>
        )}
        {sessionExpired && (
          <p className="auth-session-note">
            <ShieldCheck size={15} /> Сеанс завершён. Войдите снова.
          </p>
        )}
        {recoveryMode ? (
          <form className="auth-form" onSubmit={submit}>
            <p className="auth-form-note">
              Введите ID, код восстановления и новый пароль.
            </p>
            <label className="auth-field">
              ID (логин)
              <input
                name="login"
                autoComplete="username"
                required
                minLength={3}
                maxLength={32}
                value={recoveryLogin}
                onChange={(event) =>
                  setRecoveryLogin(
                    event.target.value.replace(/^@+/, "").toLowerCase(),
                  )
                }
              />
            </label>
            <label className="auth-field">
              Код восстановления
              <input
                name="recoveryCode"
                autoComplete="one-time-code"
                autoCapitalize="characters"
                autoCorrect="off"
                spellCheck={false}
                required
                minLength={8}
                maxLength={20}
                value={recoveryCode}
                onChange={(event) =>
                  setRecoveryCode(
                    event.target.value.toUpperCase().replace(/\s+/g, ""),
                  )
                }
              />
            </label>
            <label className="auth-field">
              Новый пароль
              <input
                type="password"
                name="password"
                autoComplete="new-password"
                minLength={8}
                maxLength={128}
                required
                value={recoveryPassword}
                onChange={(event) => setRecoveryPassword(event.target.value)}
              />
            </label>
            <label className="auth-field">
              Повторите пароль
              <input
                type="password"
                name="passwordRepeat"
                autoComplete="new-password"
                minLength={8}
                maxLength={128}
                required
                value={recoveryRepeat}
                onChange={(event) => setRecoveryRepeat(event.target.value)}
              />
            </label>
            <FormError error={error} />
            <button className="auth-submit" type="submit" disabled={busy}>
              {busy ? (
                <LoaderCircle className="spin" size={18} />
              ) : (
                <KeyRound size={17} />
              )}
              Сбросить пароль
              <ArrowRight size={17} />
            </button>
          </form>
        ) : codeMode ? (
          <form className="auth-form" onSubmit={submit}>
            <p className="auth-code-note">
              Откройте Tract в Safari, где вы уже вошли, — код показан в
              инструкции по установке (или на странице /ios).
            </p>
            <label className="auth-field">
              Код из Safari
              <input
                name="handoff"
                className="auth-code-input"
                autoComplete="one-time-code"
                autoCapitalize="characters"
                autoCorrect="off"
                spellCheck={false}
                placeholder="XXXXXX"
                required
                minLength={6}
                maxLength={6}
                value={handoff}
                onChange={(event) =>
                  setHandoff(
                    event.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ""),
                  )
                }
              />
            </label>
            <FormError error={error} />
            <button className="auth-submit" type="submit" disabled={busy}>
              {busy ? (
                <LoaderCircle className="spin" size={18} />
              ) : (
                <KeyRound size={17} />
              )}
              Войти по коду
              <ArrowRight size={17} />
            </button>
          </form>
        ) : (
        <form className="auth-form" onSubmit={submit}>
          {registration && (
            <label className="auth-field">
              Отображаемое имя
              <input
                name="name"
                autoComplete="nickname"
                placeholder="Например, Алекс"
                required
                minLength={2}
                maxLength={60}
                value={name}
                onChange={(event) => setName(event.target.value)}
              />
            </label>
          )}
          <label className="auth-field">
            ID (логин)
            <input
              name="login"
              autoComplete="username"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              placeholder="Например, @username"
              required
              minLength={3}
              maxLength={32}
              value={login}
              onChange={(event) =>
                setLogin(
                  event.target.value.replace(/^@+/, "").toLowerCase(),
                )
              }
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
        )}
        {!recoveryMode && !codeMode && !registration && (
          <button
            className="auth-switch"
            type="button"
            onClick={() => {
              setRecoveryMode(true);
              setError("");
            }}
          >
            Забыли пароль? <strong>Восстановить доступ по коду</strong>
          </button>
        )}
        {recoveryMode && (
          <button
            className="auth-switch"
            type="button"
            onClick={() => {
              setRecoveryMode(false);
              setError("");
            }}
          >
            <strong>Вернуться ко входу</strong>
          </button>
        )}
        {(standalone || codeMode) && !registration && (
          <button
            className="auth-switch"
            type="button"
            onClick={() => {
              setCodeMode(!codeMode);
              setError("");
            }}
          >
            {codeMode ? (
              <strong>Войти по ID и паролю</strong>
            ) : (
              <>
                Уже вошли в Safari? <strong>Войти с кодом из Safari</strong>
              </>
            )}
          </button>
        )}
        {invite ? (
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
        <p className="auth-platform-links">
          <a href={withBase("/android")}>Приложение для Android (APK)</a>
        </p>
      </section>
    </main>
  );
}
