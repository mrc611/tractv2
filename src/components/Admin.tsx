"use client";
import { useEffect, useState } from "react";
import {
  UserRoundPlus,
  Pencil,
  Trash2,
  ArrowLeft,
  UsersRound,
  MessagesSquare,
  ShieldCheck,
  LoaderCircle,
  Check,
  Search,
  PhoneCall,
  Link2,
  RotateCw,
  TriangleAlert,
} from "lucide-react";
import type { Snapshot, Person, Action } from "@/lib/types";
import { Avatar, Dialog, SearchBox, IconButton, FormError, Empty } from "./ui";
import { withBase } from "@/lib/base";

type SecurityOverview = {
  stats: {
    totalUsers: number;
    onlineNow: number;
    admins: number;
    activeCalls: number;
    ringingCalls: number;
    connectedCalls: number;
    calls24h: number;
    failedCalls24h: number;
    secretChats: number;
    channels: number;
    groups: number;
    envelopes611_2: number;
    envelopes611_1legacy: number;
  };
  activeCalls: {
    id: string;
    caller: string | null;
    callee: string | null;
    video: boolean;
    status: string;
    duration: number;
    createdAt: string;
  }[];
  eventsByKind24h: { kind: string; count: number }[];
  recentEvents: {
    kind: string;
    user: string | null;
    ipHash: string | null;
    detail: string | null;
    createdAt: string;
  }[];
  anomalies: { level: string; title: string; detail: string }[];
  generatedAt: string;
};
const EVENT_LABELS: Record<string, string> = {
  login_failed: "Неудачный вход",
  login_ok: "Вход",
  register_ok: "Регистрация",
  invite_failed: "Плохое приглашение",
  recovery_failed: "Восстановление: отказ",
  recovery_ok: "Восстановление пароля",
  rate_limited: "Лимит попыток",
  admin_forbidden: "Действие вне прав",
  secret_bad_envelope: "Битый конверт секретного чата",
};
export function Admin({
  data,
  action,
  onClose,
  notify,
}: {
  data: Snapshot;
  action: Action;
  onClose: () => void;
  notify: (s: string) => void;
}) {
  const [mode, setMode] = useState<"list" | "add" | "edit" | "delete">("list"),
    [selected, setSelected] = useState<Person | null>(null),
    [search, setSearch] = useState(""),
    [name, setName] = useState(""),
    [handle, setHandle] = useState(""),
    [password, setPassword] = useState(""),
    [role, setRole] = useState("user"),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [inviteUrl, setInviteUrl] = useState(""),
    [inviteBusy, setInviteBusy] = useState(false),
    [overview, setOverview] = useState<SecurityOverview | null>(null),
    [overviewBusy, setOverviewBusy] = useState(false);
  // @611 is the workspace superuser: full account management plus the
  // security observer console. Delegated administrators only see the user
  // list (by ID) and may mint invite links — never edit profiles.
  const superuser = data.me.handle === "611" && data.me.role === "admin",
    admin = data.me.role === "admin",
    people = data.people.filter(
      (p) =>
        p.workspaceMember !== false &&
        (p.name +
          " " +
          (p.handle ? "@" + p.handle : "") +
          " " +
          p.id)
          .toLowerCase()
          .includes(search.toLowerCase()),
    );
  async function fetchOverview() {
    const result = await action("security-overview");
    return result as unknown as SecurityOverview;
  }
  async function loadOverview() {
    if (!superuser) return;
    setOverviewBusy(true);
    try {
      setOverview(await fetchOverview());
    } catch {
      /* the list stays usable without the observer console */
    } finally {
      setOverviewBusy(false);
    }
  }
  useEffect(() => {
    if (!superuser || mode !== "list") return;
    let live = true;
    void fetchOverview()
      .then((o) => {
        if (live) setOverview(o);
      })
      .catch(() => {});
    return () => {
      live = false;
    };
    // Initial load only; manual refresh goes through loadOverview().
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [superuser, mode]);
  async function createInvite() {
    setInviteBusy(true);
    setError("");
    try {
      const result = await action("invite-create");
      const token = String(result.token || "");
      if (token)
        setInviteUrl(
          window.location.origin +
            withBase("/?invite=") +
            encodeURIComponent(token),
        );
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setInviteBusy(false);
    }
  }
  const open = (p: Person | null) => {
    if (!superuser) return;
    setSelected(p);
    setName(p?.name || "");
    setHandle(!p || p.handle === "611" ? "" : p.handle || "");
    setPassword("");
    setError("");
    setMode(p ? "edit" : "add");
  };
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      await action(
        mode === "delete"
          ? "admin-delete"
          : mode === "edit"
            ? "admin-edit"
            : "admin-create",
        { id: selected?.id, name, handle, password, role },
      );
      notify(
        mode === "delete"
          ? "Пользователь удалён"
          : mode === "add"
            ? "Пользователь создан"
            : "Изменения сохранены",
      );
      setMode("list");
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <Dialog
      title={
        mode === "list" || !superuser
          ? "Управление"
          : mode === "add"
            ? "Новый пользователь"
            : mode === "delete"
              ? "Удалить пользователя?"
              : "Редактирование профиля"
      }
      kicker="КОНСОЛЬ ПРОСТРАНСТВА"
      onClose={onClose}
      wide={mode === "list" || !superuser}
    >
      <div className="dialog-body">
        {mode === "list" || !superuser ? (
          <>
            <div className="stat-grid">
              <div>
                <UsersRound />
                <strong>{data.people.length}</strong>
                <span>Пользователей</span>
              </div>
              <div>
                <MessagesSquare />
                <strong>{data.chats.length}</strong>
                <span>Ваших чатов</span>
              </div>
              <div>
                <i className="status-dot" />
                <strong>{data.people.filter((p) => p.online).length}</strong>
                <span>Сейчас в сети</span>
              </div>
            </div>
            {superuser && overview && (
              <section className="sec-overview">
                <div className="sec-head">
                  <strong>
                    <ShieldCheck size={16} /> Безопасность и наблюдение
                  </strong>
                  <button
                    type="button"
                    className="secondary-btn"
                    disabled={overviewBusy}
                    onClick={() => void loadOverview()}
                  >
                    {overviewBusy ? (
                      <LoaderCircle size={14} className="spin" />
                    ) : (
                      <RotateCw size={14} />
                    )}{" "}
                    Обновить
                  </button>
                </div>
                <div className="stat-grid">
                  <div>
                    <PhoneCall />
                    <strong>{overview.stats.activeCalls}</strong>
                    <span>Звонков сейчас</span>
                  </div>
                  <div>
                    <MessagesSquare />
                    <strong>{overview.stats.calls24h}</strong>
                    <span>Звонков за 24 часа</span>
                  </div>
                  <div>
                    <ShieldCheck />
                    <strong>{overview.stats.secretChats}</strong>
                    <span>Секретных чатов</span>
                  </div>
                </div>
                {overview.activeCalls.length > 0 && (
                  <div className="sec-list">
                    {overview.activeCalls.map((c) => (
                      <div className="sec-row" key={c.id}>
                        <PhoneCall size={14} />
                        <span>
                          {c.caller || "?"} → {c.callee || "?"}
                        </span>
                        <small>
                          {c.video ? "видео" : "аудио"} ·{" "}
                          {c.status === "ringing" ? "звонит" : "разговор"} · с{" "}
                          {new Date(c.createdAt).toLocaleTimeString("ru-RU", {
                            hour: "2-digit",
                            minute: "2-digit",
                          })}
                        </small>
                      </div>
                    ))}
                  </div>
                )}
                <strong className="sec-sub">Аномалии за 24 часа</strong>
                {overview.anomalies.length ? (
                  overview.anomalies.map((a) => (
                    <div
                      className={
                        "info-note" + (a.level === "alert" ? " warning" : "")
                      }
                      key={a.title}
                    >
                      <TriangleAlert />
                      <p>
                        <strong>{a.title}.</strong> {a.detail}
                      </p>
                    </div>
                  ))
                ) : (
                  <p className="privacy-caption">
                    <ShieldCheck size={14} /> Аномалий не выявлено: входы,
                    восстановления и лимиты в обычном фоне.
                  </p>
                )}
                <strong className="sec-sub">События безопасности (24 часа)</strong>
                <div className="sec-chips">
                  {overview.eventsByKind24h.length ? (
                    overview.eventsByKind24h.map((e) => (
                      <span className="sec-chip" key={e.kind}>
                        {EVENT_LABELS[e.kind] || e.kind}: {e.count}
                      </span>
                    ))
                  ) : (
                    <span className="sec-chip">Событий пока нет</span>
                  )}
                </div>
                {overview.recentEvents.length > 0 && (
                  <div className="sec-list">
                    {overview.recentEvents.slice(0, 15).map((e, i) => (
                      <div className="sec-row" key={i}>
                        <span>
                          {EVENT_LABELS[e.kind] || e.kind}
                          {e.user ? " · " + e.user : ""}
                        </span>
                        <small>
                          {new Date(e.createdAt).toLocaleString("ru-RU", {
                            day: "2-digit",
                            month: "2-digit",
                            hour: "2-digit",
                            minute: "2-digit",
                          })}
                          {e.ipHash ? " · IP #" + e.ipHash : ""}
                          {e.detail ? " · " + e.detail : ""}
                        </small>
                      </div>
                    ))}
                  </div>
                )}
                <p className="privacy-caption">
                  <ShieldCheck size={14} /> Шифрование: секретные чаты — 611/2
                  (эфемерный X25519 + AES-256-GCM, forward secrecy); конвертов
                  611.2: {overview.stats.envelopes611_2}, легаси 611.1 (только
                  расшифровка): {overview.stats.envelopes611_1legacy}. IP в
                  журнале хранятся только коротким хешем. Провайдер видит
                  метаданные соединения и зашифрованный трафик: прямой доступ
                  к содержанию ему недоступен, а вмешательство ломает
                  соединение и фиксируется выше как сбой.
                </p>
              </section>
            )}
            {admin && (
              <>
                <div className="admin-toolbar">
                  <span className="sec-toolbar-label">
                    <Link2 size={15} />
                    <span>
                      Ссылка-приглашение
                      <small>Одноразовая, действует 7 дней</small>
                    </span>
                  </span>
                  <button
                    type="button"
                    className="primary-btn"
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
                  <div className="tg-invite" style={{ padding: "0 0 12px" }}>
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
                <FormError error={error} />
              </>
            )}
            <div className="admin-toolbar">
              <SearchBox
                value={search}
                onChange={setSearch}
                placeholder="Найти пользователя"
              />
              {superuser && (
                <button className="primary-btn" onClick={() => open(null)}>
                  <UserRoundPlus size={16} />
                  Добавить
                </button>
              )}
            </div>
            <div className="admin-table">
              <div className="table-head">
                <span>Пользователь</span>
                <span>Роль</span>
                <span />
              </div>
              {people.map((p) => (
                <div className="admin-row" key={p.id}>
                  <div className="person-cell">
                    <Avatar
                      name={p.name}
                      src={p.avatar}
                      size={35}
                      online={p.online}
                    />
                    <div className="row-copy">
                      <strong>{p.name}</strong>
                      <small>
                        {superuser
                          ? p.phone ||
                            (p.handle ? "@" + p.handle : "ID не указан")
                          : p.handle
                            ? "@" + p.handle
                            : "ID " + p.id.slice(0, 8)}
                      </small>
                    </div>
                  </div>
                  <span
                    className={
                      "role-badge " + (p.role === "admin" ? "blue" : "")
                    }
                  >
                    {p.handle === "611"
                      ? "Суперюзер"
                      : p.role === "admin"
                        ? "Админ"
                        : "Участник"}
                  </span>
                  <div className="row-actions">
                    {superuser && p.id !== data.me.id ? (
                      <>
                        <IconButton
                          icon={Pencil}
                          size={14}
                          label={"Изменить: " + p.name}
                          onClick={() => open(p)}
                        />
                        <IconButton
                          icon={Trash2}
                          size={14}
                          label={"Удалить: " + p.name}
                          onClick={() => {
                            setSelected(p);
                            setMode("delete");
                            setError("");
                          }}
                        />
                      </>
                    ) : (
                      <small>{p.id === data.me.id ? "Вы" : ""}</small>
                    )}
                  </div>
                </div>
              ))}
              {!people.length && (
                <Empty
                  icon={Search}
                  title="Ничего не найдено"
                  text="Попробуйте другое имя."
                />
              )}
            </div>
            <p className="privacy-caption">
              <ShieldCheck size={14} />{" "}
              {superuser
                ? "Суперюзер @611: полный контроль пространства и обзор безопасности"
                : admin
                  ? "Администратор: список пользователей по ID и ссылки-приглашения. Профили меняет только суперюзер @611"
                  : "Режим просмотра. Изменения доступны администратору."}
            </p>
          </>
        ) : (
          <form className="form-stack" onSubmit={submit}>
            <button
              type="button"
              className="back-link"
              onClick={() => setMode("list")}
            >
              <ArrowLeft size={15} />К пользователям
            </button>
            {mode === "delete" ? (
              <div className="info-note warning">
                <Trash2 />
                <p>
                  Профиль <strong>{selected?.name}</strong> и его сессии будут
                  удалены. Отменить это действие нельзя.
                </p>
              </div>
            ) : (
              <>
                <label className="field">
                  Имя и фамилия
                  <input
                    required
                    minLength={2}
                    maxLength={60}
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="Александр Петров"
                  />
                </label>
                <label className="field">
                  {mode === "edit" ? "ID (логин)" : "ID (логин) нового пользователя"}
                  <input
                    required={mode === "add"}
                    minLength={mode === "add" ? 3 : undefined}
                    maxLength={32}
                    value={handle}
                    onChange={(e) =>
                      setHandle(
                        e.target.value.replace(/^@+/, "").toLowerCase(),
                      )
                    }
                    placeholder={
                      selected?.handle === "611"
                        ? "@611 не изменяется"
                        : "например, alex_2"
                    }
                    disabled={selected?.handle === "611"}
                  />
                </label>
                <label className="field">
                  {mode === "edit" ? "Новый пароль" : "Пароль"}
                  <input
                    type="password"
                    required={mode === "add"}
                    minLength={8}
                    maxLength={128}
                    autoComplete="new-password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder={
                      mode === "edit"
                        ? "Оставить без изменений"
                        : "Не менее 8 символов"
                    }
                  />
                </label>
                <div className="field">
                  Роль
                  <div className="segmented-tabs">
                    <button
                      type="button"
                      className={role === "user" ? "selected" : ""}
                      onClick={() => setRole("user")}
                    >
                      Участник
                    </button>
                    <button
                      type="button"
                      className={role === "admin" ? "selected" : ""}
                      onClick={() => setRole("admin")}
                    >
                      Администратор
                    </button>
                  </div>
                </div>
              </>
            )}
            <FormError error={error} />
            <button
              disabled={busy}
              className={mode === "delete" ? "danger-btn" : "primary-btn"}
            >
              {busy ? (
                <LoaderCircle size={16} className="spin" />
              ) : (
                <Check size={16} />
              )}{" "}
              {mode === "delete"
                ? "Удалить пользователя"
                : mode === "add"
                  ? "Создать пользователя"
                  : "Сохранить изменения"}
            </button>
          </form>
        )}
      </div>
    </Dialog>
  );
}
