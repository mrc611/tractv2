"use client";
import { useEffect, useState } from "react";
import {
  Bell,
  Volume2,
  Wallpaper,
  Rows3,
  CornerDownLeft,
  ShieldCheck,
  Smartphone,
  ChevronRight,
  Save,
  LogOut,
  UsersRound,
  Download,
  ExternalLink,
  Check,
  LoaderCircle,
  Monitor,
  LockKeyhole,
  CloudOff,
  Info,
} from "lucide-react";
import { Dialog, Avatar, Toggle, FormError } from "./ui";
import { api, type Snapshot, type Action } from "@/lib/types";
type InstallPrompt = Event & {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: string }>;
};
export function Settings({
  data,
  action,
  onClose,
  onLogout,
  onAdmin,
  notify,
  install,
}: {
  data: Snapshot;
  action: Action;
  onClose: () => void;
  onLogout: () => void;
  onAdmin: () => void;
  notify: (s: string) => void;
  install: InstallPrompt | null;
}) {
  const [tab, setTab] = useState("profile"),
    [name, setName] = useState(data.me.name),
    [bio, setBio] = useState(data.me.bio),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [installHelp, setInstallHelp] = useState(false),
    [installed, setInstalled] = useState(false);
  useEffect(() => {
    const timer = window.setTimeout(
      () =>
        setInstalled(window.matchMedia("(display-mode: standalone)").matches),
      0,
    );
    return () => window.clearTimeout(timer);
  }, []);
  const pref = data.me.preferences;
  async function setPref(key: string, enabled: boolean) {
    setError("");
    try {
      if (key === "notifications" && enabled) {
        if (!("Notification" in window))
          throw new Error(
            "В этом браузере уведомления недоступны. На iPhone установите приложение на экран «Домой».",
          );
        if ((await Notification.requestPermission()) !== "granted")
          throw new Error("Разрешите уведомления в настройках браузера.");
      }
      if (
        key === "notifications" &&
        "serviceWorker" in navigator &&
        "PushManager" in window
      ) {
        try {
          const reg = await navigator.serviceWorker.ready;
          let sub = await reg.pushManager.getSubscription();
          if (enabled) {
            const config = await api("push-config");
            const raw = atob(
              config.publicKey.replace(/-/g, "+").replace(/_/g, "/"),
            );
            if (!sub)
              sub = await reg.pushManager.subscribe({
                userVisibleOnly: true,
                applicationServerKey: Uint8Array.from(raw, (c) =>
                  c.charCodeAt(0),
                ),
              });
            await api("push-subscribe", { subscription: sub.toJSON() });
          } else if (sub) {
            await api("push-unsubscribe", { endpoint: sub.endpoint });
            await sub.unsubscribe();
          }
        } catch {
          notify(
            "Системный push недоступен. Уведомления будут работать, пока Tract открыт.",
          );
        }
      }
      await action("preferences", { key, enabled });
    } catch (e) {
      setError((e as Error).message);
    }
  }
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      await action("profile", { name, bio });
      notify("Профиль сохранён");
      onClose();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog title="Настройки" kicker="ВАШЕ ПРОСТРАНСТВО" onClose={onClose}>
      <div className="dialog-body">
        <div className="segmented-tabs settings-tabs">
          {[
            ["profile", "Профиль"],
            ["app", "Приложение"],
            ["about", "О Tract"],
          ].map(([v, l]) => (
            <button
              key={v}
              className={tab === v ? "selected" : ""}
              onClick={() => {
                setTab(v);
                setError("");
              }}
            >
              {l}
            </button>
          ))}
        </div>
        {tab === "profile" ? (
          <>
            <form className="form-stack" onSubmit={save}>
              <div className="profile-identity">
                <Avatar src={data.me.avatar} name={name} size={64} />
                <div>
                  <h3>{name}</h3>
                  <p>{data.me.phone || "Номер не указан"}</p>
                  <span className="role-badge">
                    {data.me.role === "admin" ? "Администратор" : "Участник"}
                  </span>
                </div>
              </div>
              <label className="field">
                Имя
                <input
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  required
                  minLength={2}
                  maxLength={60}
                />
              </label>
              <label className="field">
                О себе
                <textarea
                  value={bio}
                  onChange={(e) => setBio(e.target.value)}
                  maxLength={180}
                  rows={2}
                />
              </label>
              <button className="primary-btn" disabled={busy}>
                {busy ? (
                  <LoaderCircle size={16} className="spin" />
                ) : (
                  <Check size={16} />
                )}
                Сохранить профиль
              </button>
            </form>
            <div className="settings-section">
              <div className="form-section-heading">Аккаунт</div>
              <button className="setting-row clickable" onClick={onAdmin}>
                <ShieldCheck />
                <span>Управление пространством</span>
                <ChevronRight />
              </button>
              <button
                className="setting-row clickable danger"
                onClick={onLogout}
              >
                <LogOut />
                <span>Выйти из аккаунта</span>
              </button>
            </div>
          </>
        ) : tab === "app" ? (
          <>
            <div className="form-section-heading">Уведомления и оформление</div>
            {(
              [
                [
                  "notifications",
                  "Уведомления",
                  "О новых сообщениях в фоне",
                  Bell,
                  false,
                ],
                [
                  "sounds",
                  "Звуки",
                  "Сигнал входящего сообщения",
                  Volume2,
                  false,
                ],
                [
                  "wallpaper",
                  "Рельефный фон",
                  "Топографическая карта в чатах",
                  Wallpaper,
                  true,
                ],
                [
                  "compact",
                  "Компактный вид",
                  "Меньше отступов между сообщениями",
                  Rows3,
                  false,
                ],
                [
                  "enterSend",
                  "Отправлять по Enter",
                  "Shift + Enter — новая строка",
                  CornerDownLeft,
                  true,
                ],
              ] as const
            ).map(([k, l, desc, Icon, def]) => (
              <div className="setting-row" key={k}>
                <Icon />
                <span>
                  {l}
                  <small>{desc}</small>
                </span>
                <Toggle
                  on={Boolean(pref[k] ?? def)}
                  label={l}
                  onClick={() => setPref(k, !Boolean(pref[k] ?? def))}
                />
              </div>
            ))}
            <div className="settings-section">
              <div className="info-note">
                <Smartphone size={24} />
                <div>
                  <strong>Tract всегда под рукой</strong>
                  <p>
                    Установите приложение для отдельного окна, быстрого запуска
                    и чтения переписки без сети.
                  </p>
                </div>
              </div>
              <button
                className="secondary-btn full"
                onClick={async () => {
                  if (install) {
                    await install.prompt();
                    const r = await install.userChoice;
                    if (r.outcome === "accepted") setInstalled(true);
                  } else setInstallHelp(!installHelp);
                }}
                disabled={installed}
              >
                {installed ? <Check size={16} /> : <Download size={16} />}{" "}
                {installed ? "Приложение установлено" : "Установить приложение"}
              </button>
              {installHelp && (
                <p className="help-text">
                  В Chrome или Edge откройте меню браузера → «Установить
                  приложение». На iPhone: Safari → «Поделиться» → «На экран
                  Домой». Если вы в окне предпросмотра, откройте Tract в
                  отдельной вкладке.
                </p>
              )}
            </div>
          </>
        ) : (
          <div className="about-app">
            <div className="about-mark">
              <MessageMark />
            </div>
            <h3>
              Tract Messenger <span>1.0</span>
            </h3>
            <p>Ваши люди. Ваши разговоры.</p>
            <div className="info-note">
              <LockKeyhole />
              <div>
                <strong>О приватности</strong>
                <p>
                  В секретных чатах используются X25519, HKDF-SHA256 и
                  AES-256-GCM. Закрытый ключ не покидает браузер. Обычные чаты
                  сохраняются на сервере.
                </p>
              </div>
            </div>
            <div className="info-note">
              <Monitor />
              <div>
                <strong>Веб-редакция Tract</strong>
                <p>
                  Самостоятельный веб-клиент на основе идей Tract Марка Ажусина.
                  Вход по телефону, PostgreSQL и WebRTC. Не подключается к
                  нативной mesh-сети.
                </p>
              </div>
            </div>
            <a
              className="secondary-btn"
              href="https://github.com/markazhusin/Tract"
              rel="noreferrer"
              target="_blank"
            >
              Исходный проект <ExternalLink size={14} />
            </a>
            <small>Tract © Mark Azhusin · AGPL-3.0</small>
          </div>
        )}
        <FormError error={error} />
      </div>
    </Dialog>
  );
}
function MessageMark() {
  return (
    <svg viewBox="0 0 32 32">
      <path d="M3 15 29 4l-5 24-9-7-4 4 1-9 11-8-14 10Z" fill="currentColor" />
    </svg>
  );
}
