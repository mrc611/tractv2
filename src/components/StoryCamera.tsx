"use client";
import { useEffect, useRef, useState } from "react";
import {
  ArrowUp,
  CameraOff,
  Images,
  RefreshCw,
  RotateCcw,
  SwitchCamera,
  X,
  Zap,
  ZapOff,
} from "lucide-react";
import { withBase } from "@/lib/base";
import type { Person } from "@/lib/types";
import { Avatar } from "./ui";

// Telegram-style story camera: fullscreen preview, photo mode by default,
// swipe (or tap) between ЭФИР / ВИДЕО / ФОТО. Photo captures and up to
// 60-second video recordings publish through the existing story-create
// action; live broadcasting needs server WebRTC fan-out and lands later —
// the ЭФИР mode is already here so the gesture layout will not change.
const MODES = ["live", "video", "photo"] as const;
type Mode = (typeof MODES)[number];
const MODE_LABELS: Record<Mode, string> = {
  live: "ЭФИР",
  video: "ВИДЕО",
  photo: "ФОТО",
};
const PERIODS = [6, 12, 24] as const;
const MAX_VIDEO_SECONDS = 60;
const MAX_VIDEO_BYTES = 25000000;

type Captured =
  | { kind: "photo"; dataUrl: string }
  | { kind: "video"; blob: Blob; url: string; duration: number };

function recorderMime(): string | undefined {
  if (typeof MediaRecorder === "undefined") return undefined;
  return [
    "video/mp4",
    "video/webm;codecs=vp9,opus",
    "video/webm;codecs=vp8,opus",
    "video/webm",
  ].find((m) => MediaRecorder.isTypeSupported(m));
}

function probeVideoDuration(file: Blob): Promise<number> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const video = document.createElement("video");
    video.preload = "metadata";
    video.onloadedmetadata = () => {
      const duration = video.duration;
      URL.revokeObjectURL(url);
      resolve(Number.isFinite(duration) ? duration : 0);
    };
    video.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("bad video"));
    };
    video.src = url;
  });
}

function uploadStory(form: FormData, onProgress: (pct: number) => void): Promise<void> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", withBase("/api/story/upload"));
    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable)
        onProgress(Math.round((event.loaded / event.total) * 100));
    };
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        resolve();
        return;
      }
      let message = "Не удалось опубликовать сторис";
      try {
        message =
          (JSON.parse(xhr.responseText) as { error?: string }).error || message;
      } catch {
        /* keep the fallback message */
      }
      reject(new Error(message));
    };
    xhr.onerror = () => reject(new Error("Ошибка сети при загрузке"));
    xhr.send(form);
  });
}

