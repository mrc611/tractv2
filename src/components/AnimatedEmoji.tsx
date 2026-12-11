"use client";

import { useEffect, useRef, useState } from "react";
import { withBase } from "@/lib/base";

// Plays a Telegram .tgs animation (gzipped Lottie JSON): the source files
// are authored at 60 fps and played with loop:true, so they cycle
// endlessly at their native frame rate. The animation data is fetched only
// once the element scrolls into view (pickers hold ~1200 items) and paused
// while off-screen; the parsed text is cached per source for reuse.
type LottieAnimation = {
  play: () => void;
  pause: () => void;
  destroy: () => void;
  goToFrame: (frame: number, play?: boolean) => void;
  setSpeed: (speed: number) => void;
};

const textCache = new Map<string, Promise<string>>();
const loadTgsText = (src: string): Promise<string> => {
  const cached = textCache.get(src);
  if (cached) return cached;
  const promise = (async () => {
    const response = await fetch(withBase(src), {
      credentials: "same-origin",
    });
    if (!response.ok) throw new Error(`tgs ${response.status}`);
    const buffer = await response.arrayBuffer();
    const Decompression =
      (
        globalThis as {
          DecompressionStream?: typeof CompressionStream;
        }
      ).DecompressionStream;
    if (Decompression) {
      const stream = new Blob([buffer])
        .stream()
        .pipeThrough(new Decompression("gzip"));
      return await new Response(stream).text();
    }
    const { ungzip } = await import("pako");
    return new TextDecoder().decode(ungzip(new Uint8Array(buffer)));
  })();
  textCache.set(src, promise);
  promise.catch(() => textCache.delete(src));
  return promise;
};

export function AnimatedEmoji({
  src,
  size,
  fallback = "",
  className,
}: {
  // App-relative .tgs path, e.g. "/animated-emoji/v1/animated/U+1F525_1.tgs".
  src: string;
  size: number;
  fallback?: string;
  className?: string;
}) {
  // Lottie owns the inner container's DOM; React owns the fallback span
  // next to it, so a failed load never leaves a hole where the emoji was.
  const hostRef = useRef<HTMLSpanElement>(null);
  const animRef = useRef<LottieAnimation | null>(null);
  const [visible, setVisible] = useState(false);
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const el = hostRef.current;
    if (!el) return;
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) setVisible(entry.isIntersecting);
      },
      { threshold: 0.01 },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!visible || failed) return;
    let cancelled = false;
    let created: LottieAnimation | null = null;
    void (async () => {
      try {
        const text = await loadTgsText(src);
        if (cancelled || !hostRef.current) return;
        const data = JSON.parse(text) as Record<string, unknown>;
        const mod = (await import("lottie-web")) as unknown as {
          default?: unknown;
        };
        const lottie = (mod.default ?? mod) as {
          loadAnimation: (config: Record<string, unknown>) => LottieAnimation;
        };
        if (cancelled || !hostRef.current) return;
        hostRef.current.replaceChildren();
        created = lottie.loadAnimation({
          container: hostRef.current,
          renderer: "canvas",
          loop: true,
          autoplay: false,
          animationData: data,
          rendererSettings: { preserveAspectRatio: "xMidYMid meet" },
        });
        animRef.current = created;
        created.setSpeed(1);
        setReady(true);
        // Draw the first frame and stay paused: the effect below starts the
        // animation once the cell is on screen.
        created.goToFrame(0, true);
      } catch (error) {
        console.error("AnimatedEmoji: failed to play", src, error);
        if (!cancelled) setFailed(true);
      }
    })();
    return () => {
      cancelled = true;
      created?.destroy();
      if (animRef.current === created) animRef.current = null;
    };
  }, [visible, src, failed]);

  // Everything on screen plays; only cells outside the visible area of the
  // picker or chat stay on their first frame.
  useEffect(() => {
    const anim = animRef.current;
    if (!anim || !ready || failed) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    if (visible) anim.play();
    else anim.pause();
  }, [visible, ready, failed]);

  return (
    <span
      className={`animated-emoji${className ? ` ${className}` : ""}`}
      style={{ width: size, height: size, fontSize: Math.round(size * 0.72) }}
      aria-hidden="true"
    >
      <span
        ref={hostRef}
        className="animated-emoji-host"
        style={{ width: size, height: size }}
      />
      {(!ready || failed) && (
        <span className="animated-emoji-fallback">{fallback}</span>
      )}
    </span>
  );
}
