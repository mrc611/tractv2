"use client";

import { useEffect, useMemo, useState } from "react";
import { AnimatedEmoji } from "@/components/AnimatedEmoji";
import {
  ANIMATED_CATEGORIES,
  animatedSrc,
  loadAnimatedManifest,
  loadStickerManifest,
  type AnimatedManifest,
  type StickerManifest,
} from "@/lib/animated-emoji";

const COMMON_EMOJI = [
  "😊", "❤️", "👍", "🔥", "🙌", "😍", "🎉", "🏔️", "🌿", "👋", "✨",
  "📸", "🤍", "👌", "🚀", "☕", "😂", "🤔", "💙", "🎒", "🥳", "🌄",
  "🫶", "💯",
];

// Emoji/sticker popover for the composer. The catalogs (1181 animated
// emojis + the sticker pack, parsed from GitHub) load lazily on first open;
// each cell's animation only downloads/plays when scrolled into view.
// Tapping an emoji inserts its unicode character into the draft (as before);
// tapping a sticker sends it as a sticker message.
export function AnimatedEmojiPicker({
  onInsert,
  onSendSticker,
}: {
  onInsert: (emoji: string) => void;
  onSendSticker: (file: string) => void;
}) {
  const [tab, setTab] = useState<"emoji" | "stickers">("emoji");
  const [category, setCategory] = useState("animated");
  const [query, setQuery] = useState("");
  const [animated, setAnimated] = useState<AnimatedManifest | null>(null);
  const [stickers, setStickers] = useState<StickerManifest | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const [emojiCatalog, stickerCatalog] = await Promise.all([
          loadAnimatedManifest(),
          loadStickerManifest(),
        ]);
        if (cancelled) return;
        setAnimated(emojiCatalog);
        setStickers(stickerCatalog);
      } catch {
        if (!cancelled) setFailed(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const needle = query.trim().toLowerCase();
  const emojiItems = useMemo(() => {
    if (!animated) return [];
    return animated.items.filter((item) => {
      if (!needle && item.type !== category) return false;
      if (!needle) return true;
      return (
        item.emoji.includes(query.trim()) ||
        (item.code || "").toLowerCase().includes(needle) ||
        (item.name || "").toLowerCase().includes(needle) ||
        item.file.toLowerCase().includes(needle)
      );
    });
  }, [animated, category, needle, query]);

  const stickerItems = useMemo(() => {
    if (!stickers) return [];
    if (!needle) return stickers.items;
    return stickers.items.filter(
      (item) =>
        item.name.toLowerCase().includes(needle) ||
        item.id.toLowerCase().includes(needle),
    );
  }, [stickers, needle]);

  if (failed) {
    return (
      <div className="animated-picker" aria-label="Эмодзи">
        <div className="animated-picker-grid">
          {COMMON_EMOJI.map((e) => (
            <button
              type="button"
              key={e}
              aria-label={`Эмодзи ${e}`}
              onClick={() => onInsert(e)}
            >
              {e}
            </button>
          ))}
        </div>
      </div>
    );
  }

  return (
    <div className="animated-picker" aria-label="Эмодзи и стикеры">
      <div className="animated-picker-tabs" role="tablist" aria-label="Тип">
        <button
          type="button"
          role="tab"
          aria-selected={tab === "emoji"}
          className={tab === "emoji" ? "active" : ""}
          onClick={() => setTab("emoji")}
        >
          Эмодзи
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === "stickers"}
          className={tab === "stickers" ? "active" : ""}
          onClick={() => setTab("stickers")}
        >
          Стикеры
        </button>
        <input
          type="search"
          value={query}
          placeholder="Поиск: эмодзи, 1F525, United…"
          aria-label="Поиск по эмодзи и стикерам"
          onChange={(event) => setQuery(event.target.value)}
        />
      </div>
      {tab === "emoji" ? (
        <>
          <div className="animated-picker-cats" role="tablist" aria-label="Категории эмодзи">
            {ANIMATED_CATEGORIES.map(([key, label]) => (
              <button
                type="button"
                role="tab"
                aria-selected={category === key && !needle}
                className={category === key && !needle ? "active" : ""}
                key={key}
                onClick={() => {
                  setCategory(key);
                  setQuery("");
                }}
              >
                {label}
              </button>
            ))}
          </div>
          <div className="animated-picker-grid">
            {emojiItems.map((item) => (
              <button
                type="button"
                key={`${item.file}-${item.emoji}`}
                aria-label={`Эмодзи ${item.emoji}${item.name ? ` ${item.name}` : ""}`}
                title={item.code || item.emoji}
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => onInsert(item.emoji)}
              >
                <AnimatedEmoji
                  src={animatedSrc(item)}
                  size={34}
                  fallback={item.emoji}
                />
              </button>
            ))}
            {animated && emojiItems.length === 0 && (
              <div className="animated-picker-empty">Ничего не нашлось</div>
            )}
          </div>
        </>
      ) : (
        <div className="animated-picker-grid stickers">
          {stickerItems.map((item) => (
            <button
              type="button"
              key={item.id}
              aria-label={`Стикер ${item.name}`}
              title={item.name}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => onSendSticker(item.file)}
            >
              <AnimatedEmoji src={`/${item.file}`} size={58} fallback="🎨" />
              <span>{item.name}</span>
            </button>
          ))}
          {stickers && stickerItems.length === 0 && (
            <div className="animated-picker-empty">Ничего не нашлось</div>
          )}
        </div>
      )}
      <div className="animated-picker-note">
        {animated
          ? `${animated.items.length} анимированных эмодзи · 60 fps · без повтора-стопов`
          : "Загрузка анимаций…"}
      </div>
    </div>
  );
}
