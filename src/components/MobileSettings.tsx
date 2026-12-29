"use client";
import { withBase } from "@/lib/base";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import {
  TGExpandableProfileHeader,
  TGHeader,
  TGNavigationStack,
  TGPhotoViewer,
  TGSectionGroup,
} from "./tg-ios-kit";
import {
  AtSign,
  Bell,
  Camera,
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  Database,
  Download,
  KeyRound,
  Link2,
  UsersRound,
  LoaderCircle,
  LogOut,
  LockKeyhole,
  MonitorSmartphone,
  Palette,
  Pencil,
  RefreshCw,
  ShieldCheck,
  Smartphone,
  Sparkles,
  Trash2,
  UserRound,
  Volume2,
  Wifi,
} from "lucide-react";
import { Avatar, FormError, Toggle } from "./ui";
import { api, type Action, type Snapshot } from "@/lib/types";
import { disablePush, enablePush, pushAvailable } from "@/lib/push-client";
import { forcePwaUpdate } from "@/lib/pwa";
import { hasPasscode } from "@/lib/passcode";
import { AvatarCropper } from "./AvatarCropper";
import { PasscodeSetup } from "./PasscodeSetup";
import { currentDeviceId } from "@/lib/secret";
import { useScreenHistory } from "@/lib/nav";
import { tapHaptic } from "@/lib/haptics";
type AvatarVisibility = "none" | "contacts" | "everyone";
const AVATAR_VISIBILITY_VALUES: AvatarVisibility[] = ["none", "contacts", "everyone"];
function readAvatarVisibility(
  preferences: Record<string, string | boolean> | undefined,
): AvatarVisibility {
  const value = preferences?.avatarVisibility;
  return AVATAR_VISIBILITY_VALUES.includes(value as AvatarVisibility)
    ? (value as AvatarVisibility)
    : "everyone";
}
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
  | "access-keys"
  | "recovery"
  | "data"
  | "appearance"
  | "admin"
  | "password"
  | "passcode-lock";
