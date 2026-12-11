"use client";

import { AnimatedEmoji } from "@/components/AnimatedEmoji";
import type { Reaction } from "@/lib/reactions";

// Reactions are the Telegram animated emoji files (60 fps .tgs from the
// parsed Telemoji catalog) played looped endlessly while on screen. The
// unicode char stays as the fallback until the animation data arrives.
export function ReactionEmoji({
  emoji,
  reaction,
  size,
}: {
  emoji: string;
  reaction?: Reaction;
  size: number;
  // Kept for API compatibility: animations now always loop when visible.
  play?: boolean;
}) {
  return (
    <span
      className="reaction-emoji"
      style={{ width: size, height: size }}
      aria-hidden="true"
    >
      {reaction ? (
        <AnimatedEmoji
          src={`/animated-emoji/v1/animated/U+${reaction.code}_1.tgs`}
          size={size}
          fallback={emoji}
        />
      ) : (
        emoji
      )}
    </span>
  );
}
