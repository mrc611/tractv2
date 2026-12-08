// Keep the Unicode keys stable: they're stored with messages and synced as-is.
export const REACTIONS = [
  { emoji: "👍", label: "Нравится", asset: "thumbs-up" },
  { emoji: "❤️", label: "Сердце", asset: "heart" },
  { emoji: "🔥", label: "Огонь", asset: "fire" },
  { emoji: "😂", label: "Смешно", asset: "laugh" },
  { emoji: "🎉", label: "Поздравляю", asset: "party" },
  { emoji: "😍", label: "В восторге", asset: "heart-eyes" },
  { emoji: "👏", label: "Аплодисменты", asset: "clap" },
  { emoji: "😮", label: "Удивление", asset: "surprise" },
  { emoji: "😢", label: "Грустно", asset: "sad" },
  { emoji: "🙏", label: "Спасибо", asset: "pray" },
  { emoji: "💯", label: "Сто процентов", asset: "hundred" },
  { emoji: "🤝", label: "Договорились", asset: "handshake" },
  { emoji: "😎", label: "Круто", asset: "cool" },
  { emoji: "✨", label: "Искры", asset: "sparkles" },
  { emoji: "🤔", label: "Задумался", asset: "thinking" },
  { emoji: "🥳", label: "Празднуем", asset: "celebrate" },
  { emoji: "🫶", label: "С любовью", asset: "heart-hands" },
] as const;

export type Reaction = (typeof REACTIONS)[number];
export const QUICK_REACTIONS = REACTIONS.slice(0, 5);
export const MORE_REACTIONS = REACTIONS.slice(5);

const byEmoji = new Map<string, Reaction>(REACTIONS.map((item) => [item.emoji, item]));
export const getReaction = (emoji: string) => byEmoji.get(emoji);
