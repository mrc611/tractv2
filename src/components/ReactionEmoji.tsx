"use client";

import { useState } from "react";
import { withBase } from "@/lib/base";
import type { Reaction } from "@/lib/reactions";

export function ReactionEmoji({
  emoji,
  reaction,
  size,
  play = false,
}: {
  emoji: string;
  reaction?: Reaction;
  size: number;
  play?: boolean;
}) {
  const [loaded, setLoaded] = useState(false);
  const [failed, setFailed] = useState<"animation" | "poster" | null>(null);
  const base = reaction ? withBase(`/reactions/v1/${reaction.asset}`) : null;
  const useImage = base && failed !== "poster";

  return (
    <span className="reaction-emoji" style={{ width: size, height: size }} aria-hidden="true">
      {(!loaded || !useImage) && <span>{emoji}</span>}
      {useImage && (
        <picture>
          {play && !failed && (
            <source media="(prefers-reduced-motion: no-preference)" srcSet={`${base}.webp`} />
          )}
          {/* Use the native picture sources so WebP frames are served unchanged. */}
          <img
            alt=""
            src={`${base}-static.webp`}
            width={size}
            height={size}
            loading={size > 24 ? "eager" : "lazy"}
            draggable={false}
            style={{ visibility: loaded ? undefined : "hidden" }}
            onLoad={() => setLoaded(true)}
            onError={(event) => {
              setLoaded(false);
              setFailed(event.currentTarget.currentSrc.endsWith(`${base}.webp`) ? "animation" : "poster");
            }}
          />
        </picture>
      )}
    </span>
  );
}
