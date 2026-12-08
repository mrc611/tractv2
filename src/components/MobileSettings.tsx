"use client";
import { withBase } from "@/lib/base";
import { useCallback, useEffect, useRef, useState } from "react";
import { BACK_MS, dragX, releaseMs, resetX, slideX } from "@/lib/swipe";
import { markTabRebase, setTabDrag } from "./MobileTabs";
import {
  AtSign,
  Bell,
  Check,
  ChevronLeft,
  ChevronRight,
  Database,
  Download,
  KeyRound,
  Link2,
  UsersRound,
  EyeOff,
  LoaderCircle,
  LogOut,
  MonitorSmartphone,
  Palette,
  RefreshCw,
  ShieldCheck,
  Smartphone,
  Trash2,
  UserRound,
  Volume2,
  X,
} from "lucide-react";
import { AsYouType } from "libphonenumber-js/min";
import { Avatar, FormError, Toggle } from "./ui";
import { PhoneInput } from "./PhoneInput";
import { api, type Action, type Snapshot } from "@/lib/types";
import { disablePush, enablePush, pushAvailable } from "@/lib/push-client";
import { forcePwaUpdate } from "@/lib/pwa";
import { useScreenHistory } from "@/lib/nav";
type InstallPrompt = Event & {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: string }>;
};
type Screen =
  | null
  | "edit"
  | "devices"
  | "notifications"
  | "privacy"
  | "data"
  | "appearance"
  | "admin"
  | "password";
