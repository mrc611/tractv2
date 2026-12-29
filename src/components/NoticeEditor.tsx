"use client";
import { useEffect, useState } from "react";
import { Bell, CalendarClock, Eye, Plus, Trash2 } from "lucide-react";
import type { ChangelogEntry } from "@/lib/changelog";
import { api } from "@/lib/types";
import { NoticeSheet } from "./WhatsNew";

type Entry = Omit<ChangelogEntry, "date"> & { publishAt: string | null };
const icons = {
  sparkles: "Новое",
  bell: "Уведомления",
  menu: "Чаты",
  vibrate: "Вибрация",
  keyboard: "Клавиатура",
  badge: "Значок",
};
const blank = (): Entry => ({
  id: "",
  title: "",
  publishAt: null,
  items: [{ icon: "sparkles", title: "", text: "" }],
});
function local(iso: string | null) {
  if (!iso) return "";
  const d = new Date(iso);
  return new Date(+d - d.getTimezoneOffset() * 60000)
    .toISOString()
    .slice(0, 16);
}
export function NoticeEditor() {
  const [list, setList] = useState<Entry[]>([]),
    [entry, set] = useState(blank),
    [busy, busySet] = useState(false),
    [hint, say] = useState(""),
    [preview, show] = useState("");
  useEffect(() => {
    let active = true;
    api<{ notices: Entry[] }>("notice-list")
      .then((r) => {
        if (active) setList(r.notices);
      })
      .catch((e) => say(e.message));
    return () => {
      active = false;
    };
  }, []);
  function patch(i: number, p: Partial<Entry["items"][number]>) {
    set({
      ...entry,
      items: entry.items.map((item, j) => (i === j ? { ...item, ...p } : item)),
    });
  }
  const valid =
    entry.title.trim() &&
    entry.items.every((x) => x.title.trim() && x.text.trim());
  async function save(publishAt: string | null) {
    if (busy || !valid) return;
    busySet(true);
    say("");
    try {
      const saved = await api<Entry>("notice-save", { ...entry, publishAt });
      set(saved);
      setList((all) => [saved, ...all.filter((x) => x.id !== saved.id)]);
      say(
        publishAt
          ? "Показ с " + new Date(publishAt).toLocaleString("ru")
          : "Черновик сохранён. Пользователи его не видят.",
      );
    } catch (e) {
      say((e as Error).message);
    } finally {
      busySet(false);
    }
  }
  const current = list.find((x) => x.id === entry.id);
  return (
    <section className="notice-editor form-stack">
      <label className="field">
        Объявления
        <select
          value={entry.id}
          onChange={(e) => {
            set(list.find((x) => x.id === e.target.value) ?? blank());
            say("");
          }}
        >
          <option value="">Новое объявление</option>
          {list.map((x) => (
            <option key={x.id} value={x.id}>
              {x.publishAt
                ? new Date(x.publishAt).toLocaleString("ru")
                : "Черновик"}{" "}
              · {x.title}
            </option>
          ))}
        </select>
      </label>
      <label className="field">
        Заголовок
        <input
          maxLength={90}
          placeholder="Что нового в Tract"
          value={entry.title}
          onChange={(e) => set({ ...entry, title: e.target.value })}
        />
      </label>
      {entry.items.map((item, i) => (
        <fieldset key={i}>
          <legend>Пункт {i + 1}</legend>
          <div className="notice-row">
            <select
              aria-label="Значок"
              value={item.icon}
              onChange={(e) =>
                patch(i, { icon: e.target.value as typeof item.icon })
              }
            >
              {Object.entries(icons).map(([v, l]) => (
                <option key={v} value={v}>
                  {l}
                </option>
              ))}
            </select>
            <input
              aria-label="Название пункта"
              maxLength={80}
              placeholder="Что изменилось"
              value={item.title}
              onChange={(e) => patch(i, { title: e.target.value })}
            />
            {entry.items.length > 1 && (
              <button
                type="button"
                aria-label="Убрать пункт"
                onClick={() =>
                  set({
                    ...entry,
                    items: entry.items.filter((_, j) => i !== j),
                  })
                }
              >
                <Trash2 size={16} />
              </button>
            )}
          </div>
          <textarea
            aria-label="Описание"
            rows={3}
            maxLength={400}
            placeholder="Расскажите, как это работает"
            value={item.text}
            onChange={(e) => patch(i, { text: e.target.value })}
          />
        </fieldset>
      ))}
      <div className="notice-row">
        {entry.items.length < 6 && (
          <button
            type="button"
            onClick={() =>
              set({ ...entry, items: [...entry.items, ...blank().items] })
            }
          >
            <Plus size={16} />
            Пункт
          </button>
        )}
        <button type="button" disabled={!valid} onClick={() => show(new Date().toISOString())}>
          <Eye size={16} />
          Предпросмотр
        </button>
      </div>
      <label className="field">
        Начало показа · местное время
        <input
          type="datetime-local"
          value={local(entry.publishAt)}
          onChange={(e) =>
            set({
              ...entry,
              publishAt: e.target.value
                ? new Date(e.target.value).toISOString()
                : null,
            })
          }
        />
      </label>
      <small>
        Показывается самое новое опубликованное объявление один раз на
        устройстве. Правка не повторяет показ.
      </small>
      <div className="notice-row">
        <button
          type="button"
          disabled={!valid || busy}
          onClick={() => void save(null)}
        >
          {current?.publishAt ? "Снять с показа" : "Сохранить черновик"}
        </button>
        <button
          className="primary"
          type="button"
          disabled={!valid || busy}
          onClick={() => void save(entry.publishAt || new Date().toISOString())}
        >
          {entry.publishAt ? <CalendarClock size={16} /> : <Bell size={16} />}
          {entry.publishAt
            ? current?.publishAt === entry.publishAt
              ? "Обновить"
              : "Запланировать"
            : "Показать сейчас"}
        </button>
      </div>
      {hint && <p role="status">{hint}</p>}
      {preview && (
        <NoticeSheet
          entry={{
            ...entry,
            date: new Date(entry.publishAt ?? preview).toLocaleDateString(
              "ru",
            ),
          }}
          onDismiss={() => show("")}
        />
      )}
    </section>
  );
}