type DeviceSession = { current: boolean; agent: string; createdAt: string };
const TITLES: Record<Exclude<Screen, null>, string> = {
  edit: "Мой профиль",
  devices: "Устройства",
  notifications: "Уведомления и звуки",
  privacy: "Конфиденциальность",
  "access-keys": "Ключи доступа",
  recovery: "Восстановление аккаунта",
  data: "Данные и память",
  appearance: "Оформление",
  admin: "Администрирование",
  password: "Сменить пароль",
  "passcode-lock": "Код-пароль",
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
  active,
  mobile,
  gestures,
  onClose,
  onLogout,
  onAdmin,
  notify,
  install,
  build = "",
  version = "",
}: {
  data: Snapshot;
  action: Action;
  active: boolean;
  mobile: boolean;
  gestures: boolean;
  onClose: () => void;
  onLogout: () => void;
  onAdmin: (tab?: "users" | "security") => void;
  notify: (s: string) => void;
  install: InstallPrompt | null;
  build?: string;
  version?: string;
}) {
  const [screen, setScreen] = useState<Screen>(null),
    [name, setName] = useState(data.me.name),
    [bio, setBio] = useState(data.me.bio),
    [email, setEmail] = useState(data.me.email || ""),
    [handle, setHandle] = useState(data.me.handle || ""),
    [discoverable, setDiscoverable] = useState(data.me.discoverable !== false),
    [showOnlineStatus, setShowOnlineStatus] = useState(
      data.me.preferences?.onlineStatus !== false,
    ),
    [avatarVisibility, setAvatarVisibility] = useState(readAvatarVisibility(data.me.preferences)),
    [busy, setBusy] = useState(false),
    [photoBusy, setPhotoBusy] = useState(false),
    [cropFile, setCropFile] = useState<File | null>(null),
    [confirmRemove, setConfirmRemove] = useState(false),
    [error, setError] = useState(""),
    [installHelp, setInstallHelp] = useState(false),
    [installed, setInstalled] = useState(false),
    [expanded, setExpanded] = useState(false),
    [full, setFull] = useState(false),
    [sessions, setSessions] = useState<DeviceSession[] | null>(null),
    [revokedDevices, setRevokedDevices] = useState<string[]>([]),
    [myDeviceId, setMyDeviceId] = useState<string | null>(null),
    [recoveryTotal, setRecoveryTotal] = useState(0),
    [recoveryUnused, setRecoveryUnused] = useState<number | null>(null),
    [recoveryCodes, setRecoveryCodes] = useState<string[]>([]),
    [recoveryBusy, setRecoveryBusy] = useState(false),
         [confirmRevokeRecovery, setConfirmRevokeRecovery] = useState(false),
     [confirmGenerateRecovery, setConfirmGenerateRecovery] = useState(false),
    // Which key (or "all") was just copied, to flash a check mark.
    [copiedKey, setCopiedKey] = useState<string | null>(null),
    [confirmEnd, setConfirmEnd] = useState(false),
    [usage, setUsage] = useState(0),
    [confirmClear, setConfirmClear] = useState(false),
    [confirmLogout, setConfirmLogout] = useState(false),
    [inviteUrl, setInviteUrl] = useState(""),
    [inviteBusy, setInviteBusy] = useState(false),
    [adminError, setAdminError] = useState(""),
    // @611 is the superuser: account creation/management belongs to it
    // alone. Delegated administrators keep invites and the read-only list.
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

  const superuser = data.me.handle === "611" && data.me.role === "admin";
  const closeSubpage = useCallback(() => setScreen(null), []);
  const expandProfile = useCallback(() => {
    if (expanded) setFull(true);
    else setExpanded(true);
  }, [expanded]);
  useScreenHistory(active && screen !== null, closeSubpage);
  // Pushed settings screens cover the tab bar, like a native navigation stack.
  useEffect(() => {
    const root = document.documentElement;
    if (active && (screen !== null || full)) root.dataset.tgSubpage = "1";
    else delete root.dataset.tgSubpage;
    return () => {
      delete root.dataset.tgSubpage;
    };
  }, [active, screen, full]);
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
  const subpageRef = useRef<HTMLDivElement>(null),
    photoInput = useRef<HTMLInputElement>(null),
    scroll = useRef<HTMLDivElement>(null),
    bar = useRef<HTMLDivElement>(null);
  const pickPhoto = useCallback(() => photoInput.current?.click(), []);
  // Root top bar stays pinned like the other tab roots; scrolling only
  // strengthens its glass background (the large title is the hero name).
  useEffect(() => {
    const scroller = scroll.current;
    const topbar = bar.current;
    if (!scroller || !topbar) return;
    let frame = 0;
    const update = () => {
      frame = 0;
      const heroInfo = scroller.querySelector<HTMLElement>(".tg-hero-info");
      const title = topbar.querySelector<HTMLElement>(".tg-topbar-title");
      if (!heroInfo || !title) return;
      const gap =
        heroInfo.getBoundingClientRect().top -
        title.getBoundingClientRect().top;
      const progress = Math.min(1, Math.max(0, 1 - gap / 18));
      topbar.classList.toggle("pinned", progress > 0);
    };
    const schedule = () => {
      if (!frame) frame = window.requestAnimationFrame(update);
    };
    update();
    scroller.addEventListener("scroll", schedule, { passive: true });
    window.addEventListener("resize", schedule);
    window.addEventListener("orientationchange", schedule);
    return () => {
      if (frame) window.cancelAnimationFrame(frame);
      scroller.removeEventListener("scroll", schedule);
      window.removeEventListener("resize", schedule);
      window.removeEventListener("orientationchange", schedule);
    };
  }, [active, expanded]);
  async function saveAvatar(avatar: string) {
    setPhotoBusy(true);
    setError("");
    try {
      await action("profile", { avatar });
      notify("Фото профиля обновлено");
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setPhotoBusy(false);
    }
  }
  async function removeAvatar() {
    setPhotoBusy(true);
    setError("");
    try {
      await action("profile", { avatar: "" });
      notify("Фото профиля удалено");
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setPhotoBusy(false);
    }
  }
  useEffect(() => {
    const timer = window.setTimeout(
      () =>
        setInstalled(window.matchMedia("(display-mode: standalone)").matches),
      0,
    );
    return () => window.clearTimeout(timer);
  }, []);
  // Mirrors the account into the edit fields. Skipped while the edit screen is
  // open: the snapshot refresh replaces `preferences` with a new object, and
  // that used to overwrite what the user was typing.
  useEffect(() => {
    if (screen === "edit") return;
    const timer = window.setTimeout(() => {
      setName(data.me.name);
      setBio(data.me.bio);
      setEmail(data.me.email || "");
      setHandle(data.me.handle || "");
      setDiscoverable(data.me.discoverable !== false);
      setShowOnlineStatus(data.me.preferences?.onlineStatus !== false);
      setAvatarVisibility(readAvatarVisibility(data.me.preferences));
    }, 0);
    return () => window.clearTimeout(timer);
  }, [screen, data.me.name, data.me.bio, data.me.email, data.me.handle, data.me.discoverable, data.me.preferences]);
  // Opens the form with a fresh copy of the account, so a cancelled edit does
  // not leave old text behind.
  const openEdit = useCallback(() => {
    setName(data.me.name);
    setBio(data.me.bio);
    setEmail(data.me.email || "");
    setHandle(data.me.handle || "");
    setDiscoverable(data.me.discoverable !== false);
    setShowOnlineStatus(data.me.preferences?.onlineStatus !== false);
    setAvatarVisibility(readAvatarVisibility(data.me.preferences));
    setError("");
    setScreen("edit");
  }, [data.me]);
  useEffect(() => {
    if (!active || !full) return;
    document.documentElement.classList.add("tg-viewing-avatar");
    return () => document.documentElement.classList.remove("tg-viewing-avatar");
  }, [active, full]);
  useEffect(() => {
    const timer = window.setTimeout(() => {
      setConfirmEnd(false);
      setConfirmClear(false);
      setConfirmLogout(false);
      setConfirmRemove(false);
    }, 0);
    return () => window.clearTimeout(timer);
  }, [screen]);
  useEffect(() => {
    if (screen !== "devices") return;
    void currentDeviceId(data.me.id).then(setMyDeviceId).catch(() => {});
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
  }, [screen, data.me.id]);
  useEffect(() => {
    if (screen !== "privacy" && screen !== "access-keys" && screen !== "recovery")
      return;
    let alive = true;
    void api("recovery-codes-status")
      .then((result) => {
        if (alive) {
          setRecoveryTotal(Number(result.total || 0));
          setRecoveryUnused(Number(result.unused || 0));
        }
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
  const pref = data.me.preferences;
  const [theme, setTheme] = useState<"dark" | "light">(() =>
    typeof window === "undefined"
      ? "dark"
      : localStorage.getItem("tract-theme") === "light"
        ? "light"
        : "dark",
  );
  useEffect(() => {
    document.documentElement.dataset.tractTheme = theme;
    localStorage.setItem("tract-theme", theme);
    window.dispatchEvent(new Event("tract:theme-change"));
  }, [theme]);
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
  async function toggleOnlineStatus(next: boolean) {
    setShowOnlineStatus(next);
    setError("");
    try {
      await action("preferences", { key: "onlineStatus", enabled: next });
      notify(
        next
          ? "Статус «в сети» включён"
          : "Статус «в сети» скрыт",
      );
    } catch (e) {
      setShowOnlineStatus(!next);
      setError((e as Error).message);
    }
  }
  async function setAvatarVisibilityMode(next: "none" | "contacts" | "everyone") {
    setAvatarVisibility(next);
    setError("");
    try {
      await action("preferences", { key: "avatarVisibility", enabled: next });
      notify(
        next === "everyone"
          ? "Мои фото видны тем, кому видны профиль"
          : next === "contacts"
            ? "Мои фото видны только контактам"
            : "Мои фото больше никому не видно",
      );
    } catch (e) {
      setAvatarVisibility(readAvatarVisibility(data.me.preferences));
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
  // Access keys live on their own screen, so the copy button can flash a
  // check mark and generated keys never block scrolling elsewhere.
  async function copyText(value: string, marker: string) {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedKey(marker);
      window.setTimeout(
        () => setCopiedKey((current) => (current === marker ? null : current)),
        1600,
      );
      notify(marker === "all" ? "Ключи скопированы" : "Ключ скопирован");
    } catch {
      notify("Скопируйте ключ вручную");
    }
  }
  async function refreshRecovery() {
    try {
      const status = await api("recovery-codes-status");
      setRecoveryTotal(Number(status.total || 0));
      setRecoveryUnused(Number(status.unused || 0));
    } catch {
      /* keep the counters we already have */
    }
  }
  async function generateKeys() {
    setConfirmGenerateRecovery(false);
    if (recoveryBusy) return;
    setRecoveryBusy(true);
    setError("");
    try {
      const result = await api("recovery-codes-generate");
      setRecoveryCodes((result as { codes?: string[] }).codes || []);
      await refreshRecovery();
      notify("Созданы новые ключи доступа");
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setRecoveryBusy(false);
    }
  }
  async function revokeKeys() {
    setRecoveryBusy(true);
    setError("");
    try {
      await api("recovery-codes-revoke");
      setRecoveryCodes([]);
      await refreshRecovery();
      setConfirmRevokeRecovery(false);
      notify("Ключи доступа отозваны");
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setRecoveryBusy(false);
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
  async function revokeSecretDevice(deviceId: string) {
    setBusy(true);
    setError("");
    try {
      await api("device-revoke", { deviceId });
      setRevokedDevices((list) => [...list, deviceId]);
      notify("Устройство исключено из секретных чатов");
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
  const topbar = (title: string, back: () => void, right?: ReactNode) => (
    <TGHeader className="tg-topbar">
      <button className="tg-circle" onClick={back} aria-label="Назад">
        <ChevronLeft size={22} />
      </button>
      <span className="tg-topbar-title">{title}</span>
      {right ?? <span className="tg-circle ghost" aria-hidden="true" />}
    </TGHeader>
  );
  const navRow = (
    id: Exclude<Screen, null>,
    title: string,
    description: string,
    Icon: typeof Bell,
    color: string,
    extra?: string,
  ) => (
    <button
      className="tg-row"
      onClick={() => (id === "edit" ? openEdit() : setScreen(id))}
    >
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
  const secretDevices = (data.me.devices || []).filter(
    (d) => !revokedDevices.includes(d.id),
  );
  return (
    <section
      className="tg-settings"
      data-tab-panel="settings"
      data-tab-inactive={!active || undefined}
      data-tab-swipe-disabled={Boolean(screen || full) || undefined}
      inert={!active}
    >
      <div
        className={`tg-settings-page tg-settings-root${expanded ? " expanded" : ""}`}
        inert={screen !== null || full}
      >
        <div className="tg-topbar tg-settings-root-bar" ref={bar}>
          <button type="button" className="tg-circle" aria-label="Назад" onClick={onClose}>
            <ChevronLeft size={22} />
          </button>
          <span className="tg-topbar-title">Настройки</span>
          <button
            type="button"
            className="tg-circle"
            onClick={openEdit}
            aria-label="Редактировать профиль"
          >
            <Pencil size={18} />
          </button>

        </div>
        <div className="tg-settings-scroll" ref={scroll}>
          <TGExpandableProfileHeader
            name={name}
            subtitle={handle ? "@" + handle : "ID не задан"}
            avatar={<Avatar src={data.me.avatar} name={data.me.name} size={104} />}
            expanded={expanded}
            onExpand={expandProfile}
            onCollapse={() => setExpanded(false)}
            onPhoto={() => (data.me.avatar ? setFull(true) : openEdit())}
            onEdit={openEdit}
            scrollRef={scroll}
            gestures={active && gestures && screen === null && !full}
          />

          <TGSectionGroup>
            {navRow(
              "edit",
              "Мой профиль",
              "Фото, имя, @ID и описание",
              UserRound,
              "red",
            )}
          </TGSectionGroup>
          <TGSectionGroup>
            {navRow(
              "notifications",
              "Уведомления и звуки",
              "Push и сигналы сообщений",
              Bell,
              "red",
            )}
            {navRow(
              "privacy",
              "Конфиденциальность и безопасность",
              "Поиск по @ID и сеансы",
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
            {navRow(
              "devices",
              "Устройства",
              "Активные сеансы",
              MonitorSmartphone,
              "orange",
            )}
          </TGSectionGroup>

          <TGSectionGroup>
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
          </TGSectionGroup>

          <TGSectionGroup>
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
          </TGSectionGroup>

          {(data.me.role === "admin" || data.me.role === "moderator") && (
            <TGSectionGroup>
              {navRow(
                "admin",
                data.me.role === "moderator"
                  ? "Мониторинг безопасности"
                  : "Администрирование",
                data.me.role === "moderator"
                  ? "Тревоги и события входа"
                  : "Приглашения и регистрация пользователей",
                ShieldCheck,
                "blue",
              )}
            </TGSectionGroup>
          )}

          <TGSectionGroup>
            <button
              className="tg-row danger"
              onClick={() => {
                tapHaptic();
                if (confirmLogout) onLogout();
                else setConfirmLogout(true);
              }}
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
          </TGSectionGroup>
          <div className="tg-note">
            <Smartphone size={15} />
            Tract Web {version || "1.0.0"}
            {build ? ` · сборка ${build.slice(0, 7)}` : ""}
          </div>
          <FormError error={error} />
        </div>
      </div>
      {screen && (
        <TGNavigationStack
          key={screen}
          surfaceRef={subpageRef}
          open={active}
          mobile={mobile}
          allowSwipe={gestures}
          onClose={closeSubpage}
        >
        <div key={screen} ref={subpageRef} className="tg-settings-page">
          {topbar(
            TITLES[screen],
            closeSubpage,
            screen === "edit" ? (
              <button
                type="submit"
                form="tg-profile-form"
                className="tg-topbar-save"
                disabled={busy || photoBusy}
              >
                {busy ? <LoaderCircle size={18} className="spin" /> : "Сохранить"}
              </button>
            ) : undefined,
          )}
          <div className="tg-settings-scroll">
            {screen === "edit" ? (
              <form
                id="tg-profile-form"
                className="tg-sub tg-profile-form"
                onSubmit={saveProfile}
              >
                <div className="tg-avatar-edit">
                  <button
                    type="button"
                    className="tg-avatar-edit-media"
                    onClick={() =>
                      data.me.avatar ? setFull(true) : pickPhoto()
                    }
                    aria-label={
                      data.me.avatar
                        ? "Посмотреть фото профиля"
                        : "Задать фото профиля"
                    }
                  >
                    <Avatar
                      src={data.me.avatar}
                      name={data.me.name}
                      size={112}
                    />
                    <span className="tg-avatar-camera">
                      {photoBusy ? (
                        <LoaderCircle size={16} className="spin" />
                      ) : (
                        <Camera size={16} />
                      )}
                    </span>
                  </button>
                  <span className="tg-avatar-hint">
                    {data.me.avatar
                      ? "Нажмите на фото, чтобы изменить"
                      : "Добавьте фото профиля"}
                  </span>
                  <input
                    ref={photoInput}
                    className="tg-avatar-input"
                    type="file"
                    accept="image/*"
                    onChange={(event) => {
                      const file = event.target.files?.[0];
                      event.currentTarget.value = "";
                      if (file) setCropFile(file);
                    }}
                  />
                </div>
                <TGSectionGroup>
                  <button
                    type="button"
                    className="tg-row"
                    disabled={photoBusy}
                    onClick={pickPhoto}
                  >
                    <span className="tg-icon blue">
                      <Camera size={17} />
                    </span>
                    <span className="tg-row-copy">
                      {data.me.avatar
                        ? "Сменить фотографию"
                        : "Задать фотографию"}
                      <small>Любой размер — кадр выберете сами</small>
                    </span>
                    {photoBusy ? (
                      <LoaderCircle size={17} className="spin" />
                    ) : (
                      <ChevronRight size={17} className="tg-chevron" />
                    )}
                  </button>
                  {Boolean(data.me.avatar) && (
                    <button
                      type="button"
                      className="tg-row danger"
                      disabled={photoBusy}
                      onClick={() => void removeAvatar()}
                    >
                      <span className="tg-icon red">
                        <Trash2 size={17} />
                      </span>
                      <span className="tg-row-copy">Удалить фотографию</span>
                    </button>
                  )}
                </TGSectionGroup>
                <TGSectionGroup>
                  <label className="tg-edit-row">
                    <span>Имя</span>
                    <input
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      required
                      minLength={2}
                      maxLength={60}
                    />
                  </label>
                  <label className="tg-edit-row">
                    <span>О себе</span>
                    <input
                      value={bio}
                      onChange={(e) => setBio(e.target.value)}
                      maxLength={180}
                      placeholder="Необязательно"
                    />
                  </label>
                  <label className="tg-edit-row">
                    <span>Имя пользователя</span>
                    <input
                      value={handle ? "@" + handle : ""}
                      onChange={(e) =>
                        setHandle(
                          e.target.value
                            .replace(/^@+/, "")
                            .toLowerCase()
                            .replace(/[^a-z0-9_]/g, ""),
                        )
                      }
                      placeholder="@username"
                      maxLength={33}
                      autoCapitalize="none"
                      autoCorrect="off"
                      spellCheck={false}
                    />
                  </label>
                </TGSectionGroup>
                <TGSectionGroup>
                  <div className="tg-row static">
                    <span className="tg-icon grey">
                      <AtSign size={17} />
                    </span>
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
                </TGSectionGroup>
                <p className="tg-help">
                  Имя и фото видят собеседники и участники групп. @ID нужен,
                  чтобы вас могли найти по поиску.
                </p>
                <FormError error={error} />
              </form>
            ) : screen === "devices" ? (
              <div className="tg-sub">
                <TGSectionGroup>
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
                </TGSectionGroup>
                {secretDevices.length > 0 && (
                  <>
                    <div className="tg-row static">
                      <span className="tg-row-copy">
                        Секретные чаты на устройствах
                        <small>
                          Каждому устройству — свой ключ; сообщения доставят на все
                        </small>
                      </span>
                    </div>
                    <TGSectionGroup>
                      {secretDevices.map((d, i) => (
                        <div className="tg-row static" key={d.id}>
                          <span className="tg-icon orange">
                            <KeyRound size={17} />
                          </span>
                          <span className="tg-row-copy">
                            {d.name || `Устройство ${i + 1}`}
                            <small>
                              {d.id === myDeviceId
                                ? "Это устройство"
                                : "Ключ зарегистрирован"}
                            </small>
                          </span>
                          {d.id !== myDeviceId && (
                            <button
                              type="button"
                              className="text-button"
                              style={{ color: "var(--red, #e5484d)" }}
                              disabled={busy}
                              onClick={() => void revokeSecretDevice(d.id)}
                            >
                              Отозвать
                            </button>
                          )}
                          {d.id === myDeviceId && (
                            <Check size={17} className="tg-chevron" />
                          )}
                        </div>
                      ))}
                    </TGSectionGroup>
                  </>
                )}
                {others > 0 && (
                  <TGSectionGroup>
                    <button
                      className="tg-row danger"
                      disabled={busy}
                      onClick={() => {
                        tapHaptic();
                        if (confirmEnd) void endOthers();
                        else setConfirmEnd(true);
                      }}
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
                  </TGSectionGroup>
                )}
                <FormError error={error} />
              </div>
            ) : screen === "notifications" ? (
              <div className="tg-sub">
                <TGSectionGroup>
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
                </TGSectionGroup>
                <FormError error={error} />
              </div>
            ) : screen === "privacy" ? (
              <div className="tg-sub">
                <TGSectionGroup>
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
                  <div className="tg-row static">
                    <span className="tg-icon blue">
                      <Wifi size={17} />
                    </span>
                    <span className="tg-row-copy">
                      Статус «в сети»
                      <small>Если выключить, собеседники не узнают, что вы «онлайн»</small>
                    </span>
                    <Toggle
                      on={showOnlineStatus}
                      label="Показывать статус «в сети»"
                      onClick={() => void toggleOnlineStatus(!showOnlineStatus)}
                    />
                  </div>
                </TGSectionGroup>
                <TGSectionGroup>
                  <div className="tg-row static">
                    <span className="tg-icon blue">
                      <Camera size={17} />
                    </span>
                    <span className="tg-row-copy">
                      Кто может видеть мои фото?
                      <small>Никто, только контакты, или все, как раньше</small>
                    </span>
                  </div>
                  <div className="segmented-tabs">
                    <button
                      type="button"
                      className={avatarVisibility === "none" ? "selected" : ""}
                      onClick={() => void setAvatarVisibilityMode("none")}
                    >
                      Никто
                    </button>
                    <button
                      type="button"
                      className={avatarVisibility === "contacts" ? "selected" : ""}
                      onClick={() => void setAvatarVisibilityMode("contacts")}
                    >
                      Контакты
                    </button>
                    <button
                      type="button"
                      className={avatarVisibility === "everyone" ? "selected" : ""}
                      onClick={() => void setAvatarVisibilityMode("everyone")}
                    >
                      Все
                    </button>
                  </div>
                </TGSectionGroup>
                <TGSectionGroup>
                  {navRow(
                    "passcode-lock",
                    "Код-пароль",
                    hasPasscode(data.me.id) ? "Вкл" : "Нет",
                    LockKeyhole,
                    "green",
                  )}
                  {navRow(
                    "password",
                    "Сменить пароль",
                    "Безопасность аккаунта",
                    KeyRound,
                    "grey",
                  )}
                  {navRow(
                    "edit",
                    "Изменить имя и @ID",
                    "Профиль видят собеседники",
                    UserRound,
                    "red",
                  )}
                </TGSectionGroup>
                                <TGSectionGroup>
                  <button
                    className="tg-row"
                    onClick={() => setScreen("recovery")}
                  >
                    <span className="tg-icon blue">
                      <AtSign size={17} />
                    </span>
                    <span className="tg-row-copy">
                      Восстановление аккаунта
                      <small>
                        {email.trim() || "Почта и ключи доступа"}
                      </small>
                    </span>
                    <ChevronRight size={17} className="tg-chevron" />
                  </button>
                </TGSectionGroup>
                <FormError error={error} />
              </div>
            ) : screen === "access-keys" ? (
              <div className="tg-sub tg-access">
                <div className="tg-access-hero">
                  <span className="tg-access-hero-icon">
                    <KeyRound size={26} />
                  </span>
                  <p className="tg-access-hero-title">Ключи доступа</p>
                  <p className="tg-access-hero-text">
                    Резервный вход без пароля. Каждый ключ работает один раз.
                  </p>
                  <span className="tg-access-hero-badge">
                    {recoveryUnused === null
                      ? "Загружаем…"
                      : `Неиспользованных: ${recoveryUnused} из ${recoveryTotal}`}
                  </span>
                </div>
                {recoveryCodes.length > 0 && (
                  <TGSectionGroup>
                    <div className="tg-access-list-head">
                      <span>Новые ключи · показываются один раз</span>
                      <button
                        type="button"
                        className="tg-access-copyall"
                        onClick={() =>
                          void copyText(recoveryCodes.join("\n"), "all")
                        }
                      >
                        {copiedKey === "all" ? (
                          <>
                            <Check size={14} /> Скопировано
                          </>
                        ) : (
                          <>
                            <Copy size={14} /> Скопировать все
                          </>
                        )}
                      </button>
                    </div>
                    <ul className="tg-access-list">
                      {recoveryCodes.map((code, index) => (
                        <li key={code} className="tg-access-key">
                          <span className="tg-access-key-index">
                            {index + 1}
                          </span>
                          <code>{code}</code>
                          <button
                            type="button"
                            className={
                              copiedKey === code
                                ? "tg-access-key-copy copied"
                                : "tg-access-key-copy"
                            }
                            aria-label="Скопировать ключ"
                            onClick={() => void copyText(code, code)}
                          >
                            {copiedKey === code ? (
                              <Check size={15} />
                            ) : (
                              <Copy size={15} />
                            )}
                          </button>
                        </li>
                      ))}
                    </ul>
                    <button
                      type="button"
                      className="secondary-btn tg-access-done"
                      onClick={() => {
                        setRecoveryCodes([]);
                        notify("Ключи сохранены");
                      }}
                    >
                      Я сохранил ключи
                    </button>
                  </TGSectionGroup>
                )}
                <button
                  type="button"
                  className="primary-btn tg-access-generate"
                  disabled={recoveryBusy}
                  onClick={() => {
                    tapHaptic();
                    if (confirmGenerateRecovery || !recoveryUnused) void generateKeys();
                    else setConfirmGenerateRecovery(true);
                  }}
                >
                  {recoveryBusy ? (
                    <LoaderCircle size={17} className="spin" />
                  ) : (
                    <KeyRound size={17} />
                  )}{" "}
                  {confirmGenerateRecovery
                    ? "Нажмите ещё раз, чтобы создать"
                    : recoveryCodes.length
                      ? "Создать новые 8 ключей"
                      : "Создать 8 ключей"}
                </button>
                {recoveryUnused ? (
                  <TGSectionGroup>
                    <button
                      type="button"
                      className="tg-row danger"
                      disabled={recoveryBusy}
                      onClick={() => {
                        tapHaptic();
                        if (confirmRevokeRecovery) void revokeKeys();
                        else setConfirmRevokeRecovery(true);
                      }}
                    >
                      <span className="tg-icon red">
                        <Trash2 size={17} />
                      </span>
                      <span className="tg-row-copy">
                        {confirmRevokeRecovery
                          ? "Нажмите ещё раз, чтобы отозвать"
                          : "Отозвать все ключи"}
                      </span>
                    </button>
                  </TGSectionGroup>
                ) : null}
                <p className="tg-help">
                  Новые ключи отзывают все старые неиспользованные. Храните их
                  вне этого устройства.
                </p>
                <FormError error={error} />
              </div>
            ) : screen === "recovery" ? (
              <div className="tg-sub">
                <TGSectionGroup>
                  <div className="tg-row static">
                    <span className="tg-icon purple">
                      <AtSign size={17} />
                    </span>
                    <span className="tg-row-copy">
                      Почта для восстановления
                      <small>В разработке</small>
                    </span>
                  </div>
                </TGSectionGroup>
                <p className="tg-help">
                  Привязать почту пока нельзя. Восстановление работает по ключам
                  ниже.
                </p>
                <TGSectionGroup>
                  <button
                    className="tg-row"
                    onClick={() => setScreen("access-keys")}
                  >
                    <span className="tg-icon purple">
                      <KeyRound size={17} />
                    </span>
                    <span className="tg-row-copy">
                      Ключи восстановления
                      <small>
                        {recoveryUnused === null
                          ? "Загружаем…"
                          : `Неиспользованных: ${recoveryUnused} из ${recoveryTotal}`}
                      </small>
                    </span>
                    <ChevronRight size={17} className="tg-chevron" />
                  </button>
                </TGSectionGroup>
                <p className="tg-help">
                  Ключи восстановления — резервный вход, если нет доступа к
                  почте. Создать и скопировать их можно на отдельном экране.
                </p>
                <FormError error={error} />
              </div>
            ) : screen === "data" ? (
              <div className="tg-sub">
                <TGSectionGroup>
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
                    onClick={() => {
                      tapHaptic();
                      if (confirmClear) void clearData();
                      else setConfirmClear(true);
                    }}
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
                </TGSectionGroup>
                <p className="tg-help">
                  Кеш ускоряет запуск и работу без сети. Черновики хранятся только
                  на этом устройстве.
                </p>
                <FormError error={error} />
              </div>
            ) : screen === "passcode-lock" ? (
              <PasscodeSetup
                userId={data.me.id}
                hasPasscode={hasPasscode(data.me.id)}
                onDone={() => setScreen(null)}
              />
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
                <TGSectionGroup>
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
                </TGSectionGroup>
                <div className="info-note">
                  <ShieldCheck />
                  <p>
                    Аккаунты создаются только по ссылке-приглашению. Ссылку
                    может создать администратор или суперюзер{" "}
                    <strong>@611</strong>.
                  </p>
                </div>
                <TGSectionGroup>
                  <button
                    className="tg-row"
                    onClick={() => onAdmin("users")}
                  >
                    <span className="tg-icon grey">
                      <UsersRound size={17} />
                    </span>
                    <span className="tg-row-copy">
                      Все пользователи
                      <small>
                        {superuser
                          ? "Редактирование и удаление"
                          : "Список по ID"}
                      </small>
                    </span>
                    <ChevronRight size={17} className="tg-chevron" />
                  </button>
                  <button
                    className="tg-row"
                    onClick={() => onAdmin("security")}
                  >
                    <span className="tg-icon blue">
                      <ShieldCheck size={17} />
                    </span>
                    <span className="tg-row-copy">
                      Мониторинг безопасности
                      <small>Входы, попытки взлома, сессии и журнал</small>
                    </span>
                    <ChevronRight size={17} className="tg-chevron" />
                  </button>
                </TGSectionGroup>
              </div>
            ) : (
              <div className="tg-sub">
                <TGSectionGroup>
                  <button className="tg-row" onClick={() => setTheme(theme === "dark" ? "light" : "dark")} aria-label="Переключить тему">
                    <span className="tg-icon blue"><Palette size={17} /></span>
                    <span className="tg-row-copy">
                      Тема
                      <small>{theme === "dark" ? "Тёмная" : "Светлая"} · нажмите, чтобы сменить</small>
                    </span>
                    <Check size={17} className="tg-chevron" />
                  </button>
                  {toggleRow(
                    "animations",
                    "Плавные анимации",
                    "Переходы между экранами",
                    Sparkles,
                    "teal",
                    true,
                  )}
                </TGSectionGroup>
                <FormError error={error} />
              </div>
            )}
          </div>
        </div>
        </TGNavigationStack>
      )}

      {cropFile && (
        <AvatarCropper
          file={cropFile}
          onCancel={() => setCropFile(null)}
          onDone={(avatar) => {
            setCropFile(null);
            void saveAvatar(avatar);
          }}
        />
      )}

      <TGPhotoViewer
        open={full}
        src={data.me.avatar}
        name={data.me.name}
        actions={
          <>
            <button
              type="button"
              onClick={() => {
                setFull(false);
                pickPhoto();
              }}
            >
              <Camera size={17} />
              Сменить фото
            </button>
            <button
              type="button"
              className="danger"
              onClick={() => setConfirmRemove(true)}
            >
              <Trash2 size={17} />
              Удалить
            </button>
          </>
        }
        onClose={() => setFull(false)}
      />

      {confirmRemove && (
        <div
          className="tg-alert"
          role="alertdialog"
          aria-modal="true"
          aria-label="Удалить фото профиля?"
          onClick={(event) => {
            if (event.target === event.currentTarget) setConfirmRemove(false);
          }}
        >
          <div className="tg-alert-card">
            <div className="tg-alert-copy">
              <strong>Удалить фото профиля?</strong>
              <span>Вместо фото будут видны имя и инициалы.</span>
            </div>
            <button type="button" onClick={() => setConfirmRemove(false)}>
              Отмена
            </button>
            <button
              type="button"
              className="danger"
              onClick={() => {
                setConfirmRemove(false);
                setFull(false);
                void removeAvatar();
              }}
            >
              Удалить
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
