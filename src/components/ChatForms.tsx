"use client";
import { useState } from "react";
import {
  UserRound,
  UsersRound,
  LockKeyhole,
  Check,
  Search,
  ArrowRight,
  LoaderCircle,
  ShieldCheck,
  Image as ImageIcon,
  MapPin,
  Bell,
  BellOff,
  Pencil,
  KeyRound,
  ChevronRight,
  UserRoundPlus,
  MessageCircle,
  Megaphone,
  UserMinus,
  Mountain,
} from "lucide-react";
import type { Snapshot, Chat, Person, Action, Message } from "@/lib/types";
import { api, subscriberLabel } from "@/lib/types";
import { Avatar, Dialog, SearchBox, FormError, Empty, IconButton } from "./ui";
import { fingerprint } from "@/lib/secret";
import {
  addLocalChat,
  addLocalPerson,
  draftChatId,
} from "@/lib/secret-store";

export function ChatForm({
  data,
  edit,
  onClose,
  onDone,
  action,
  initialKind = "direct",
  onSecretPick,
}: {
  data: Snapshot;
  edit?: Chat;
  onClose: () => void;
  onDone: (id: string) => void;
  action: Action;
  initialKind?: Chat["kind"];
  onSecretPick?: (person: Person) => void;
}) {
  const [kind, setKind] = useState<Chat["kind"]>(
      edit ? (edit.kind === "channel" ? "channel" : "group") : initialKind,
    ),
    [name, setName] = useState(edit?.name || ""),
    [description, setDescription] = useState(edit?.description || ""),
    [search, setSearch] = useState(""),
    [chosen, setChosen] = useState<string[]>(
      edit?.memberIds.filter((x) => x !== data.me.id) || [],
    ),
    [extra, setExtra] = useState<Person[]>([]),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [style, setStyle] = useState(edit?.avatar.split(":")[1] || "alpine");
  const people = [
    ...data.people,
    ...extra.filter((x) => !data.people.some((y) => y.id === x.id)),
  ].filter(
    (p) =>
      p.id !== data.me.id &&
      // Directory visibility = contacts only. Group co-members are visible
      // inside their group, but must not show up here as strangers; the
      // exceptions are people just found by @ID lookup (extra) and the
      // existing members when editing that very chat.
      (data.me.role === "admin" ||
        data.contactIds.includes(p.id) ||
        extra.some((e) => e.id === p.id) ||
        (edit ? edit.memberIds.includes(p.id) : false)) &&
      (p.name.toLowerCase().includes(search.toLowerCase()) ||
        (p.handle || "")
          .toLowerCase()
          .includes(search.trim().replace(/^@/, "").toLowerCase()) ||
        extra.some((e) => e.id === p.id)),
  );
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    // Channel creation is temporarily disabled (see the note in the form);
    // editing an existing channel stays available.
    if (!edit && kind === "channel") {
      setError("Создание каналов пока в разработке");
      return;
    }
    setError("");
    setBusy(true);
    try {
      const r =
        !edit && kind === "channel"
          ? await action("create-channel", {
              name,
              description,
              people: chosen,
            })
          : await action(edit ? "chat-edit" : "create-chat", {
              chatId: edit?.id,
              kind,
              name,
              description,
              people: chosen,
              style,
            });
      onDone(edit?.id || String(r.id));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const lookup = async () => {
    setError("");
    setBusy(true);
    try {
      const r = await api("lookup", { query: search });
      setExtra((x) => [...x, r.person]);
      setChosen((x) =>
        kind === "group" || kind === "channel"
          ? [...new Set([...x, r.person.id])]
          : [r.person.id],
      );
      setSearch("");
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  // Messenger-style: tapping a person in the personal tab only opens a
  // device-local draft conversation. No server chat and no contact exist
  // until the first message is sent from that screen.
  const openDirect = (person: Person) => {
    if (busy) return;
    setError("");
    const createdAt = new Date().toISOString();
    addLocalPerson(data.me.id, person);
    addLocalChat(data.me.id, {
      id: draftChatId(person.id),
      name: person.name,
      kind: "direct",
      avatar: person.avatar,
      description: "",
      owner: data.me.id,
      timerSeconds: 0,
      pinText: "",
      pinId: null,
      pinned: false,
      muted: false,
      unread: 0,
      memberIds: [data.me.id, person.id],
      createdAt,
      readAt: createdAt,
    });
    onDone(draftChatId(person.id));
  };
  return (
    <Dialog
      title={
        edit
          ? edit.kind === "channel"
            ? "Настройки канала"
            : "Настройки группы"
          : kind === "secret"
            ? "Новый секретный чат"
            : "Новый чат"
      }
      kicker={edit ? "УПРАВЛЕНИЕ ЧАТОМ" : undefined}
      onClose={onClose}
      className={edit ? "" : "tg-new-chat-dialog"}
    >
      <form onSubmit={submit} className={`dialog-body form-stack${edit ? "" : " tg-new-chat-form"}`}>
        {!edit && kind !== "secret" && (
          <div className="segmented-tabs">
            {(
              [
                ["direct", "Личный", UserRound],
                ["group", "Группа", UsersRound],
                ["channel", "Канал", Megaphone],
              ] as const
            ).map(([v, l, Icon]) => (
              <button
                type="button"
                key={v}
                className={kind === v ? "selected" : ""}
                disabled={v === "channel"}
                title={
                  v === "channel"
                    ? "Создание каналов пока в разработке"
                    : undefined
                }
                onClick={() => {
                  setKind(v);
                  setChosen([]);
                  setError("");
                }}
              >
                <Icon size={15} />
                {l}
                {v === "channel" ? " · скоро" : ""}
              </button>
            ))}
          </div>
        )}
        {!edit && (
          <p className="info-note">
            {kind === "secret"
              ? "Только текст. История остаётся на устройствах. Для доставки получателю нужно подключиться в течение 5 минут."
              : "Личные и групповые чаты зашифрованы на устройствах участников."}
          </p>
        )}
        {(kind === "group" || kind === "channel") && (
          <>
            <div className="group-identity">
              <div className="avatar-options">
                {["alpine", "design", "weekend"].map((v) => (
                  <button
                    type="button"
                    className={style === v ? "picked" : ""}
                    key={v}
                    onClick={() => setStyle(v)}
                  >
                    <Avatar name="Значок группы" src={"group:" + v} size={39} />
                  </button>
                ))}
              </div>
              <span>{kind === "channel" ? "Значок канала" : "Значок группы"}</span>
            </div>
            <label className="field">
              {kind === "channel" ? "Название канала" : "Название группы"}
              <input
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder={
                  kind === "channel"
                    ? "Например, Новости Tract"
                    : "Например, Клуб путешествий"
                }
                maxLength={70}
                minLength={2}
                required
              />
            </label>
            {(edit || kind === "channel") && (
              <label className="field">
                Описание
                <textarea
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  maxLength={350}
                />
              </label>
            )}
          </>
        )}
        <div className="form-section-heading">
          {kind === "channel"
            ? "Первые подписчики"
            : kind === "group"
              ? "Участники"
              : "Собеседник"}
          {chosen.length > 0 && <span>{chosen.length}</span>}
        </div>
        <SearchBox
          value={search}
          onChange={setSearch}
          placeholder="Имя или @ID"
        />
        <div className="people-list pick-list">
          {people.map((p) => (
            <button
              type="button"
              className={
                "person-row " +
                (chosen.includes(p.id) ? "chosen" : "") +
                (kind === "direct" ? " radio-choice" : "")
              }
              key={p.id}
              aria-pressed={
                kind === "group" || kind === "channel"
                  ? chosen.includes(p.id)
                  : undefined
              }
              onClick={() => {
                if (kind === "secret") {
                  onSecretPick?.(p);
                  return;
                }
                if (kind === "direct") {
                  openDirect(p);
                  return;
                }
                setChosen((x) =>
                  x.includes(p.id)
                    ? x.filter((i) => i !== p.id)
                    : [...x, p.id],
                );
              }}
            >
              <Avatar
                name={p.name}
                src={p.avatar}
                size={39}
                online={p.online}
              />
              <span className="row-copy">
                <strong>{p.name}</strong>
                <small>
                  {p.handle ? "@" + p.handle + " · " : ""}
                  {p.online ? "в сети" : p.bio || "Контакт Tract"}
                </small>
              </span>
              {(kind === "group" || kind === "channel") && (
                <span
                  className={
                    "check-circle " + (chosen.includes(p.id) ? "checked" : "")
                  }
                >
                  {chosen.includes(p.id) && <Check size={13} />}
                </span>
              )}
            </button>
          ))}
          {!people.length && (
            <Empty
              icon={Search}
              title="Контакт не найден"
              text="Введите имя или @ID. Пользователи могут скрыть себя из поиска по @ID."
            />
          )}
        </div>
        {/^@?[a-z0-9_]{3,32}$/i.test(search.trim()) && (
          <button
            type="button"
            className="secondary-btn"
            disabled={busy}
            onClick={lookup}
          >
            <Search size={15} />
            Найти по @ID
          </button>
        )}
        <FormError error={error} />
        {(kind === "group" || kind === "channel" || edit) && (
        <button
          className="primary-btn"
          disabled={
            busy ||
            (!edit && kind === "channel"
              ? name.trim().length < 2
              : !chosen.length ||
                (kind === "group" && name.trim().length < 2))
          }
        >
          {busy ? (
            <LoaderCircle className="spin" size={17} />
          ) : (
            <MessageCircle size={16} />
          )}{" "}
          {edit
            ? "Сохранить изменения"
            : kind === "channel"
              ? "Создать канал"
              : "Создать группу"}
        </button>
        )}
      </form>
    </Dialog>
  );
}

export function ChatInfo({
  chat,
  data,
  onClose,
  onEdit,
  onMute,
  onPhoto,
  onPerson,
  onTimer,
  onLeaveChannel,
}: {
  onTimer: (seconds: number) => void;
  chat: Chat;
  data: Snapshot;
  onClose: () => void;
  onEdit: () => void;
  onMute: () => void;
  onPhoto: (m: Message) => void;
  onPerson: (p: Person) => void;
  onLeaveChannel?: () => void;
}) {
  const [tab, setTab] = useState("about"),
    [code, setCode] = useState<Record<string, string>>({});
  const members = data.people.filter((p) => chat.memberIds.includes(p.id)),
    photos = data.messages.filter(
      (m) => m.chatId === chat.id && m.type === "photo",
    );
  const isChannel = chat.kind === "channel",
    ownsChannel = isChannel && chat.owner === data.me.id,
    subscriberCount =
      chat.subscriberCount ??
      (isChannel ? chat.memberIds.length : members.length),
    channelSubscribers = ownsChannel
      ? [...members].sort((a, b) => {
          const rank = (p: Person) =>
            p.id === chat.owner ? 0 : p.online ? 1 : 2;
          return rank(a) - rank(b) || a.name.localeCompare(b.name, "ru");
        })
      : [];
  const peer = members.find((p) => p.id !== data.me.id);
  return (
    <Dialog
      title={
        chat.kind === "channel"
          ? "Информация о канале"
          : chat.kind === "group"
            ? "Информация о группе"
            : "Информация о чате"
      }
      kicker="TRAct MESSENGER"
      onClose={onClose}
    >
      <div className="dialog-body">
        <div className={"info-profile" + (isChannel ? " channel-profile" : "")}>
          <Avatar src={chat.avatar} name={chat.name} size={isChannel ? 92 : 80} />
          <h3>{chat.name}</h3>
          <span>
            {isChannel
              ? subscriberLabel(subscriberCount)
              : chat.kind === "group"
                ? `${members.length} участников`
                : chat.kind === "secret"
                  ? "Секретный чат"
                  : peer?.online
                    ? "в сети"
                    : "Личная переписка"}
          </span>
        </div>
        <div className="info-actions">
          <button onClick={onMute}>
            {chat.muted ? <BellOff /> : <Bell />}
            {chat.muted ? "Без звука" : "Со звуком"}
          </button>
          {chat.owner === data.me.id &&
            (chat.kind === "group" || chat.kind === "channel") && (
              <button onClick={onEdit}>
                <Pencil />
                Изменить
              </button>
            )}
          {chat.kind === "channel" &&
            chat.owner !== data.me.id &&
            onLeaveChannel && (
              <button className="danger" onClick={onLeaveChannel}>
                <UserMinus />
                Покинуть канал
              </button>
            )}
        </div>
        <div className="tab-line">
          <button
            className={tab === "about" ? "active" : ""}
            onClick={() => setTab("about")}
          >
            {isChannel ? "О канале" : "О чате"}
          </button>
          <button
            className={tab === "media" ? "active" : ""}
            onClick={() => setTab("media")}
          >
            Медиа <small>{photos.length}</small>
          </button>
          {ownsChannel && (
            <button
              className={tab === "subscribers" ? "active" : ""}
              onClick={() => setTab("subscribers")}
            >
              Подписчики <small>{subscriberCount}</small>
            </button>
          )}
        </div>
        {tab === "about" ? (
          <>
            {isChannel ? (
              <div className="channel-about-card">
                <Megaphone size={18} aria-hidden="true" />
                <p>
                  {chat.description ||
                    (ownsChannel
                      ? "Добавьте описание при редактировании канала — оно появится у подписчиков здесь."
                      : "Описание пока не указано. Здесь публикуются сообщения канала.")}
                </p>
              </div>
            ) : (
              <p className="about-description">
                {chat.description ||
                  peer?.bio ||
                  (chat.kind === "saved"
                    ? "Личное пространство для заметок и сохранённых сообщений."
                    : "Начните разговор с первого сообщения.")}
              </p>
            )}
            {chat.kind === "secret" && (
              <div className="field secret-timer">
                Автоудаление после отправки
                <div className="segmented-tabs wrap">
                  {[
                    [0, "Выкл"],
                    [30, "30 сек"],
                    [300, "5 мин"],
                    [3600, "1 час"],
                    [86400, "Сутки"],
                  ].map(([seconds, label]) => (
                    <button
                      type="button"
                      key={seconds}
                      className={
                        (chat.timerSeconds || 0) === seconds ? "selected" : ""
                      }
                      onClick={() => onTimer(Number(seconds))}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>
            )}
            {chat.kind === "secret" && (
              <div className="info-note green">
                <KeyRound size={19} />
                <div>
                  <strong>Ключи устройств собеседника</strong>
                  {(peer?.devices?.length
                    ? peer.devices
                    : peer?.publicKey
                      ? [{ id: "primary", publicKey: peer.publicKey }]
                      : []
                  ).length ? (
                    (peer?.devices?.length
                      ? peer.devices
                      : [{ id: "primary", publicKey: peer!.publicKey! }]
                    ).map((d, i) => (
                      <button
                        key={d.id}
                        className="text-button"
                        onClick={() =>
                          fingerprint(d.publicKey).then((v) =>
                            setCode((c) => ({ ...c, [d.id]: v || "" })),
                          )
                        }
                      >
                        {code[d.id] ||
                          (peer!.devices && peer!.devices.length > 1
                            ? `Отпечаток устройства ${i + 1}`
                            : "Показать отпечаток ключа")}
                      </button>
                    ))
                  ) : (
                    <p>Появится после входа собеседника на своём устройстве.</p>
                  )}
                </div>
              </div>
            )}
            {isChannel && !ownsChannel && (
              <div className="channel-privacy-note">
                <UsersRound size={18} aria-hidden="true" />
                <p>
                  Подписчики не видят друг друга. Список подписчиков доступен
                  только владельцу канала.
                </p>
              </div>
            )}
            {ownsChannel && (
              <button
                type="button"
                className="channel-subscribers-open"
                onClick={() => setTab("subscribers")}
              >
                <UsersRound size={18} aria-hidden="true" />
                <span>
                  <strong>Подписчики</strong>
                  <small>Видны только вам как владельцу канала</small>
                </span>
                <ChevronRight size={16} aria-hidden="true" />
              </button>
            )}
            {!isChannel && (
              <>
            <div className="form-section-heading">
              Участники <span>{members.length}</span>
            </div>
            <div className="people-list">
              {members.map((p) => (
                <button
                  key={p.id}
                  className="person-row"
                  disabled={p.id === data.me.id}
                  onClick={() => onPerson(p)}
                >
                  <Avatar
                    name={p.name}
                    src={p.avatar}
                    online={p.online}
                    size={38}
                  />
                  <span className="row-copy">
                    <strong>
                      {p.name}
                      {p.id === data.me.id ? " (вы)" : ""}
                    </strong>
                    <small>
                      {p.handle ? "@" + p.handle + " · " : ""}
                      {p.online ? "в сети" : "был(а) недавно"}
                    </small>
                  </span>
                  {p.id === chat.owner ? (
                    <span className="role-badge">создатель</span>
                  ) : (
                    <ChevronRight size={14} />
                  )}
                </button>
              ))}
            </div>
              </>
            )}
          </>
        ) : tab === "subscribers" && ownsChannel ? (
          <div className="channel-subscribers">
            <div className="form-section-heading">
              Подписчики <span>{channelSubscribers.length}</span>
            </div>
            <div className="people-list">
              {channelSubscribers.map((p) => (
                <button
                  key={p.id}
                  className="person-row"
                  disabled={p.id === data.me.id}
                  onClick={() => onPerson(p)}
                >
                  <Avatar
                    name={p.name}
                    src={p.avatar}
                    online={p.online}
                    size={38}
                  />
                  <span className="row-copy">
                    <strong>
                      {p.name}
                      {p.id === data.me.id ? " (вы)" : ""}
                    </strong>
                    <small>
                      {p.handle ? "@" + p.handle + " · " : ""}
                      {p.online ? "в сети" : "был(а) недавно"}
                    </small>
                  </span>
                  {p.id === chat.owner ? (
                    <span className="role-badge">создатель</span>
                  ) : (
                    <ChevronRight size={14} />
                  )}
                </button>
              ))}
            </div>
          </div>
        ) : (
          <div className="media-grid">
            {photos.length ? (
              photos.map((m) => (
                <button key={m.id} onClick={() => onPhoto(m)}>
                  <img src={m.media!} alt={m.fileName || "Фото"} />
                </button>
              ))
            ) : (
              <Empty
                icon={ImageIcon}
                title="Пока нет фотографий"
                text="Отправленные в этот чат фотографии появятся здесь."
              />
            )}
          </div>
        )}
      </div>
    </Dialog>
  );
}
