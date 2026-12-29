"use client";
import { NoticeEditor } from "./NoticeEditor";
import { useEffect, useState } from "react";
import {
  Pencil,
  Trash2,
  ArrowLeft,
  Ban,
  ShieldCheck,
  LoaderCircle,
  Check,
  Search,
  PhoneCall,
  Link2,
  RotateCw,
  TriangleAlert,
  KeyRound,
  Globe,
} from "lucide-react";
import type { Snapshot, Person, Action } from "@/lib/types";
import { Avatar, Dialog, SearchBox, IconButton, FormError, Empty } from "./ui";
import { withBase } from "@/lib/base";

type Hotspot = { label: string; count: number };
type Ban = {
  id: string;
  kind: "user" | "device";
  value: string;
  reason: string;
  createdAt: string;
};
// The console answers one question: is something wrong? It shows totals,
// event kinds and short IP hashes. No names, no per-account rows, no chat
// counts: those stay out of every role, including the superuser.
type SecurityOverview = {
  stats: {
    onlineNow: number;
    activeCalls: number;
    ringingCalls: number;
    connectedCalls: number;
    calls24h: number;
    failedCalls24h: number;
    sessionsLive: number;
    sessions24h: number;
    lockouts: number;
    failedLogins24h: number;
    failedLogins7d: number;
    logins24h: number;
    events24h: number;
    events7d: number;
    inviteFailures24h: number;
    badEnvelopes24h: number;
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
  eventsByKind7d: { kind: string; count: number }[];
  failureByIp: Hotspot[];
  recentSessions: { agent: string; createdAt: string }[];
  lockoutKeys: { scope: string; count: number; since: string }[];
  recentEvents: { kind: string; ipHash: string | null; createdAt: string }[];
  anomalies: { level: string; title: string; detail: string }[];
  summary: { status: "ok" | "warn" | "alert"; headline: string; hints: string[] };
  bans?: Ban[];
  moderator: boolean;
  generatedAt: string;
};
const EVENT_LABELS: Record<string, string> = {
  login_failed: "Неудачный вход",
  login_ok: "Вход",
  register_ok: "Регистрация по ссылке",
  invite_created: "Создана ссылка-приглашение",
  invite_failed: "Плохое приглашение",
  recovery_failed: "Восстановление: отказ",
  recovery_ok: "Восстановление пароля",
  rate_limited: "Лимит попыток",
  admin_forbidden: "Действие вне прав",
  admin_edit: "Правка аккаунта админом",
  admin_delete: "Удаление аккаунта админом",
  secret_bad_envelope: "Битый конверт секретного чата",
};
const SCOPE_LABELS: Record<string, string> = {
  login: "Вход",
  account: "Аккаунт",
  register: "Регистрация",
  invite: "Ссылки-приглашения",
  recovery: "Восстановление",
  password: "Смена пароля",
  "delete-many": "Массовое удаление",
  handoff: "Перенос входа",
};

const time = (iso: string) =>
  new Date(iso).toLocaleString("ru-RU", {
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });

export function Admin({
  data,
  action,
  onClose,
  notify,
  initialTab = "users",
}: {
  data: Snapshot;
  action: Action;
  onClose: () => void;
  notify: (s: string) => void;
  // С какой вкладки открыть консоль: список пользователей или мониторинг.
  initialTab?: "users" | "security";
}) {
  const [mode, setMode] = useState<"list" | "edit" | "delete">("list"),
    [tab, setTab] = useState<"users" | "security" | "notices">(initialTab),
    [selected, setSelected] = useState<Person | null>(null),
    [search, setSearch] = useState(""),
    [name, setName] = useState(""),
    [handle, setHandle] = useState(""),
    [role, setRole] = useState("user"),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [inviteUrl, setInviteUrl] = useState(""),
    [inviteBusy, setInviteBusy] = useState(false),
    [overview, setOverview] = useState<SecurityOverview | null>(null),
    [overviewBusy, setOverviewBusy] = useState(false);
  // @611 is the workspace superuser: it edits and deletes accounts. Delegated
  // administrators see the same user list, mint invite links and open the
  // security console.
    const superuser = data.me.handle === "611" && data.me.role === "admin",
    admin = data.me.role === "admin",
    // A moderator opens the same monitoring view read-only and cannot
    // invite, edit or ban anyone.
    moderator = data.me.role === "moderator",
    console = admin || moderator,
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
  async function loadOverview() {
    if (!console) return;
    setOverviewBusy(true);
    try {
      const result = (await action("security-overview")) as unknown as SecurityOverview;
      setOverview(result);
    } catch {
      /* the user list stays usable without the console */
    } finally {
      setOverviewBusy(false);
    }
  }
  useEffect(() => {
    if (!console) return;
    let live = true;
    void action("security-overview")
      .then((result) => {
        if (live) setOverview(result as unknown as SecurityOverview);
      })
      .catch(() => {});
    return () => {
      live = false;
    };
    // Initial load only; the refresh button reloads it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [console]);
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
  const open = (p: Person) => {
    if (!superuser) return;
    setSelected(p);
    setName(p.name || "");
    setHandle(p.handle === "611" ? "" : p.handle || "");
    setError("");
    setMode("edit");
  };
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      await action(mode === "delete" ? "admin-delete" : "admin-edit", {
        id: selected?.id,
        name,
        handle,
        role,
      });
      notify(mode === "delete" ? "Пользователь удалён" : "Изменения сохранены");
      setMode("list");
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  const stats = overview?.stats;
  return (
    <Dialog
      title={
        mode === "delete"
          ? "Удалить пользователя?"
          : mode === "edit"
            ? "Редактирование профиля"
            : "Консоль пространства"
      }
      kicker={moderator ? "НАБЛЮДЕНИЕ" : "УПРАВЛЕНИЕ"}
      onClose={onClose}
      wide
    >
      <div className="dialog-body">
        {mode !== "list" ? (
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
                  Отображаемое имя
                  <input
                    required
                    minLength={2}
                    maxLength={60}
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="Например, Александр"
                  />
                </label>
                <label className="field">
                  ID (логин)
                  <input
                    minLength={3}
                    maxLength={32}
                    value={handle}
                    onChange={(e) =>
                      setHandle(e.target.value.replace(/^@+/, "").toLowerCase())
                    }
                    placeholder={
                      selected?.handle === "611"
                        ? "@611 не изменяется"
                        : "например, alex_2"
                    }
                    disabled={selected?.handle === "611"}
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
                      className={role === "moderator" ? "selected" : ""}
                      onClick={() => setRole("moderator")}
                    >
                      Модератор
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
              {mode === "delete" ? "Удалить пользователя" : "Сохранить"}
            </button>
          </form>
        ) : (
          <>
            {admin && (
              <div
                className="segmented-tabs admin-tabs"
                role="tablist"
                aria-label="Разделы консоли"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={tab === "users"}
                  className={tab === "users" ? "selected" : ""}
                  onClick={() => setTab("users")}
                >
                  Пользователи
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={tab === "security"}
                  className={tab === "security" ? "selected" : ""}
                  onClick={() => setTab("security")}
                >
                  Мониторинг
                </button>
                <button type="button" role="tab" aria-selected={tab === "notices"}
                  className={tab === "notices" ? "selected" : ""} onClick={() => setTab("notices")}>
                  Объявления
                </button>
              </div>
            )}
            {admin && tab === "notices" && <NoticeEditor />}
            {admin && tab === "users" && (
              <>
                {admin && (
                  <>
                    <div className="admin-toolbar">
                      <span className="sec-toolbar-label">
                        <Link2 size={15} />
                        <span>
                          Ссылка-приглашение
                          <small>
                            Единственный способ создать аккаунт: одноразовая,
                            7 дней
                          </small>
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
                            {p.handle
                              ? "@" + p.handle
                              : superuser
                                ? "ID не указан"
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
                    ? "Суперюзер @611: правка и удаление аккаунтов, обзор безопасности"
                    : admin
                      ? "Администратор: список пользователей, ссылки-приглашения и мониторинг"
                      : "Режим просмотра. Управление доступно администратору."}
                </p>
              </>
            )}
            {console && (moderator || tab === "security") && (
              <section className="sec-overview">
                <div className="sec-head">
                  <strong>
                    <ShieldCheck size={16} /> Мониторинг безопасности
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
                {!overview ? (
                  <p className="privacy-caption">
                    <LoaderCircle size={14} className="spin" /> Загрузка данных…
                  </p>
                ) : (
                  <>
                    {overview.summary && (
                      <div className={"sec-summary " + overview.summary.status}>
                        <strong>{overview.summary.headline}</strong>
                        {overview.summary.hints.length ? (
                          <ul>
                            {overview.summary.hints.map((h) => (
                              <li key={h}>{h}</li>
                            ))}
                          </ul>
                        ) : (
                          <p>Подозрительных событий за сутки нет.</p>
                        )}
                      </div>
                    )}
                    <div className="stat-grid">
                      <div>
                        <i className="status-dot" />
                        <strong>{stats?.onlineNow ?? 0}</strong>
                        <span>Сейчас в сети</span>
                      </div>
                      <div>
                        <KeyRound />
                        <strong>{stats?.sessionsLive ?? 0}</strong>
                        <span>Активных сессий</span>
                      </div>
                      <div>
                        <Globe />
                        <strong>{stats?.failedLogins24h ?? 0}</strong>
                        <span>Неудачных входов за 24 ч</span>
                      </div>
                      <div>
                        <TriangleAlert />
                        <strong>{stats?.lockouts ?? 0}</strong>
                        <span>Активных блокировок</span>
                      </div>
                    </div>

                    <strong className="sec-sub">Попытки взлома</strong>
                    <div className="sec-chips">
                      <span className="sec-chip">
                        Пароль: {stats?.failedLogins24h ?? 0} за 24 ч ·{" "}
                        {stats?.failedLogins7d ?? 0} за 7 дней
                      </span>
                      <span className="sec-chip">
                        Восстановление:{" "}
                        {overview.eventsByKind24h.find(
                          (e) => e.kind === "recovery_failed",
                        )?.count ?? 0}{" "}
                        за 24 ч
                      </span>
                      <span className="sec-chip">
                        Приглашения: {stats?.inviteFailures24h ?? 0} за 24 ч
                      </span>
                      <span className="sec-chip">
                        Вне прав:{" "}
                        {overview.eventsByKind24h.find(
                          (e) => e.kind === "admin_forbidden",
                        )?.count ?? 0}{" "}
                        за 24 ч
                      </span>
                      <span className="sec-chip">
                        Лимиты:{" "}
                        {overview.eventsByKind24h.find(
                          (e) => e.kind === "rate_limited",
                        )?.count ?? 0}{" "}
                        за 24 ч
                      </span>
                      <span className="sec-chip">
                        Битые конверты: {stats?.badEnvelopes24h ?? 0} за 24 ч
                      </span>
                      <span className="sec-chip">
                        Успешных входов: {stats?.logins24h ?? 0} за 24 ч
                      </span>
                      <span className="sec-chip">
                        Сессий создано: {stats?.sessions24h ?? 0} за 24 ч
                      </span>
                    </div>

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
                        <ShieldCheck size={14} /> Аномалий не выявлено.
                      </p>
                    )}

                    <strong className="sec-sub">
                      Источники неудачных входов (7 дней)
                    </strong>
                    {overview.failureByIp.length ? (
                      <div className="sec-list">
                        {overview.failureByIp.map((row) => (
                          <div className="sec-row" key={row.label}>
                            <Globe size={14} />
                            <span>IP #{row.label}</span>
                            <small>{row.count} попыток</small>
                          </div>
                        ))}
                      </div>
                    ) : (
                      <p className="privacy-caption">Попыток не было.</p>
                    )}

                    <strong className="sec-sub">Лимиты сейчас</strong>
                    {overview.lockoutKeys.length ? (
                      <div className="sec-chips">
                        {overview.lockoutKeys.map((row, i) => (
                          <span className="sec-chip" key={i}>
                            {SCOPE_LABELS[row.scope] || row.scope}: {row.count}
                          </span>
                        ))}
                      </div>
                    ) : (
                      <p className="privacy-caption">
                        Все лимиты свободны.
                      </p>
                    )}

                    <strong className="sec-sub">
                      События по типам: 24 часа / 7 дней
                    </strong>
                    <div className="sec-chips">
                      {overview.eventsByKind24h.length ? (
                        overview.eventsByKind24h.map((e) => (
                          <span className="sec-chip" key={e.kind}>
                            {EVENT_LABELS[e.kind] || e.kind}: {e.count} /{" "}
                            {overview.eventsByKind7d.find(
                              (x) => x.kind === e.kind,
                            )?.count ?? e.count}
                          </span>
                        ))
                      ) : (
                        <span className="sec-chip">Событий пока нет</span>
                      )}
                    </div>

                    <strong className="sec-sub">Последние события</strong>
                    {overview.recentEvents.length ? (
                      <div className="sec-list">
                        {overview.recentEvents.map((e, i) => (
                          <div className="sec-row" key={i}>
                            <span>{EVENT_LABELS[e.kind] || e.kind}</span>
                            <small>
                              {time(e.createdAt)}
                              {e.ipHash ? " · IP #" + e.ipHash : ""}
                            </small>
                          </div>
                        ))}
                      </div>
                    ) : (
                      <p className="privacy-caption">Журнал пуст.</p>
                    )}

                    <strong className="sec-sub">Звонки сейчас</strong>
                    {overview.activeCalls.length ? (
                      <div className="sec-list">
                        {overview.activeCalls.map((c) => (
                          <div className="sec-row" key={c.id}>
                            <PhoneCall size={14} />
                            <span>
                              {c.caller || "?"} → {c.callee || "?"}
                            </span>
                            <small>
                              {c.video ? "видео" : "аудио"} ·{" "}
                              {c.status === "ringing" ? "звонит" : "разговор"}
                            </small>
                          </div>
                        ))}
                      </div>
                    ) : (
                      <p className="privacy-caption">Звонков нет.</p>
                    )}

                    <strong className="sec-sub">Активные сессии</strong>
                    {overview.recentSessions.length ? (
                      <div className="sec-list">
                        {overview.recentSessions.map((s, i) => (
                          <div className="sec-row" key={i}>
                            <KeyRound size={14} />
                            <span>Сессия</span>
                            <small>
                              {(s.agent || "устройство не указано").slice(0, 48)}{" "}
                              · с {time(s.createdAt)}
                            </small>
                          </div>
                        ))}
                      </div>
                    ) : (
                      <p className="privacy-caption">Сессий нет.</p>
                    )}

                    {superuser && <BanPanel action={action} bans={overview.bans ?? []} notify={notify} onChanged={() => void loadOverview()} />}

                    <p className="privacy-caption">
                      <ShieldCheck size={14} /> Обновлено {time(overview.generatedAt)}.
                      Событий всего: {stats?.events24h ?? 0} за 24 ч,{" "}
                      {stats?.events7d ?? 0} за 7 дней. Имена и содержимое чатов
                      здесь не показываются никому. IP хранятся только коротким
                      хешем, журнал живёт 30 дней.
                      {moderator && " Блокировки снимает суперюзер @611."}
                    </p>
                  </>
                )}
              </section>
            )}
          </>
        )}
      </div>
    </Dialog>
  );
}

// Blocks by account id, secret-chat device id or the short IP hash from the
// event log. Superuser only; a moderator sees the same console read-only.
function BanPanel({
  action,
  bans,
  notify,
  onChanged,
}: {
  action: Action;
  bans: Ban[];
  notify: (s: string) => void;
  onChanged: () => void;
}) {
  const [kind, setKind] = useState<Ban["kind"]>("user"),
    [value, setValue] = useState(""),
    [reason, setReason] = useState(""),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const kindLabel: Record<Ban["kind"], string> = {
    user: "Аккаунт",
    device: "Устройство",
  };
  const placeholder: Record<Ban["kind"], string> = {
    user: "ID аккаунта, например 3f2a…",
    device: "ID устройства из журнала",
  };
  async function add(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      await action("ban-add", { kind, value, reason });
      setValue("");
      setReason("");
      notify("Заблокировано");
      onChanged();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function remove(id: string) {
    setBusy(true);
    setError("");
    try {
      await action("ban-remove", { id });
      notify("Блокировка снята");
      onChanged();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <strong className="sec-sub">
        <Ban size={14} /> Блокировки доступа
      </strong>
      <p className="privacy-caption">
        Блокировка сразу закрывает вход. Снять её можно в любой момент.
      </p>
      <form className="form-stack" onSubmit={add}>
        <div className="field">
          Что блокируем
          <div className="segmented-tabs">
            {(Object.keys(kindLabel) as Ban["kind"][]).map((k) => (
              <button
                type="button"
                key={k}
                className={kind === k ? "selected" : ""}
                onClick={() => setKind(k)}
              >
                {kindLabel[k]}
              </button>
            ))}
          </div>
        </div>
        <label className="field">
          Значение
          <input
            required
            value={value}
            maxLength={160}
            placeholder={placeholder[kind]}
            onChange={(e) => setValue(e.target.value)}
          />
        </label>
        <label className="field">
          Причина (не обязательно)
          <input
            value={reason}
            maxLength={120}
            onChange={(e) => setReason(e.target.value)}
          />
        </label>
        <FormError error={error} />
        <button className="danger-btn" disabled={busy || !value.trim()}>
          {busy ? (
            <LoaderCircle size={16} className="spin" />
          ) : (
            <Ban size={16} />
          )}{" "}
          Заблокировать
        </button>
      </form>
      {bans.length ? (
        <div className="sec-list">
          {bans.map((b) => (
            <div className="sec-row" key={b.id}>
              <Ban size={14} />
              <span>
                {kindLabel[b.kind] || b.kind} {b.value}
              </span>
              <small>
                {b.reason ? b.reason + " · " : ""}
                {time(b.createdAt)}{" "}
                <button
                  type="button"
                  className="secondary-btn"
                  disabled={busy}
                  onClick={() => void remove(b.id)}
                >
                  Снять
                </button>
              </small>
            </div>
          ))}
        </div>
      ) : (
        <p className="privacy-caption">Блокировок нет.</p>
      )}
    </>
  );
}