type DeviceSession = { current: boolean; agent: string; createdAt: string };
const PULL = 84;
const SWIPE = 112;
const TITLES: Record<Exclude<Screen, null>, string> = {
  edit: "Мой профиль",
  devices: "Устройства",
  notifications: "Уведомления и звуки",
  privacy: "Конфиденциальность",
  data: "Данные и память",
  appearance: "Оформление",
  admin: "Администрирование",
  password: "Сменить пароль",
};
function deviceName(agent: string) {
  const system = /iPhone/.test(agent)
    ? "iPhone"
    : /iPad/.test(agent)
      ? "iPad"
      : /Android/.test(agent)
        ? "Android"
        : /Macintosh/.test(agent)
          ? "Mac"
          : /Windows/.test(agent)
            ? "Windows"
            : /Linux/.test(agent)
              ? "Linux"
              : "Браузер";
  const browser = /Edg\//.test(agent)
    ? "Edge"
    : /OPR\//.test(agent)
      ? "Opera"
      : /Chrome\//.test(agent)
        ? "Chrome"
        : /Firefox\//.test(agent)
          ? "Firefox"
          : /Safari\//.test(agent)
            ? "Safari"
            : "";
  return browser ? `${system} · ${browser}` : system;
}
function formatBytes(value: number) {
  if (!value) return "0 КБ";
  if (value >= 1024 * 1024) return (value / 1048576).toFixed(1) + " МБ";
  return Math.max(1, Math.round(value / 1024)) + " КБ";
}
export function MobileSettings({
  data,
  action,
  onClose,
  onLogout,
  onAdmin,
  onTabSwipe,
  notify,
  install,
  build = "",
  version = "",
  animateIn = true,
}: {
  data: Snapshot;
  action: Action;
  onClose: () => void;
  onLogout: () => void;
  onAdmin: () => void;
  onTabSwipe?: (delta: number) => void;
  notify: (s: string) => void;
  install: InstallPrompt | null;
  build?: string;
  version?: string;
  /** false when reached by a tab swipe: that swipe already was the transition. */
  animateIn?: boolean;
}) {
  const [screen, setScreen] = useState<Screen>(null),
    [name, setName] = useState(data.me.name),
    [bio, setBio] = useState(data.me.bio),
    [handle, setHandle] = useState(data.me.handle || ""),
    [discoverable, setDiscoverable] = useState(data.me.discoverable !== false),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [installHelp, setInstallHelp] = useState(false),
    [installed, setInstalled] = useState(false),
    [expanded, setExpanded] = useState(false),
    [full, setFull] = useState(false),
    [sessions, setSessions] = useState<DeviceSession[] | null>(null),
    [confirmEnd, setConfirmEnd] = useState(false),
    [usage, setUsage] = useState(0),
    [confirmClear, setConfirmClear] = useState(false),
    [confirmLogout, setConfirmLogout] = useState(false),
    [inviteUrl, setInviteUrl] = useState(""),
    [inviteBusy, setInviteBusy] = useState(false),
    [adminName, setAdminName] = useState(""),
    [adminPhone, setAdminPhone] = useState(""),
    [adminPassword, setAdminPassword] = useState(""),
    [adminRole, setAdminRole] = useState<"user" | "admin">("user"),
    [adminBusy, setAdminBusy] = useState(false),
    [adminError, setAdminError] = useState(""),
    [currentPassword, setCurrentPassword] = useState(""),
    [newPassword, setNewPassword] = useState(""),
    [repeatPassword, setRepeatPassword] = useState(""),
    [passwordBusy, setPasswordBusy] = useState(false),
    [updateState, setUpdateState] = useState<
      "idle" | "checking" | "reloading" | "offline" | "unsupported"
    >("idle"),
    [pushState, setPushState] = useState<
      "checking" | "on" | "off" | "blocked" | "unsupported"
    >("checking");

  useScreenHistory(screen !== null, () => setScreen(null));
  const runUpdate = async () => {
    if (updateState === "checking" || updateState === "reloading") return;
    setUpdateState("checking");
    const result = await forcePwaUpdate();
    if (result === "offline") setUpdateState("offline");
    else if (result === "unsupported") setUpdateState("unsupported");
    else setUpdateState("reloading");
  };
  // The switch shows this device, not the account: permission may be missing
  // here even when another device already receives pushes.
  const refreshPush = useCallback(async () => {
    if (!pushAvailable()) {
      setPushState("unsupported");
      return;
    }
    if (Notification.permission === "denied") {
      setPushState("blocked");
      return;
    }
    if (Notification.permission !== "granted") {
      setPushState("off");
      return;
    }
    try {
      const registration = await navigator.serviceWorker.ready;
      const sub = await registration.pushManager.getSubscription();
      setPushState(sub ? "on" : "off");
    } catch {
      setPushState("off");
    }
  }, []);
  useEffect(() => {
    if (screen !== "notifications") return;
    const timer = window.setTimeout(() => void refreshPush(), 0);
    return () => window.clearTimeout(timer);
  }, [screen, refreshPush]);
  const rootRef = useRef<HTMLElement>(null),
    scroll = useRef<HTMLDivElement>(null),
    swipeRef = useRef(onTabSwipe),
    expandedRef = useRef(expanded);

  useEffect(() => {
    swipeRef.current = onTabSwipe;
  }, [onTabSwipe]);
  useEffect(() => {
    expandedRef.current = expanded;
  }, [expanded]);
  useEffect(() => {
    const timer = window.setTimeout(
      () =>
        setInstalled(window.matchMedia("(display-mode: standalone)").matches),
      0,
    );
    return () => window.clearTimeout(timer);
  }, []);
  useEffect(() => {
    const timer = window.setTimeout(() => {
      setName(data.me.name);
      setBio(data.me.bio);
      setHandle(data.me.handle || "");
      setDiscoverable(data.me.discoverable !== false);
    }, 0);
    return () => window.clearTimeout(timer);
  }, [data.me.name, data.me.bio, data.me.handle, data.me.discoverable]);
  useEffect(() => {
    document.documentElement.classList.toggle("tg-viewing-avatar", full);
    return () => document.documentElement.classList.remove("tg-viewing-avatar");
  }, [full]);
  useEffect(() => {
    const timer = window.setTimeout(() => {
      setConfirmEnd(false);
      setConfirmClear(false);
      setConfirmLogout(false);
    }, 0);
    return () => window.clearTimeout(timer);
  }, [screen]);
  useEffect(() => {
    if (screen !== "devices") return;
    let alive = true;
    void api("sessions-list")
      .then((result) => {
        if (alive)
          setSessions(
            (result as { sessions?: DeviceSession[] }).sessions || [],
          );
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [screen]);
  useEffect(() => {
    if (screen !== "data") return;
    void navigator.storage
      ?.estimate?.()
      .then((estimate) => setUsage(estimate.usage || 0))
      .catch(() => {});
  }, [screen, confirmClear]);
  // Horizontal edge-swipe goes back, vertical pull-down grows the avatar.
  useEffect(() => {
    const element = scroll.current;
    if (!element) return;
    let x = 0,
      y = 0,
      tabDx = 0,
      lastX = 0,
      lastAt = 0,
      velocity = 0,
      leaving = false,
      direction: "none" | "h" | "v" = "none",
      started = false;
    const began = (event: TouchEvent) => {
      if (event.touches.length !== 1 || leaving) return;
      x = lastX = event.touches[0].clientX;
      y = event.touches[0].clientY;
      lastAt = performance.now();
      tabDx = 0;
      velocity = 0;
      direction = "none";
      started = true;
    };
    const moved = (event: TouchEvent) => {
      if (!started) return;
      const dx = (event.touches[0]?.clientX ?? x) - x,
        dy = (event.touches[0]?.clientY ?? y) - y,
        now = performance.now(),
        cx = event.touches[0]?.clientX ?? lastX;
      if (now > lastAt) velocity = (cx - lastX) / (now - lastAt);
      lastX = cx;
      lastAt = now;
      if (direction === "none" && (Math.abs(dx) > 14 || Math.abs(dy) > 14))
        direction = Math.abs(dx) > Math.abs(dy) ? "h" : "v";
      if (direction === "h") {
        if (screen === null) {
          // Tab swipe, same as the other tabs: the page follows the finger,
          // rubber-bands past the last tab (no wrap-around to Contacts) and
          // the tab pill tracks it.
          event.preventDefault();
          const root = rootRef.current;
          const width = root?.getBoundingClientRect().width || 360;
          const shift = dx < 0 ? dx * 0.25 : Math.min(width, dx);
          if (root) dragX(root, shift);
          tabDx = shift;
          if (dx > 0) setTabDrag(-shift / width, true);
          return;
        }
        if (dx > 8) event.preventDefault();
        if (x < 46 && dx > SWIPE) {
          started = false;
          setScreen(null);
        }
        return;
      }
      if (direction !== "v" || screen !== null || element.scrollTop > 0) return;
      if (dy <= 0) return;
      event.preventDefault();
      if (dy < PULL) return;
      x = event.touches[0]?.clientX ?? x;
      y = event.touches[0]?.clientY ?? y;
      if (!expandedRef.current) setExpanded(true);
      else setFull(true);
    };
    const ended = () => {
      const wasTab = started && direction === "h" && screen === null;
      started = false;
      const root = rootRef.current;
      if (!wasTab || !root) return;
      const width = root.getBoundingClientRect().width || 360;
      const flick =
        Math.abs(velocity) > 0.5 && Math.sign(velocity) === Math.sign(tabDx);
      // Settings is the last tab: only a swipe to the right leaves it.
      if (
        tabDx <= 0 ||
        !(tabDx > width * 0.3 || (flick && tabDx > 30))
      ) {
        setTabDrag(0, false);
        slideX(root, 0, BACK_MS, () => resetX(root));
        return;
      }
      leaving = true;
      setTabDrag(-1, false);
      slideX(root, width, releaseMs(width - tabDx, velocity), () => {
        markTabRebase();
        swipeRef.current?.(-1);
      });
    };
    element.addEventListener("touchstart", began, { passive: true });
    element.addEventListener("touchmove", moved, { passive: false });
    element.addEventListener("touchend", ended);
    element.addEventListener("touchcancel", ended);
    return () => {
      element.removeEventListener("touchstart", began);
      element.removeEventListener("touchmove", moved);
      element.removeEventListener("touchend", ended);
      element.removeEventListener("touchcancel", ended);
    };
  }, [screen]);

  useEffect(() => {
    const root = rootRef.current;
    if (!root || window.matchMedia("(prefers-reduced-motion: reduce)").matches)
      return;
    // Reached by a tab swipe: that swipe itself was the transition.
    if (!animateIn || !window.matchMedia("(max-width: 760px)").matches) return;
    // One compositor-only CSS slide on the root.
    root.style.willChange = "transform";
    dragX(root, root.getBoundingClientRect().width || 360);
    void root.offsetWidth;
    slideX(root, 0, 340, () => resetX(root));
    // Only on mount.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    if (
      !screen ||
      window.matchMedia("(prefers-reduced-motion: reduce)").matches
    )
      return;
    const element = scroll.current?.querySelector(".tg-sub, .tg-form");
    if (!element) return;
    const animation = (element as HTMLElement).animate(
      [
        { opacity: 0, transform: "translate3d(18px, 0, 0)" },
        { opacity: 1, transform: "translate3d(0, 0, 0)" },
      ],
      { duration: 240, easing: "cubic-bezier(0.32, 0.72, 0, 1)" },
    );
    return () => animation.cancel();
  }, [screen]);
  const pref = data.me.preferences;
  const pushOn = pushState === "on" && pref.notifications !== false;
  async function setPref(key: string, enabled: boolean) {
    setError("");
    try {
      await action("preferences", { key, enabled });
    } catch (e) {
      setError((e as Error).message);
    }
  }
  async function togglePush() {
    setError("");
    if (pushState === "unsupported") {
      setError(
        "В этом браузере уведомления недоступны. На iPhone установите приложение на экран «Домой».",
      );
      return;
    }
    if (pushState === "blocked") {
      setError(
        "Уведомления запрещены в настройках браузера для этого сайта. Разрешите их и откройте экран снова.",
      );
      return;
    }
    try {
      if (pushOn) {
        await disablePush();
        await action("preferences", { key: "notifications", enabled: false });
        setPushState("off");
        return;
      }
      // One tap both asks the browser for permission and registers the device.
      if (Notification.permission !== "granted") {
        const permission = await Notification.requestPermission();
        if (permission !== "granted") {
          setPushState(permission === "denied" ? "blocked" : "off");
          setError(
            permission === "denied"
              ? "Уведомления запрещены в настройках браузера для этого сайта."
              : "Разрешение на уведомления не выдано",
          );
          return;
        }
      }
      await enablePush();
      await action("preferences", { key: "notifications", enabled: true });
      setPushState("on");
    } catch (e) {
      setError((e as Error).message);
    }
  }
  async function toggleDiscoverable(next: boolean) {
    setDiscoverable(next);
    setError("");
    try {
      await action("profile", { discoverable: next });
      notify(next ? "Вас можно найти по @ID" : "Поиск по @ID выключен");
    } catch (e) {
      setDiscoverable(!next);
      setError((e as Error).message);
    }
  }
  async function saveProfile(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      await action("profile", { name, bio, handle, discoverable });
      notify("Профиль сохранён");
      setScreen(null);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function endOthers() {
    setBusy(true);
    setError("");
    try {
      await action("sessions-end-others");
      setSessions((list) =>
        list ? list.filter((session) => session.current) : list,
      );
      setConfirmEnd(false);
      notify("Другие сеансы завершены");
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function clearData() {
    setBusy(true);
    setError("");
    try {
      if ("caches" in window) {
        const keys = await caches.keys();
        await Promise.all(keys.map((key) => caches.delete(key)));
      }
      for (let index = localStorage.length - 1; index >= 0; index--) {
        const key = localStorage.key(index);
        if (
          key &&
          (key === "tract-offline" ||
            key.startsWith("tract-draft:") ||
            key.startsWith("tract-secret-store:") ||
            key.startsWith("tract-trust:"))
        )
          localStorage.removeItem(key);
      }
      setConfirmClear(false);
      notify("Кеш, черновики и локальные секретные чаты очищены");
      const estimate = await navigator.storage?.estimate?.();
      setUsage(estimate?.usage || 0);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function createInvite() {
    setInviteBusy(true);
    setAdminError("");
    try {
      const result = await action("invite-create");
      const token = String(result.token || "");
      setInviteUrl(
        window.location.origin +
          withBase("/?invite=") +
          encodeURIComponent(token),
      );
    } catch (e) {
      setAdminError((e as Error).message);
    } finally {
      setInviteBusy(false);
    }
  }
  async function createUser(e: React.FormEvent) {
    e.preventDefault();
    setAdminBusy(true);
    setAdminError("");
    try {
      await action("admin-create", {
        name: adminName,
        phone: adminPhone,
        password: adminPassword,
        role: adminRole,
      });
      setAdminName("");
      setAdminPhone("");
      setAdminPassword("");
      setAdminRole("user");
      notify("Пользователь создан");
    } catch (e) {
      setAdminError((e as Error).message);
    } finally {
      setAdminBusy(false);
    }
  }
  async function changePassword(e: React.FormEvent) {
    e.preventDefault();
    setAdminError("");
    if (newPassword !== repeatPassword) {
      setAdminError("Новые пароли не совпадают");
      return;
    }
    setPasswordBusy(true);
    try {
      await action("change-password", {
        current: currentPassword,
        next: newPassword,
      });
      setCurrentPassword("");
      setNewPassword("");
      setRepeatPassword("");
      notify("Пароль изменён");
      setScreen(null);
    } catch (e) {
      setAdminError((e as Error).message);
    } finally {
      setPasswordBusy(false);
    }
  }
  const back = () => (screen ? setScreen(null) : onClose());
  const navRow = (
    id: Exclude<Screen, null>,
    title: string,
    description: string,
    Icon: typeof Bell,
    color: string,
    extra?: string,
  ) => (
    <button className="tg-row" onClick={() => setScreen(id)}>
      <span className={"tg-icon " + color}>
        <Icon size={17} />
      </span>
      <span className="tg-row-copy">
        {title}
        {description && <small>{description}</small>}
      </span>
      {extra && <span className="tg-row-extra">{extra}</span>}
      <ChevronRight size={17} className="tg-chevron" />
    </button>
  );
  const toggleRow = (
    key: string,
    title: string,
    description: string,
    Icon: typeof Bell,
    color: string,
    fallback: boolean,
  ) => {
    const on = Boolean(pref[key] ?? fallback);
    return (
      <div className="tg-row static" key={key}>
        <span className={"tg-icon " + color}>
          <Icon size={17} />
        </span>
        <span className="tg-row-copy">
          {title}
          <small>{description}</small>
        </span>
        <Toggle on={on} label={title} onClick={() => void setPref(key, !on)} />
      </div>
    );
  };
  const others = sessions?.filter((session) => !session.current).length || 0;
  return (
    <section
      ref={rootRef}
      className={
        "tg-settings " + (expanded && screen === null ? "expanded" : "")
      }
    >
      <header className="tg-topbar">
        <button className="tg-circle" onClick={back} aria-label="Назад">
          <ChevronLeft size={22} />
        </button>
        <span className="tg-topbar-title">
          {screen ? TITLES[screen] : "Настройки"}
        </span>
        <span className="tg-circle ghost" aria-hidden="true" />
      </header>
      <div className="tg-settings-scroll" ref={scroll}>
        {screen === null ? (
          <>
            <div className="tg-hero">
              <button
                className="tg-hero-media"
                onClick={() => (expanded ? setFull(true) : setExpanded(true))}
                aria-label="Фото профиля"
              >
                <Avatar src={data.me.avatar} name={data.me.name} size={104} />
              </button>
              <div className="tg-hero-info">
                <h2>{name}</h2>
                <p>
                  {data.me.phone
                    ? new AsYouType().input(data.me.phone)
                    : "Номер не указан"}
                  {handle ? " · @" + handle : ""}
                </p>
              </div>
            </div>
            <div className="tg-hint">
              {expanded
                ? "Потяните вниз ещё раз, чтобы открыть фото"
                : "Потяните вниз, чтобы увеличить фото"}
            </div>

            <div className="tg-card">
              {navRow(
                "edit",
                "Мой профиль",
                "Имя, @ID и описание",
                UserRound,
                "red",
              )}
              {navRow(
                "password",
                "Сменить пароль",
                "Безопасность аккаунта",
                KeyRound,
                "grey",
              )}
            </div>
            <div className="tg-card">
              {navRow(
                "devices",
                "Устройства",
                "Активные сеансы",
                MonitorSmartphone,
                "orange",
              )}
              {navRow(
                "notifications",
                "Уведомления и звуки",
                "Push и сигналы сообщений",
                Bell,
                "red",
              )}
              {navRow(
                "privacy",
                "Конфиденциальность",
                "Номер телефона и поиск по @ID",
                ShieldCheck,
                "grey",
              )}
              {navRow(
                "data",
                "Данные и память",
                "Кеш, черновики и хранилище",
                Database,
                "green",
              )}
              {navRow(
                "appearance",
                "Оформление",
                "Тема и анимации",
                Palette,
                "blue",
              )}
            </div>

            <div className="tg-card">
              <button
                className="tg-row"
                onClick={async () => {
                  if (install) {
                    await install.prompt();
                    const result = await install.userChoice;
                    if (result.outcome === "accepted") setInstalled(true);
                  } else setInstallHelp(!installHelp);
                }}
                disabled={installed}
              >
                <span className="tg-icon blue">
                  <Download size={17} />
                </span>
                <span className="tg-row-copy">
                  {installed
                    ? "Приложение установлено"
                    : "Установить приложение"}
                  <small>Отдельное окно и быстрый запуск</small>
                </span>
                {installed ? (
                  <Check size={17} className="tg-chevron" />
                ) : (
                  <ChevronRight size={17} className="tg-chevron" />
                )}
              </button>
              {installHelp && (
                <p className="tg-help">
                  В Chrome откройте меню → «Установить приложение». На iPhone:
                  Safari → «Поделиться» → «На экран Домой».
                </p>
              )}
            </div>

            <div className="tg-card">
              <button
                className="tg-row"
                onClick={() => void runUpdate()}
                disabled={
                  updateState === "checking" || updateState === "reloading"
                }
              >
                <span
                  className={
                    "tg-icon " +
                    (updateState === "offline" ||
                    updateState === "unsupported"
                      ? "red"
                      : "green")
                  }
                >
                  {updateState === "checking" ||
                  updateState === "reloading" ? (
                    <LoaderCircle size={17} className="spin" />
                  ) : (
                    <RefreshCw size={17} />
                  )}
                </span>
                <span className="tg-row-copy">
                  {updateState === "checking"
                    ? "Проверяем обновления…"
                    : updateState === "reloading"
                      ? "Перезапуск…"
                      : updateState === "offline"
                        ? "Нет сети"
                        : updateState === "unsupported"
                          ? "Обновление недоступно"
                          : "Обновить приложение"}
                  <small>
                    {updateState === "offline"
                      ? "Подключитесь к интернету и повторите"
                      : updateState === "unsupported"
                        ? "Откройте Tract в браузере с поддержкой PWA"
                        : "Сбросить кеш и загрузить свежую версию"}
                  </small>
                </span>
                {updateState === "idle" && (
                  <ChevronRight size={17} className="tg-chevron" />
                )}
              </button>
            </div>

            {data.me.role === "admin" && (
              <div className="tg-card">
                {navRow(
                  "admin",
                  "Администрирование",
                  "Приглашения и регистрация пользователей",
                  ShieldCheck,
                  "blue",
                )}
              </div>
            )}

            <div className="tg-card">
              <button
                className="tg-row danger"
                onClick={() =>
                  confirmLogout ? onLogout() : setConfirmLogout(true)
                }
              >
                <span className="tg-icon red">
                  <LogOut size={17} />
                </span>
                <span className="tg-row-copy">
                  {confirmLogout
                    ? "Нажмите ещё раз, чтобы выйти"
                    : "Выйти из аккаунта"}
                </span>
                <ChevronRight size={17} className="tg-chevron" />
              </button>
            </div>
            <div className="tg-note">
              <Smartphone size={15} />
              Tract Web {version || "1.0.0"}
              {build ? ` · сборка ${build.slice(0, 7)}` : ""}
            </div>
            <FormError error={error} />
          </>
        ) : screen === "edit" ? (
          <form className="tg-card tg-form tg-sub" onSubmit={saveProfile}>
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
            <label className="field">
              ID для поиска
              <span className="handle-input">
                <span>@</span>
                <input
                  value={handle}
                  onChange={(e) =>
                    setHandle(
                      e.target.value
                        .replace(/^@+/, "")
                        .toLowerCase()
                        .replace(/[^a-z0-9_]/g, ""),
                    )
                  }
                  placeholder="username"
                  maxLength={32}
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                />
              </span>
            </label>
            <div className="tg-row static">
              <AtSign size={19} />
              <span className="tg-row-copy">
                Можно найти по @ID
                <small>Если выключить, поиск по ID вас не найдёт</small>
              </span>
              <Toggle
                on={discoverable}
                label="Можно найти по ID"
                onClick={() => void toggleDiscoverable(!discoverable)}
              />
            </div>
            <div className="tg-form-actions">
              <button
                type="button"
                className="secondary-btn"
                onClick={() => setScreen(null)}
              >
                Отмена
              </button>
              <button className="primary-btn" disabled={busy}>
                {busy ? (
                  <LoaderCircle size={16} className="spin" />
                ) : (
                  <Check size={16} />
                )}
                Сохранить
              </button>
            </div>
            <FormError error={error} />
          </form>
        ) : screen === "devices" ? (
          <div className="tg-sub">
            <div className="tg-card">
              {sessions === null ? (
                <div className="tg-row static">
                  <LoaderCircle size={17} className="spin" />
                  <span className="tg-row-copy">Загружаем устройства…</span>
                </div>
              ) : (
                sessions.map((session, index) => (
                  <div className="tg-row static" key={index}>
                    <span className="tg-icon orange">
                      <MonitorSmartphone size={17} />
                    </span>
                    <span className="tg-row-copy">
                      {deviceName(session.agent)}
                      <small>
                        {session.current
                          ? "Это устройство"
                          : new Date(session.createdAt).toLocaleDateString(
                              "ru-RU",
                              { day: "numeric", month: "long" },
                            )}
                      </small>
                    </span>
                    {session.current && (
                      <Check size={17} className="tg-chevron" />
                    )}
                  </div>
                ))
              )}
            </div>
            {others > 0 && (
              <div className="tg-card">
                <button
                  className="tg-row danger"
                  disabled={busy}
                  onClick={() =>
                    confirmEnd ? void endOthers() : setConfirmEnd(true)
                  }
                >
                  <span className="tg-icon red">
                    <LogOut size={17} />
                  </span>
                  <span className="tg-row-copy">
                    {confirmEnd
                      ? "Нажмите ещё раз, чтобы завершить"
                      : "Завершить другие сеансы"}
                    <small>
                      {confirmEnd
                        ? `${others} устройств(а) выйдут из аккаунта`
                        : "Останутся только вы"}
                    </small>
                  </span>
                  {busy && <LoaderCircle size={17} className="spin" />}
                </button>
              </div>
            )}
            <FormError error={error} />
          </div>
        ) : screen === "notifications" ? (
          <div className="tg-sub">
            <div className="tg-card">
              <div className="tg-row static">
                <span className="tg-icon red">
                  <Bell size={17} />
                </span>
                <span className="tg-row-copy">
                  Уведомления
                  <small>
                    {pushState === "checking"
                      ? "Проверяем разрешение…"
                      : pushState === "unsupported"
                        ? "Не поддерживаются на этом устройстве"
                        : pushState === "blocked"
                          ? "Запрещены в настройках браузера"
                          : pushOn
                            ? "Push включён на этом устройстве"
                            : "Нажмите, чтобы разрешить уведомления"}
                  </small>
                </span>
                <Toggle
                  on={pushOn}
                  label="Уведомления"
                  onClick={() => void togglePush()}
                />
              </div>
              {toggleRow(
                "sounds",
                "Звуки",
                "Сигнал входящего сообщения",
                Volume2,
                "orange",
                false,
              )}
            </div>
            <FormError error={error} />
          </div>
        ) : screen === "privacy" ? (
          <div className="tg-sub">
            <div className="tg-card">
              {toggleRow(
                "hidePhone",
                "Скрыть номер телефона",
                "Другие увидят только ваш @ID",
                EyeOff,
                "grey",
                false,
              )}
              <div className="tg-row static">
                <span className="tg-icon blue">
                  <AtSign size={17} />
                </span>
                <span className="tg-row-copy">
                  Поиск по @ID
                  <small>{handle ? "@" + handle : "ID не задан"}</small>
                </span>
                <Toggle
                  on={discoverable}
                  label="Можно найти по ID"
                  onClick={() => void toggleDiscoverable(!discoverable)}
                />
              </div>
            </div>
            <div className="tg-card">
              {navRow(
                "edit",
                "Изменить имя и @ID",
                "Профиль видят собеседники",
                UserRound,
                "red",
              )}
            </div>
            <FormError error={error} />
          </div>
        ) : screen === "data" ? (
          <div className="tg-sub">
            <div className="tg-card">
              <div className="tg-row static">
                <span className="tg-icon green">
                  <Database size={17} />
                </span>
                <span className="tg-row-copy">
                  Занято на устройстве
                  <small>{formatBytes(usage)}</small>
                </span>
              </div>
              <button
                className="tg-row danger"
                disabled={busy}
                onClick={() =>
                  confirmClear ? void clearData() : setConfirmClear(true)
                }
              >
                <span className="tg-icon red">
                  <Trash2 size={17} />
                </span>
                <span className="tg-row-copy">
                  {confirmClear
                    ? "Нажмите ещё раз, чтобы очистить"
                    : "Очистить кеш и черновики"}
                  <small>
                    Сообщения и аккаунт останутся, неотправленные не пропадут
                  </small>
                </span>
                {busy && <LoaderCircle size={17} className="spin" />}
              </button>
            </div>
            <p className="tg-help">
              Кеш ускоряет запуск и работу без сети. Черновики хранятся только
              на этом устройстве.
            </p>
            <FormError error={error} />
          </div>
        ) : screen === "password" ? (
          <form className="tg-card tg-form tg-sub" onSubmit={changePassword}>
            <div className="form-section-heading">Смена пароля</div>
            <label className="field">
              Текущий пароль
              <input
                type="password"
                autoComplete="current-password"
                required
                value={currentPassword}
                onChange={(e) => setCurrentPassword(e.target.value)}
              />
            </label>
            <label className="field">
              Новый пароль
              <input
                type="password"
                autoComplete="new-password"
                minLength={8}
                maxLength={128}
                required
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
              />
            </label>
            <label className="field">
              Повторите новый пароль
              <input
                type="password"
                autoComplete="new-password"
                minLength={8}
                maxLength={128}
                required
                value={repeatPassword}
                onChange={(e) => setRepeatPassword(e.target.value)}
              />
            </label>
            <button className="primary-btn" disabled={passwordBusy}>
              {passwordBusy ? (
                <LoaderCircle size={16} className="spin" />
              ) : (
                <Check size={16} />
              )}
              Сохранить пароль
            </button>
            <FormError error={adminError} />
          </form>
        ) : screen === "admin" ? (
          <div className="tg-sub">
            <div className="tg-card">
              <div className="tg-row static">
                <span className="tg-icon blue">
                  <Link2 size={17} />
                </span>
                <span className="tg-row-copy">
                  Ссылка-приглашение
                  <small>Одноразовая, действует 7 дней</small>
                </span>
                <button
                  type="button"
                  className="secondary-btn"
                  disabled={inviteBusy}
                  onClick={() => void createInvite()}
                >
                  {inviteBusy ? (
                    <LoaderCircle size={15} className="spin" />
                  ) : (
                    "Создать"
                  )}
                </button>
              </div>
              {inviteUrl && (
                <div className="tg-invite">
                  <input
                    readOnly
                    value={inviteUrl}
                    onFocus={(e) => e.currentTarget.select()}
                  />
                  <button
                    type="button"
                    className="secondary-btn"
                    onClick={async () => {
                      try {
                        await navigator.clipboard.writeText(inviteUrl);
                        notify("Ссылка скопирована");
                      } catch {
                        notify("Скопируйте ссылку вручную");
                      }
                    }}
                  >
                    Копировать
                  </button>
                </div>
              )}
            </div>
            <form className="tg-card tg-form" onSubmit={createUser}>
              <div className="form-section-heading">
                Зарегистрировать пользователя
              </div>
              <label className="field">
                Имя
                <input
                  value={adminName}
                  onChange={(e) => setAdminName(e.target.value)}
                  minLength={2}
                  maxLength={60}
                  placeholder="Имя и фамилия"
                  required
                />
              </label>
              <label className="field">
                Телефон
                <PhoneInput
                  value={adminPhone}
                  onChange={setAdminPhone}
                  required
                />
              </label>
              <label className="field">
                Пароль
                <input
                  type="password"
                  value={adminPassword}
                  onChange={(e) => setAdminPassword(e.target.value)}
                  minLength={8}
                  maxLength={128}
                  autoComplete="new-password"
                  placeholder="Не менее 8 символов"
                  required
                />
              </label>
              <div className="segmented-tabs">
                <button
                  type="button"
                  className={adminRole === "user" ? "selected" : ""}
                  onClick={() => setAdminRole("user")}
                >
                  Пользователь
                </button>
                <button
                  type="button"
                  className={adminRole === "admin" ? "selected" : ""}
                  onClick={() => setAdminRole("admin")}
                >
                  Администратор
                </button>
              </div>
              <button className="primary-btn" disabled={adminBusy}>
                {adminBusy ? (
                  <LoaderCircle size={16} className="spin" />
                ) : (
                  <Check size={16} />
                )}
                Создать аккаунт
              </button>
              <FormError error={adminError} />
            </form>
            <div className="tg-card">
              <button className="tg-row" onClick={onAdmin}>
                <span className="tg-icon grey">
                  <UsersRound size={17} />
                </span>
                <span className="tg-row-copy">
                  Все пользователи
                  <small>Редактирование и удаление</small>
                </span>
                <ChevronRight size={17} className="tg-chevron" />
              </button>
            </div>
          </div>
        ) : (
          <div className="tg-sub">
            <div className="tg-card">
              <div className="tg-row static">
                <span className="tg-icon blue">
                  <Palette size={17} />
                </span>
                <span className="tg-row-copy">
                  Тема
                  <small>Tract Classic</small>
                </span>
                <Check size={17} className="tg-chevron" />
              </div>
              {toggleRow(
                "animations",
                "Плавные анимации",
                "Переходы между экранами",
                Smartphone,
                "teal",
                true,
              )}
            </div>
            <FormError error={error} />
          </div>
        )}
      </div>

      {full && (
        <div className="tg-avatar-view" onClick={() => setFull(false)}>
          <button
            className="tg-avatar-close"
            onClick={() => setFull(false)}
            aria-label="Закрыть"
          >
            <X size={22} />
          </button>
          <Avatar src={data.me.avatar} name={data.me.name} size={96} />
        </div>
      )}
    </section>
  );
}