export function StoryCamera({
  me,
  onClose,
  onPublished,
  notify,
}: {
  me: Person;
  onClose: () => void;
  onPublished: () => void;
  notify: (message: string) => void;
}) {
  const [modeIndex, setModeIndex] = useState(2); // photo by default
  const mode = MODES[modeIndex];
  const [stage, setStage] = useState<"camera" | "preview">("camera");
  const [facing, setFacing] = useState<"user" | "environment">("user");
  const [camError, setCamError] = useState<string | null>(() =>
    typeof navigator !== "undefined" &&
    typeof navigator.mediaDevices?.getUserMedia === "function"
      ? null
      : "Камера недоступна в этом браузере",
  );
  const [torch, setTorch] = useState(false);
  const [captured, setCaptured] = useState<Captured | null>(null);
  const [recording, setRecording] = useState(false);
  const [recSeconds, setRecSeconds] = useState(0);
  const [caption, setCaption] = useState("");
  const [period, setPeriod] = useState<number>(24);
  const [publishing, setPublishing] = useState(false);
  const [uploadPct, setUploadPct] = useState(0);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const recTimerRef = useRef<number | null>(null);
  const fileRef = useRef<HTMLInputElement | null>(null);
  const capturedUrlRef = useRef<string | null>(null);
  const swipeStartX = useRef<number | null>(null);
  const aliveRef = useRef(true);

  const needsAudio = mode !== "photo";

  const stopStream = () => {
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
  };

  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
      if (recTimerRef.current) window.clearInterval(recTimerRef.current);
      if (recorderRef.current && recorderRef.current.state !== "inactive") {
        try {
          recorderRef.current.stop();
        } catch {
          /* already stopped */
        }
      }
      stopStream();
      if (capturedUrlRef.current) URL.revokeObjectURL(capturedUrlRef.current);
    };
  }, []);

  useEffect(() => {
    stopStream();
    if (!navigator.mediaDevices?.getUserMedia) return;
    let cancelled = false;
    navigator.mediaDevices
      .getUserMedia({
        video: {
          facingMode: { ideal: facing },
          width: { ideal: 1080 },
          height: { ideal: 1920 },
        },
        audio: needsAudio,
      })
      .then((stream) => {
        if (cancelled || !aliveRef.current) {
          stream.getTracks().forEach((track) => track.stop());
          return;
        }
        streamRef.current = stream;
        setCamError(null);
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          void videoRef.current.play().catch(() => {});
        }
      })
      .catch(() => {
        if (!cancelled && aliveRef.current)
          setCamError(
            "Нет доступа к камере. Разрешите доступ в настройках браузера — или выберите фото из галереи ниже.",
          );
      });
    return () => {
      cancelled = true;
    };
  }, [facing, needsAudio]);

  // The <video> element remounts when returning from the preview stage, so
  // re-attach the live stream whenever the camera view comes back.
  useEffect(() => {
    const video = videoRef.current;
    if (
      video &&
      streamRef.current &&
      video.srcObject !== streamRef.current
    ) {
      video.srcObject = streamRef.current;
      void video.play().catch(() => {});
    }
  }, [stage, camError, facing]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !publishing && !recording) onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [publishing, recording, onClose]);

  const setCapturedMedia = (next: Captured | null) => {
    if (capturedUrlRef.current) {
      URL.revokeObjectURL(capturedUrlRef.current);
      capturedUrlRef.current = null;
    }
    if (next?.kind === "video") capturedUrlRef.current = next.url;
    setCaptured(next);
  };

  const toggleFacing = () => {
    if (recording) return;
    setTorch(false);
    setFacing((value) => (value === "user" ? "environment" : "user"));
  };

  const toggleTorch = async () => {
    const track = streamRef.current?.getVideoTracks()[0];
    if (!track) return;
    try {
      await track.applyConstraints({
        advanced: [{ torch: !torch } as MediaTrackConstraintSet],
      } as MediaTrackConstraints);
      setTorch((value) => !value);
    } catch {
      notify("Вспышка на этом устройстве не поддерживается");
    }
  };

  const capturePhoto = () => {
    const video = videoRef.current;
    if (!video || !video.videoWidth) {
      notify(camError || "Камера ещё не готова");
      return;
    }
    // Story frame is 9:16: crop the centre of the sensor frame, mirror it
    // for the front camera so the capture matches the preview.
    const ratio = 9 / 16;
    const vw = video.videoWidth,
      vh = video.videoHeight;
    let sw = vw,
      sh = vh,
      sx = 0,
      sy = 0;
    if (vw / vh > ratio) {
      sw = Math.round(vh * ratio);
      sx = Math.round((vw - sw) / 2);
    } else {
      sh = Math.round(vw / ratio);
      sy = Math.round((vh - sh) / 2);
    }
    const scale = Math.min(1, 1080 / Math.max(sw, sh, 1));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(sw * scale));
    canvas.height = Math.max(1, Math.round(sh * scale));
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    if (facing === "user") {
      ctx.translate(canvas.width, 0);
      ctx.scale(-1, 1);
    }
    ctx.drawImage(video, sx, sy, sw, sh, 0, 0, canvas.width, canvas.height);
    setCapturedMedia({
      kind: "photo",
      dataUrl: canvas.toDataURL("image/jpeg", 0.86),
    });
    setStage("preview");
  };

  const stopRecording = () => {
    if (recorderRef.current && recorderRef.current.state !== "inactive") {
      try {
        recorderRef.current.stop();
      } catch {
        /* already stopped */
      }
    }
  };

  const startRecording = () => {
    const stream = streamRef.current;
    const mime = recorderMime();
    if (!stream || !mime) {
      notify("Запись видео недоступна в этом браузере");
      return;
    }
    chunksRef.current = [];
    const startedAt = Date.now();
    const recorder = new MediaRecorder(stream, {
      mimeType: mime,
      videoBitsPerSecond: 2500000,
      audioBitsPerSecond: 64000,
    });
    recorder.ondataavailable = (event) => {
      if (event.data.size) chunksRef.current.push(event.data);
    };
    recorder.onstop = () => {
      if (recTimerRef.current) {
        window.clearInterval(recTimerRef.current);
        recTimerRef.current = null;
      }
      if (!aliveRef.current) return;
      setRecording(false);
      setRecSeconds(0);
      const type = mime.split(";")[0];
      const blob = new Blob(chunksRef.current, { type });
      if (!blob.size) {
        notify("Не удалось записать видео");
        return;
      }
      if (blob.size > MAX_VIDEO_BYTES) {
        notify("Видео слишком большое — запись ограничена 60 секундами");
        return;
      }
      setCapturedMedia({
        kind: "video",
        blob,
        url: URL.createObjectURL(blob),
        duration: Math.min(
          MAX_VIDEO_SECONDS,
          Math.max(1, Math.round((Date.now() - startedAt) / 1000)),
        ),
      });
      setStage("preview");
    };
    recorderRef.current = recorder;
    recorder.start(200);
    setRecording(true);
    setRecSeconds(0);
    recTimerRef.current = window.setInterval(() => {
      const seconds = Math.floor((Date.now() - startedAt) / 1000);
      setRecSeconds(seconds);
      if (seconds >= MAX_VIDEO_SECONDS) stopRecording();
    }, 200);
  };

  const pickFromGallery = async (file: File) => {
    try {
      if (file.type.startsWith("image/")) {
        const url = URL.createObjectURL(file);
        const img = await new Promise<HTMLImageElement>((resolve, reject) => {
          const image = new Image();
          image.onload = () => resolve(image);
          image.onerror = reject;
          image.src = url;
        });
        const scale = Math.min(
          1,
          1080 / Math.max(img.naturalWidth, img.naturalHeight, 1),
        );
        const canvas = document.createElement("canvas");
        canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
        canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
        canvas.getContext("2d")?.drawImage(img, 0, 0, canvas.width, canvas.height);
        URL.revokeObjectURL(url);
        setCapturedMedia({
          kind: "photo",
          dataUrl: canvas.toDataURL("image/jpeg", 0.86),
        });
      } else if (file.type.startsWith("video/")) {
        if (file.size > MAX_VIDEO_BYTES) {
          notify("Видео слишком большое");
          return;
        }
        const duration = await probeVideoDuration(file).catch(() => 0);
        if (duration > MAX_VIDEO_SECONDS + 1) {
          notify("Видео должно быть не длиннее 60 секунд");
          return;
        }
        setCapturedMedia({
          kind: "video",
          blob: file,
          url: URL.createObjectURL(file),
          duration: Math.round(duration) || MAX_VIDEO_SECONDS,
        });
      } else {
        notify("Можно выбрать только фото или видео");
        return;
      }
      setStage("preview");
    } catch {
      notify("Не удалось открыть файл");
    }
  };

  const retake = () => {
    if (recording) stopRecording();
    setCapturedMedia(null);
    setCaption("");
    setStage("camera");
  };

  // The raw binary goes to /api/story/upload (no base64): the server probes
  // it and transcodes to the delivery spec in the background, so publish()
  // returns as soon as the upload lands and the story shows its poster
  // while the encode finishes.
  const publish = async () => {
    if (!captured || publishing) return;
    setPublishing(true);
    setUploadPct(0);
    try {
      const blob =
        captured.kind === "photo"
          ? await (await fetch(captured.dataUrl)).blob()
          : captured.blob;
      const form = new FormData();
      const ext = blob.type.includes("mp4")
        ? "mp4"
        : blob.type.includes("webm")
          ? "webm"
          : blob.type.includes("png")
            ? "png"
            : "jpg";
      form.append("file", blob, `story.${ext}`);
      form.append("kind", captured.kind);
      form.append("text", caption.trim().slice(0, 200));
      form.append("periodHours", String(period));
      await uploadStory(form, setUploadPct);
      onPublished();
    } catch (e) {
      notify((e as Error).message);
    } finally {
      setPublishing(false);
      setUploadPct(0);
    }
  };

  const switchMode = (index: number) => {
    if (recording) return;
    setModeIndex(Math.min(MODES.length - 1, Math.max(0, index)));
  };

  const onPointerDown = (event: React.PointerEvent) => {
    swipeStartX.current = event.clientX;
  };
  const onPointerUp = (event: React.PointerEvent) => {
    const dx =
      swipeStartX.current === null ? 0 : event.clientX - swipeStartX.current;
    swipeStartX.current = null;
    if (stage !== "camera" || recording || Math.abs(dx) < 56) return;
    // Swipe left advances toward ФОТО, swipe right goes back toward ЭФИР.
    switchMode(modeIndex + (dx < 0 ? 1 : -1));
  };

  const recLabel = `${Math.floor(recSeconds / 60)}:${String(recSeconds % 60).padStart(2, "0")}`;

  return (
    <div className="tg-cam" role="dialog" aria-modal="true" aria-label="Камера сторис">
      <input
        ref={fileRef}
        type="file"
        accept="image/*,video/*"
        hidden
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = "";
          if (file) void pickFromGallery(file);
        }}
      />
      {stage === "camera" ? (
        <>
          <div
            className="tg-cam-frame"
            onPointerDown={onPointerDown}
            onPointerUp={onPointerUp}
          >
            {camError ? (
              <div className="tg-cam-error">
                <CameraOff size={40} />
                <p>{camError}</p>
                <button
                  type="button"
                  className="tg-cam-error-btn"
                  onClick={() => fileRef.current?.click()}
                >
                  <Images size={18} /> Выбрать из галереи
                </button>
              </div>
            ) : (
              <video
                ref={videoRef}
                className={"tg-cam-video" + (facing === "user" ? " mirrored" : "")}
                autoPlay
                playsInline
                muted
              />
            )}
            {recording && (
              <div className="tg-cam-recbar" aria-hidden="true">
                <i style={{ width: `${(recSeconds / MAX_VIDEO_SECONDS) * 100}%` }} />
              </div>
            )}
            {recording && (
              <div className="tg-cam-rectimer">
                <span className="tg-cam-recdot" /> {recLabel} / 1:00
              </div>
            )}
            <div className="tg-cam-topbar">
              <span />
              <div className="tg-cam-topicons">
                <button
                  type="button"
                  aria-label="Выбрать из галереи"
                  onClick={() => fileRef.current?.click()}
                >
                  <Images size={20} />
                </button>
                <button
                  type="button"
                  aria-label="Переключить камеру"
                  onClick={toggleFacing}
                >
                  <SwitchCamera size={20} />
                </button>
                <button
                  type="button"
                  aria-label={torch ? "Выключить вспышку" : "Включить вспышку"}
                  aria-pressed={torch}
                  onClick={() => void toggleTorch()}
                >
                  {torch ? <Zap size={20} /> : <ZapOff size={20} />}
                </button>
                <button type="button" aria-label="Закрыть камеру" onClick={onClose}>
                  <X size={22} />
                </button>
              </div>
            </div>
          </div>

          <div className="tg-cam-controls">
            {mode === "live" ? (
              <button
                type="button"
                className="tg-cam-live-btn"
                onClick={() => notify("Прямые трансляции скоро появятся")}
              >
                Начать трансляцию
              </button>
            ) : (
              <button
                type="button"
                className={
                  "tg-cam-shutter" +
                  (mode === "video" ? " video" : "") +
                  (recording ? " recording" : "")
                }
                aria-label={
                  mode === "photo"
                    ? "Снять фото"
                    : recording
                      ? "Остановить запись"
                      : "Начать запись видео"
                }
                onClick={() =>
                  mode === "photo"
                    ? capturePhoto()
                    : recording
                      ? stopRecording()
                      : startRecording()
                }
              >
                {recording && <span className="tg-cam-shutter-stop" />}
              </button>
            )}
          </div>

          <div className="tg-cam-bottombar">
            <button
              type="button"
              className="tg-cam-side-btn"
              aria-label="Выбрать из галереи"
              onClick={() => fileRef.current?.click()}
            >
              <Images size={22} />
            </button>
            <div className="tg-cam-modes" role="tablist" aria-label="Режим съёмки">
              {MODES.map((m, index) => (
                <button
                  key={m}
                  type="button"
                  role="tab"
                  aria-selected={mode === m}
                  className={"tg-cam-mode" + (mode === m ? " on" : "")}
                  onClick={() => switchMode(index)}
                >
                  {MODE_LABELS[m]}
                </button>
              ))}
            </div>
            <button
              type="button"
              className="tg-cam-side-btn"
              aria-label="Переключить камеру"
              onClick={toggleFacing}
            >
              <RefreshCw size={22} />
            </button>
          </div>
        </>
      ) : (
        captured && (
          <>
            <div className="tg-cam-frame preview">
              {captured.kind === "photo" ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={captured.dataUrl} alt="Фото сторис" />
              ) : (
                <video
                  src={captured.url}
                  autoPlay
                  loop
                  playsInline
                  controls
                  className="tg-cam-preview-video"
                />
              )}
              <div className="tg-cam-topbar">
                <div className="tg-cam-preview-head">
                  <Avatar name={me.name} src={me.avatar} size={36} />
                  <span>
                    <strong>{me.name}</strong>
                    <small>Ваша история</small>
                  </span>
                </div>
                <div className="tg-cam-topicons">
                  <button type="button" aria-label="Закрыть" onClick={onClose}>
                    <X size={22} />
                  </button>
                </div>
              </div>
            </div>

            <div className="tg-cam-publishbar">
              <div className="tg-cam-periods" role="group" aria-label="Срок публикации">
                {PERIODS.map((hours) => (
                  <button
                    key={hours}
                    type="button"
                    className={period === hours ? "on" : ""}
                    aria-pressed={period === hours}
                    disabled={publishing}
                    onClick={() => setPeriod(hours)}
                  >
                    {hours} ч
                  </button>
                ))}
              </div>
              <div className="tg-cam-captionrow">
                <button
                  type="button"
                  className="tg-cam-retake"
                  aria-label="Снять заново"
                  disabled={publishing}
                  onClick={retake}
                >
                  <RotateCcw size={20} />
                </button>
                <input
                  className="tg-cam-caption"
                  value={caption}
                  onChange={(event) =>
                    setCaption(event.target.value.slice(0, 200))
                  }
                  maxLength={200}
                  placeholder="Добавьте подпись…"
                  aria-label="Подпись к сторис"
                  disabled={publishing}
                />
                <span className="tg-cam-count">{caption.length}/200</span>
                <button
                  type="button"
                  className="tg-cam-publish"
                  aria-label={
                    publishing
                      ? `Загрузка ${uploadPct}%`
                      : "Опубликовать сторис"
                  }
                  disabled={publishing}
                  onClick={() => void publish()}
                >
                  <ArrowUp size={22} />
                </button>
              </div>
            </div>
          </>
        )
      )}
    </div>
  );
}
