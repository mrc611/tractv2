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
    id: "2026-12-id-login-rich-posts",
    title: "Вход по @ID и богатые посты",
    date: "Декабрь 2026",
    items: [
      {
        icon: "bell",
        title: "Авторизация по ID и паролю",
        text: "При входе Tract покажет ваш @ID. Номер телефона больше не нужен, а пароль остался прежним.",
      },
      {
        icon: "sparkles",
        title: "Rich text в каналах",
        text: "Создатель канала может оформлять публикации: заголовки, жирный и курсив, списки, цитаты, код, скрытый текст и ссылки.",
      },
    ],
  },
  {
    id: "2026-12-signal-reactions",
    title: "Новый облик Tract",
    date: "Декабрь 2026",
    items: [
      {
        icon: "sparkles",
        title: "Больше контраста",
        text: "Цвета чатов, подписи и состояния обновлены: читать сообщения стало проще.",
      },
      {
        icon: "menu",
        title: "Живые реакции",
        text: "Нажмите значок реакции рядом с сообщением или зажмите сообщение. Стрелка открывает весь набор Telemoji.",
      },
    ],
  },
  {
    id: "2026-12-ios-native-2",
    title: "Фото с iPhone и отклик на касания",
    date: "Декабрь 2026",
    items: [
      {
        icon: "sparkles",
        title: "Любые фото с камеры",
        text: "Снимки HEIC и большие фото больше не отклоняются: Tract сам уменьшает их до отличного качества и отправляет как фото.",
      },
      {
        icon: "vibrate",
        title: "Отклик при зажатии",
        text: "Зажмите чат, кнопку или аватар — почувствуете лёгкий отклик, как в приложениях iOS.",
      },
    ],
  },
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
