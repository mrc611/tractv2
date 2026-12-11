"use client";

import {
  Children,
  cloneElement,
  isValidElement,
  useEffect,
  useState,
  type ReactElement,
  type ReactNode,
} from "react";
import { AnimatedEmoji } from "@/components/AnimatedEmoji";
import {
  animatedSrc,
  emojiToken,
  loadAnimatedManifest,
  type AnimatedEmojiItem,
} from "@/lib/animated-emoji";

// Inline animated emoji for message text (Telegram-style): graphemes that
// have an animated variant in the parsed catalog play looped at their
// native 60 fps right in the text; a message that is a single animated
// emoji renders big instead of as plain text. The catalog map loads once
// per session from the cached manifest and only when a message actually
// contains pictographic characters.

export type AnimatedEmojiMap = Map<string, AnimatedEmojiItem>;

let mapPromise: Promise<AnimatedEmojiMap> | null = null;
const loadMap = () => {
  mapPromise ??= loadAnimatedManifest().then((manifest) => {
    const map: AnimatedEmojiMap = new Map();
    for (const item of manifest.items)
      if (item.type === "animated" && item.variant === 1 && item.code)
        map.set(item.code, item);
    return map;
  });
  return mapPromise;
};

export function useAnimatedEmojiMap(enabled: boolean) {
  const [map, setMap] = useState<AnimatedEmojiMap | null>(null);
  useEffect(() => {
    if (!enabled || map) return;
    let cancelled = false;
    loadMap()
      .then((loaded) => {
        if (!cancelled) setMap(loaded);
      })
      .catch(() => {
        /* Text keeps rendering as plain unicode emoji. */
      });
    return () => {
      cancelled = true;
    };
  }, [enabled, map]);
  return map;
}

const isJoiner = (cp: number) =>
  cp === 0x200d || // ZWJ joins the next code point into this grapheme
  (cp >= 0xfe00 && cp <= 0xfe0f) || // variation selectors (incl. VS16)
  (cp >= 0x1f3fb && cp <= 0x1f3ff) || // skin-tone modifiers
  cp === 0x20e3 || // keycap enclosing mark
  (cp >= 0xe0020 && cp <= 0xe007f) || // tag characters (subdivision flags)
  (cp >= 0x0300 && cp <= 0x036f); // combining marks

export function graphemes(text: string): string[] {
  const Segmenter = (
    Intl as unknown as {
      Segmenter?: typeof Intl.Segmenter;
    }
  ).Segmenter;
  if (Segmenter) {
    try {
      return [...new Segmenter(undefined, { granularity: "grapheme" }).segment(text)].map(
        (part) => part.segment,
      );
    } catch {
      /* fall through to the manual splitter */
    }
  }
  const out: string[] = [];
  let regionalOpen = false;
  for (const ch of text) {
    const cp = ch.codePointAt(0)!;
    const regional = cp >= 0x1f1e6 && cp <= 0x1f1ff;
    const prev = out[out.length - 1];
    if (
      prev !== undefined &&
      (isJoiner(cp) || prev.endsWith("\u200d") || (regional && regionalOpen))
    ) {
      out[out.length - 1] = prev + ch;
      regionalOpen = regional ? false : regionalOpen;
    } else {
      out.push(ch);
      regionalOpen = regional;
    }
  }
  return out;
}

/** The animated item for a message that is exactly one animated emoji. */
export function singleAnimatedEmoji(
  text: string,
  map: AnimatedEmojiMap | null,
): AnimatedEmojiItem | null {
  if (!map) return null;
  const parts = graphemes(text.trim());
  if (parts.length !== 1) return null;
  return map.get(emojiToken(parts[0])) ?? null;
}

const SKIP_TYPES = new Set(["code", "pre", "a"]);

function transformString(
  text: string,
  map: AnimatedEmojiMap,
  prefix: string,
): ReactNode[] {
  const nodes: ReactNode[] = [];
  graphemes(text).forEach((grapheme, index) => {
    const item = /\p{Extended_Pictographic}/u.test(grapheme)
      ? map.get(emojiToken(grapheme))
      : undefined;
    if (item) {
      nodes.push(
        <AnimatedEmoji
          key={`${prefix}-${index}`}
          src={animatedSrc(item)}
          size={20}
          fallback={grapheme}
          className="inline-animated-emoji"
        />,
      );
    } else {
      nodes.push(grapheme);
    }
  });
  return nodes;
}

function transformNode(node: ReactNode, map: AnimatedEmojiMap, prefix: string): ReactNode {
  if (typeof node === "string")
    return transformString(node, map, prefix);
  if (Array.isArray(node))
    return node.map((child, index) =>
      transformNode(child, map, `${prefix}-${index}`),
    );
  if (isValidElement(node)) {
    const element = node as ReactElement<{ children?: ReactNode }>;
    const type = element.type;
    if (typeof type === "string" && SKIP_TYPES.has(type)) return node;
    // Spoiler content stays unanimated until revealed.
    if (
      typeof type === "function" &&
      (type as { name?: string }).name === "Spoiler"
    )
      return node;
    return cloneElement(element, {}, transformNode(element.props.children, map, prefix));
  }
  return node;
}

export function InlineAnimatedEmojiText({
  map,
  children,
}: {
  map: AnimatedEmojiMap | null;
  children: ReactNode;
}) {
  if (!map) return <>{children}</>;
  return (
    <>
      {Children.map(children, (child, index) =>
        transformNode(child, map, `ie${index}`),
      )}
    </>
  );
}
