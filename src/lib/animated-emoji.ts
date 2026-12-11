import { withBase } from "@/lib/base";

// Catalogs parsed from GitHub by scripts/import-animated-assets.mjs:
// every Telegram animated emoji (.tgs = gzipped Lottie JSON, authored at
// 60 fps) plus the built-in sticker pack. Manifests are fetched lazily the
// first time a picker opens, never on the initial app load.
export type AnimatedEmojiItem = {
  emoji: string;
  type: string;
  code: string | null;
  variant: number | null;
  face: number | null;
  name: string | null;
  // Path relative to /animated-emoji/v1/, e.g. "animated/U+1F525_1.tgs".
  file: string;
  fps: number;
  frames: number;
  width: number;
  height: number;
};

export type AnimatedManifest = {
  version: number;
  source: { repo: string; commit: string };
  counts: Record<string, number>;
  items: AnimatedEmojiItem[];
};

export type StickerItem = {
  id: string;
  name: string;
  // Path relative to the app root, e.g. "stickers/claude-code/v1/01_idle.tgs".
  file: string;
  fps: number;
  frames: number;
  width: number;
  height: number;
};

export type StickerManifest = {
  version: number;
  source: { repo: string; commit: string; license?: string };
  items: StickerItem[];
};

const fetchJson = async <T>(path: string): Promise<T> => {
  const response = await fetch(withBase(path), { credentials: "same-origin" });
  if (!response.ok) throw new Error(`Не удалось загрузить каталог: ${response.status}`);
  return (await response.json()) as T;
};

let animatedPromise: Promise<AnimatedManifest> | null = null;
export const loadAnimatedManifest = () =>
  (animatedPromise ??= fetchJson<AnimatedManifest>(
    "/animated-emoji/v1/manifest.json",
  ));

let stickerPromise: Promise<StickerManifest> | null = null;
export const loadStickerManifest = () =>
  (stickerPromise ??= fetchJson<StickerManifest>(
    "/stickers/claude-code/v1/manifest.json",
  ));

export const animatedSrc = (item: Pick<AnimatedEmojiItem, "file">) =>
  `/animated-emoji/v1/${item.file}`;

// "🔥" → "U+1F525", "❤️" → "U+2764" (variation selectors dropped), matching
// the emoji_code tokens used in upstream file names.
export const emojiToken = (emoji: string) =>
  [...emoji]
    .filter((ch) => ch.codePointAt(0) !== 0xfe0f)
    .map((ch) => `U+${ch.codePointAt(0)!.toString(16).toUpperCase().padStart(4, "0")}`)
    .join("_");

// Category order/labels for the picker tabs (upstream type keys).
export const ANIMATED_CATEGORIES: [string, string][] = [
  ["animated", "Эмодзи"],
  ["reactions", "Реакции"],
  ["flags", "Флаги"],
  ["topic_icons", "Иконки топиков"],
  ["dice", "Кубики"],
  ["status", "Статусы"],
  ["generic_anim", "Анимации"],
  ["premium_gifts", "Подарки"],
];
