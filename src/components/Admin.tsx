"use client";
import { useState } from "react";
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
} from "lucide-react";
import type { Snapshot, Person, Action } from "@/lib/types";
import { Avatar, Dialog, SearchBox, IconButton, FormError, Empty } from "./ui";
import { PhoneInput } from "./PhoneInput";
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
    [phone, setPhone] = useState(""),
    [password, setPassword] = useState(""),
    [role, setRole] = useState("user"),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  const admin = data.me.role === "admin",
    people = data.people.filter(
      (p) =>
        p.workspaceMember !== false &&
        p.name.toLowerCase().includes(search.toLowerCase()),
    );
  const open = (p: Person | null) => {
    setSelected(p);
    setName(p?.name || "");
    setPhone(p?.phone || "");
    setRole(p?.role || "user");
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
        { id: selected?.id, name, phone, password, role },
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
        mode === "list"
          ? "Управление"
          : mode === "add"
            ? "Новый пользователь"
            : mode === "delete"
              ? "Удалить пользователя?"
              : "Редактирование профиля"
      }
      kicker="КОНСОЛЬ ПРОСТРАНСТВА"
      onClose={onClose}
      wide={mode === "list"}
    >
      <div className="dialog-body">
        {mode === "list" ? (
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
            <div className="admin-toolbar">
              <SearchBox
                value={search}
                onChange={setSearch}
                placeholder="Найти пользователя"
              />
              {admin && (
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
                      <small>{p.phone || "Номер не указан"}</small>
                    </div>
                  </div>
                  <span
                    className={
                      "role-badge " + (p.role === "admin" ? "blue" : "")
                    }
                  >
                    {p.role === "admin" ? "Админ" : "Участник"}
                  </span>
                  <div className="row-actions">
                    {admin && p.id !== data.me.id ? (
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
              {admin
                ? "Управление пользователями вашего пространства"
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
                  Номер телефона
                  <PhoneInput
                    required={mode === "add"}
                    value={phone}
                    onChange={setPhone}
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
