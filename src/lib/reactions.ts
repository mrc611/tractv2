// Keep the Unicode keys stable: they're stored with messages and synced as-is.
// `code` is the Telemoji animated file token (animated/U+<code>_1.tgs in
// public/animated-emoji/v1, parsed by scripts/import-animated-assets.mjs).
export const REACTIONS = [
  { emoji: "👍", label: "Нравится", code: "1F44D" },
  { emoji: "❤️", label: "Сердце", code: "2764" },
  { emoji: "🔥", label: "Огонь", code: "1F525" },
  { emoji: "😂", label: "Смешно", code: "1F602" },
  { emoji: "🎉", label: "Поздравляю", code: "1F389" },
  { emoji: "😍", label: "В восторге", code: "1F60D" },
  { emoji: "👏", label: "Аплодисменты", code: "1F44F" },
  { emoji: "😮", label: "Удивление", code: "1F62E" },
  { emoji: "😢", label: "Грустно", code: "1F622" },
  { emoji: "🙏", label: "Спасибо", code: "1F64F" },
  { emoji: "💯", label: "Сто процентов", code: "1F4AF" },
  { emoji: "🤝", label: "Договорились", code: "1F91D" },
  { emoji: "😎", label: "Круто", code: "1F60E" },
  { emoji: "✨", label: "Искры", code: "2728" },
  { emoji: "🤔", label: "Задумался", code: "1F914" },
  { emoji: "🥳", label: "Празднуем", code: "1F973" },
  { emoji: "🫶", label: "С любовью", code: "1FAF6" },
] as const;

export type Reaction = (typeof REACTIONS)[number];
export const QUICK_REACTIONS = REACTIONS.slice(0, 5);
export const MORE_REACTIONS = REACTIONS.slice(5);

const byEmoji = new Map<string, Reaction>(REACTIONS.map((item) => [item.emoji, item]));
export const getReaction = (emoji: string) => byEmoji.get(emoji);
