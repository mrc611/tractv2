"use client";
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from "react";
import { createPortal } from "react-dom";
import { ChevronLeft } from "lucide-react";
import { avatarFromCrop } from "@/lib/image";
import { tapHaptic } from "@/lib/haptics";

type View = { x: number; y: number; zoom: number };

// Zoom range of the Telegram crop screen: 1 fits the circle, 4 is a close-up.
const MIN_ZOOM = 1;
const MAX_ZOOM = 4;

/**
 * Full-screen square crop with a circular preview, like Telegram's profile
 * photo editor: drag the picture, pinch or move the slider to zoom, then
 * confirm. The visible part is re-drawn as a 512 px JPEG, so metadata is
 * stripped even though the original was never re-encoded before.
 */
export function AvatarCropper({
  file,
  onCancel,
  onDone,
}: {
  file: File;
  onCancel: () => void;
  onDone: (avatar: string) => void;
}) {
  const url = useMemo(() => URL.createObjectURL(file), [file]),
    [view, setView] = useState<View>({ x: 0, y: 0, zoom: 1 }),
    [natural, setNatural] = useState({ w: 0, h: 0 }),
    [side, setSide] = useState(0),
    [failed, setFailed] = useState(false);
  const imgRef = useRef<HTMLImageElement>(null),
    stageRef = useRef<HTMLDivElement>(null),
    pointers = useRef(new Map<number, { x: number; y: number }>()),
    drag = useRef<{ x: number; y: number; view: View } | null>(null),
    pinch = useRef<{ distance: number; zoom: number } | null>(null);

  useEffect(() => {
    document.documentElement.classList.add("tg-cropping");
    return () => document.documentElement.classList.remove("tg-cropping");
  }, []);
  useEffect(() => () => URL.revokeObjectURL(url), [url]);

  useEffect(() => {
    const measure = () => {
      const stage = stageRef.current;
      if (!stage) return;
      const square = Math.min(stage.clientWidth - 40, stage.clientHeight - 40);
      setSide(Math.max(120, square));
    };
    measure();
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, []);

  const clamp = (next: View): View => {
    const zoom = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, next.zoom));
    if (!natural.w || !side) return { ...next, zoom };
    const base = Math.max(side / natural.w, side / natural.h);
    const scale = base * zoom;
    const maxX = Math.max(0, (natural.w * scale - side) / 2);
    const maxY = Math.max(0, (natural.h * scale - side) / 2);
    return {
      zoom,
      x: Math.min(maxX, Math.max(-maxX, next.x)),
      y: Math.min(maxY, Math.max(-maxY, next.y)),
    };
  };

  const move = (next: Partial<View>) =>
    setView((current) => clamp({ ...current, ...next }));

  const pointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.pointerType === "mouse" && event.button !== 0) return;
    try {
      stageRef.current?.setPointerCapture(event.pointerId);
    } catch {
      /* Synthetic or already released pointers have no capture. */
    }
    pointers.current.set(event.pointerId, {
      x: event.clientX,
      y: event.clientY,
    });
    if (pointers.current.size === 1) {
      drag.current = {
        x: event.clientX,
        y: event.clientY,
        view,
      };
      pinch.current = null;
    } else if (pointers.current.size === 2) {
      const [a, b] = [...pointers.current.values()];
      pinch.current = {
        distance: Math.hypot(a.x - b.x, a.y - b.y) || 1,
        zoom: view.zoom,
      };
      drag.current = null;
    }
  };

  const pointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!pointers.current.has(event.pointerId)) return;
    pointers.current.set(event.pointerId, {
      x: event.clientX,
      y: event.clientY,
    });
    if (pointers.current.size >= 2 && pinch.current) {
      const [a, b] = [...pointers.current.values()];
      const distance = Math.hypot(a.x - b.x, a.y - b.y) || 1;
      move({ zoom: pinch.current.zoom * (distance / pinch.current.distance) });
      return;
    }
    if (drag.current) {
      move({
        x: drag.current.view.x + event.clientX - drag.current.x,
        y: drag.current.view.y + event.clientY - drag.current.y,
      });
    }
  };

  const pointerUp = (event: ReactPointerEvent<HTMLDivElement>) => {
    pointers.current.delete(event.pointerId);
    if (pointers.current.size < 2) pinch.current = null;
    if (pointers.current.size === 0) drag.current = null;
    else if (pointers.current.size === 1) {
      const [rest] = [...pointers.current.values()];
      drag.current = { x: rest.x, y: rest.y, view };
    }
  };

  const done = () => {
    const img = imgRef.current;
    if (!img || !natural.w || !side) return;
    const base = Math.max(side / natural.w, side / natural.h);
    const scale = base * view.zoom;
    const size = Math.min(natural.w, natural.h, side / scale);
    const x = Math.min(
      natural.w - size,
      Math.max(0, natural.w / 2 - view.x / scale - size / 2),
    );
    const y = Math.min(
      natural.h - size,
      Math.max(0, natural.h / 2 - view.y / scale - size / 2),
    );
    tapHaptic();
    onDone(avatarFromCrop(img, { x, y, size }));
  };

  return createPortal(
    <div className="tg-cropper" role="dialog" aria-modal="true" aria-label="Фото профиля">
      <div className="tg-cropper-bar">
        <button type="button" onClick={onCancel} aria-label="Отмена">
          <ChevronLeft size={26} />
        </button>
        <span>Фото профиля</span>
        <button type="button" className="tg-cropper-done" onClick={done} disabled={!natural.w}>
          Готово
        </button>
      </div>
      <div
        ref={stageRef}
        className="tg-cropper-stage"
        onPointerDown={pointerDown}
        onPointerMove={pointerMove}
        onPointerUp={pointerUp}
        onPointerCancel={pointerUp}
        onWheel={(event) => {
          if (!natural.w) return;
          move({ zoom: view.zoom * (1 - event.deltaY / 500) });
        }}
      >
        <div
          className="tg-cropper-frame"
          style={{ width: side || undefined, height: side || undefined }}
        >
          {url && (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              ref={imgRef}
              src={url}
              alt=""
              draggable={false}
              onLoad={(event) => {
                const img = event.currentTarget;
                const stage = stageRef.current;
                setNatural({ w: img.naturalWidth, h: img.naturalHeight });
                setView({ x: 0, y: 0, zoom: 1 });
                if (stage)
                  setSide(
                    Math.max(
                      120,
                      Math.min(stage.clientWidth - 40, stage.clientHeight - 40),
                    ),
                  );
              }}
              onError={() => setFailed(true)}
              style={{
                transform: `translate3d(${view.x}px, ${view.y}px, 0) scale(${view.zoom})`,
              }}
            />
          )}
        </div>
      </div>
      <div className="tg-cropper-footer">
        {failed ? (
          <span className="tg-cropper-hint">Этот формат не открывается в браузере</span>
        ) : (
          <>
            <input
              className="tg-cropper-zoom"
              type="range"
              min={MIN_ZOOM}
              max={MAX_ZOOM}
              step={0.01}
              value={view.zoom}
              aria-label="Масштаб"
              onChange={(event) => move({ zoom: Number(event.target.value) })}
            />
            <span className="tg-cropper-hint">Переместите и отмасштабируйте фото</span>
          </>
        )}
      </div>
    </div>,
    document.body,
  );
}
