// "Что нового" shown once after an update. Add a new entry on top for every
// user-visible release; the id only has to be unique and never reused.
export type ChangelogEntry = {
  id: string;
  title: string;
  date: string;
  items: { icon: "vibrate" | "badge" | "sparkles" | "bell" | "keyboard" | "menu"; title: string; text: string }[];
};

export const CHANGELOG: ChangelogEntry[] = [
  {
    id: "2026-12-ios-native-1",
    title: "Tract стал ближе к iPhone",
    date: "Декабрь 2026",
    items: [
      {
        icon: "vibrate",
        title: "Тактильный отклик",
        text: "Долгое нажатие на сообщение и звонки теперь отзываются лёгкой вибрацией — и на iPhone тоже.",
      },
      {
        icon: "badge",
        title: "Счётчик на иконке",
        text: "Число непрочитанных видно прямо на значке Tract на экране «Домой». Нужны включённые уведомления.",
      },
      {
        icon: "keyboard",
        title: "Клавиатура как в iOS",
        text: "Поле ввода прилегает к клавиатуре, экран больше не прыгает и не приближается при наборе.",
      },
      {
        icon: "sparkles",
        title: "Новая заставка и иконки",
        text: "Анимированный запуск и скруглённые в стиле iOS иконки по всему приложению.",
      },
      {
        icon: "menu",
        title: "Новое меню сообщения",
        text: "Зажмите сообщение: реакции, само сообщение и действия теперь собраны рядом, как в iOS.",
      },
    ],
  },
];
