"use client";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  ArrowUp,
  Camera,
  CameraOff,
  Images,
  Radio,
  RotateCcw,
  SwitchCamera,
  X,
  Zap,
  ZapOff,
} from "lucide-react";
import { withBase } from "@/lib/base";
import { api, type Person } from "@/lib/types";
import { Avatar } from "./ui";

const MODES = [
  { id: "live", label: "Трансляция" },
  { id: "video", label: "Видео" },
  { id: "photo", label: "Фото" },
] as const;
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
}: {
  me: Person;
  onClose: () => void;
  onPublished: () => void;
}) {
  const [modeIndex, setModeIndex] = useState(2); // photo by default
  const mode = MODES[modeIndex].id;
  const [stage, setStage] = useState<"camera" | "preview">("camera");
  const [facing, setFacing] = useState<"user" | "environment">("user");
  const [camError, setCamError] = useState<string | null>(null);
  const [camReady, setCamReady] = useState(false);
  // "cover" fills the fullscreen frame; when the stream's aspect is far
  // from the frame's, cover would crop away most of the picture (the
  // face-filling selfie zoom), so we fall back to "contain" (whole frame).
  const [videoFit, setVideoFit] = useState<"cover" | "contain">("cover");
  const [camAttempt, setCamAttempt] = useState(0);
  const [torch, setTorch] = useState(false);
  const [hasTorch, setHasTorch] = useState(false);
  const [message, notify] = useState("");
  const [openingFile, setOpeningFile] = useState(false);
  const [captured, setCaptured] = useState<Captured | null>(null);
  const [recording, setRecording] = useState(false);
  const [recSeconds, setRecSeconds] = useState(0);
  const [caption, setCaption] = useState("");
  const [period, setPeriod] = useState<number>(24);
  const [publishing, setPublishing] = useState(false);
  const [uploadPct, setUploadPct] = useState(0);

  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const closeRef = useRef<HTMLButtonElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const recTimerRef = useRef<number | null>(null);
  const fileRef = useRef<HTMLInputElement | null>(null);
  const capturedUrlRef = useRef<string | null>(null);
  const swipeStart = useRef<{ x: number; y: number; id: number } | null>(null);
  const aliveRef = useRef(true);
  const cameraSupported = typeof navigator !== "undefined" && !!navigator.mediaDevices?.getUserMedia;
  const needsAudio = mode === "video";
  const cameraMode = stage === "camera";

  useLayoutEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    dialog.showModal();
    return () => dialog.close();
  }, []);

  useEffect(() => {
    closeRef.current?.focus({ preventScroll: true });
  }, [stage]);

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
      if (capturedUrlRef.current) URL.revokeObjectURL(capturedUrlRef.current);
    };
  }, []);

  useEffect(() => {
    const video = videoRef.current;
    if (!cameraMode || !video || !cameraSupported) return;
    let cancelled = false;
    // Asking a front camera for exactly 1080x1920 can select a digitally
    // cropped portrait mode on some devices — the preview then looks
    // zoomed 2-3x before CSS even applies. 720x1280 is the delivery size
    // for video and reliably picks the full-field mode; the rear camera
    // keeps the higher resolution.
    const portrait =
      facing === "user" ? { width: 720, height: 1280 } : { width: 1080, height: 1920 };
    const constraints = {
      facingMode: { ideal: facing },
      width: { ideal: portrait.width },
      height: { ideal: portrait.height },
    };
    const startCamera = async () => {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: constraints,
          audio: needsAudio,
        });
        if (cancelled) {
          stream.getTracks().forEach((track) => track.stop());
          return;
        }
        streamRef.current = stream;
        const capabilities = stream.getVideoTracks()[0]?.getCapabilities?.() as
          | (MediaTrackCapabilities & { torch?: boolean })
          | undefined;
        setHasTorch(Boolean(capabilities?.torch));
        video.srcObject = stream;
        await video.play();
        if (!cancelled) setCamReady(true);
      } catch {
        if (!cancelled)
          setCamError(needsAudio
            ? "Разрешите доступ к камере и микрофону или выберите видео из галереи."
            : "Разрешите доступ к камере или выберите фото из галереи.");
      }
    };
    void startCamera();
    return () => {
      cancelled = true;
      streamRef.current?.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
      video.srcObject = null;
    };
  }, [cameraMode, cameraSupported, facing, needsAudio, camAttempt]);

  // Decide cover vs contain from the actual stream: `visible` is the share
  // of the frame cover would keep. Below 70% the crop itself is the zoom
  // users complain about, so show the whole stream instead.
  const updateVideoFit = useCallback(() => {
    const video = videoRef.current;
    if (!video || !video.videoWidth || !video.videoHeight) return;
    if (!video.clientWidth || !video.clientHeight) return;
    const streamRatio = video.videoWidth / video.videoHeight;
    const boxRatio = video.clientWidth / video.clientHeight;
    const visible =
      Math.min(streamRatio, boxRatio) / Math.max(streamRatio, boxRatio);
    setVideoFit(visible >= 0.7 ? "cover" : "contain");
  }, []);

  useEffect(() => {
    if (!cameraMode) return;
    updateVideoFit();
    window.addEventListener("resize", updateVideoFit);
    return () => window.removeEventListener("resize", updateVideoFit);
  }, [cameraMode, facing, updateVideoFit]);

  const resetCameraState = () => {
    setCamReady(false);
    setCamError(null);
    setVideoFit("cover");
    setTorch(false);
    setHasTorch(false);
    notify("");
  };

  const retryCamera = () => {
    resetCameraState();
    setCamAttempt((value) => value + 1);
  };

  const setCapturedMedia = (next: Captured | null) => {
    if (capturedUrlRef.current) {
      URL.revokeObjectURL(capturedUrlRef.current);
      capturedUrlRef.current = null;
    }
    if (next?.kind === "video") capturedUrlRef.current = next.url;
    setCaptured(next);
  };

  const toggleFacing = () => {
    if (recording || openingFile) return;
    resetCameraState();
    setFacing((value) => (value === "user" ? "environment" : "user"));
  };

  const toggleTorch = async () => {
    const track = streamRef.current?.getVideoTracks()[0];
    if (!track) return;
    try {
      const next = !torch;
      await track.applyConstraints({
        advanced: [{ torch: next } as MediaTrackConstraintSet],
      });
      if (streamRef.current?.getVideoTracks()[0] === track) setTorch(next);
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
    // Capture exactly what the preview shows: in cover mode that is the
    // centre of the stream cropped to the (fullscreen) frame aspect, in
    // contain mode the whole stream. Mirror it for the front camera so
    // the capture matches the preview. The server centre-crops to 9:16
    // for delivery either way.
    const box = video.getBoundingClientRect();
    const ratio =
      videoFit === "contain" || !box.width || !box.height
        ? video.videoWidth / video.videoHeight
        : box.width / box.height;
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
    let recorder: MediaRecorder;
    try {
      recorder = new MediaRecorder(stream, {
        mimeType: mime,
        videoBitsPerSecond: 2500000,
        audioBitsPerSecond: 64000,
      });
    } catch {
      notify("Не удалось начать запись. Выберите видео из галереи.");
      return;
    }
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
    try {
      recorder.start(200);
    } catch {
      notify("Не удалось начать запись. Выберите видео из галереи.");
      return;
    }
    recorderRef.current = recorder;
    notify("");
    setRecording(true);
    setRecSeconds(0);
    recTimerRef.current = window.setInterval(() => {
      const seconds = Math.floor((Date.now() - startedAt) / 1000);
      setRecSeconds(seconds);
      if (seconds >= MAX_VIDEO_SECONDS) stopRecording();
    }, 200);
  };

  const pickFromGallery = async (file: File) => {
    if (recording || openingFile) return;
    setOpeningFile(true);
    notify("");
    try {
      if (file.type.startsWith("image/")) {
        const url = URL.createObjectURL(file);
        const img = await new Promise<HTMLImageElement>((resolve, reject) => {
          const image = new Image();
          image.onload = () => resolve(image);
          image.onerror = reject;
          image.src = url;
        }).finally(() => URL.revokeObjectURL(url));
        if (!aliveRef.current) return;
        const scale = Math.min(
          1,
          1080 / Math.max(img.naturalWidth, img.naturalHeight, 1),
        );
        const canvas = document.createElement("canvas");
        canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
        canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
        canvas.getContext("2d")?.drawImage(img, 0, 0, canvas.width, canvas.height);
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
        if (!aliveRef.current) return;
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
    } finally {
      setOpeningFile(false);
    }
  };

  const retake = () => {
    resetCameraState();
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
    notify("");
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
      try {
        await uploadStory(form, setUploadPct);
      } catch (uploadError) {
        if (captured.kind !== "photo") throw uploadError;
        // The Go backend has no binary upload endpoint yet; its
        // story-create action accepts the same photo as a data URL
        // (the path the previous composer used), so fall back to it.
        await api("story-create", {
          kind: "photo",
          media: captured.dataUrl,
          text: caption.trim().slice(0, 200),
          periodHours: period,
        });
      }
      onPublished();
    } catch (e) {
      notify((e as Error).message);
    } finally {
      setPublishing(false);
      setUploadPct(0);
    }
  };

  const switchMode = (index: number) => {
    const next = Math.min(MODES.length - 1, Math.max(0, index));
    if (recording || openingFile || next === modeIndex) return;
    if ((MODES[next].id === "video") !== needsAudio) resetCameraState();
    notify("");
    setModeIndex(next);
  };

  const onPointerDown = (event: React.PointerEvent) => {
    if (!event.isPrimary || event.button !== 0 || (event.target as Element).closest("button")) return;
    swipeStart.current = { x: event.clientX, y: event.clientY, id: event.pointerId };
    event.currentTarget.setPointerCapture(event.pointerId);
  };
  const onPointerUp = (event: React.PointerEvent) => {
    const start = swipeStart.current;
    swipeStart.current = null;
    if (!start || event.pointerId !== start.id) return;
    const dx = event.clientX - start.x;
    const dy = event.clientY - start.y;
    if (Math.abs(dx) >= 48 && Math.abs(dx) > Math.abs(dy) * 1.4) {
      switchMode(modeIndex + (dx < 0 ? 1 : -1));
    }
  };

  const busy = recording || openingFile;
  const cameraMessage = !cameraSupported
    ? "Камера недоступна в этом браузере. Выберите фото или видео из галереи."
    : camError;
  const recLabel = `${Math.floor(recSeconds / 60)}:${String(recSeconds % 60).padStart(2, "0")}`;

  return (
    <dialog
      ref={dialogRef}
      className="tg-cam"
      aria-label={cameraMode ? "Камера сторис" : "Предпросмотр сторис"}
      onCancel={(event) => {
        event.preventDefault();
        if (!publishing) onClose();
      }}
    >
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
      {cameraMode ? (
        <>
          <div
            className="tg-cam-frame capture"
            onPointerDown={onPointerDown}
            onPointerUp={onPointerUp}
            onPointerCancel={() => { swipeStart.current = null; }}
          >
            <video
              ref={videoRef}
              className={`tg-cam-video${facing === "user" ? " mirrored" : ""}`}
              data-ready={camReady}
              data-fit={videoFit}
              autoPlay
              playsInline
              muted
              aria-hidden="true"
              onLoadedMetadata={updateVideoFit}
            />
            {(!camReady || openingFile) && (
              <div className="tg-cam-status" role="status">
                {cameraMessage ? <CameraOff size={27} aria-hidden="true" /> : <Camera size={27} aria-hidden="true" />}
                <strong>{openingFile ? "Открываем файл…" : cameraMessage ? "Камера недоступна" : "Включаем камеру…"}</strong>
                {!openingFile && cameraMessage && <p>{cameraMessage}</p>}
                {!openingFile && camError && (
                  <button type="button" className="tg-cam-retry" onClick={retryCamera}>
                    Повторить
                  </button>
                )}
              </div>
            )}
            <div className="tg-cam-topbar camera">
              <button ref={closeRef} className="tg-cam-icon" type="button" aria-label="Закрыть камеру" onClick={onClose}>
                <X size={22} aria-hidden="true" />
              </button>
              {recording ? (
                <span className="tg-cam-rectimer" aria-label={`Запись: ${recLabel} из 1:00`}>
                  <i /> {recLabel} <span>/ 1:00</span>
                </span>
              ) : (
                <span className="tg-cam-title">Новая сторис</span>
              )}
              <button
                type="button"
                className="tg-cam-icon"
                aria-label="Вспышка"
                aria-pressed={torch}
                disabled={!camReady || !hasTorch || openingFile}
                onClick={() => void toggleTorch()}
              >
                {torch ? <Zap size={21} aria-hidden="true" /> : <ZapOff size={21} aria-hidden="true" />}
              </button>
            </div>
            {recording && (
              <div className="tg-cam-recbar" aria-hidden="true">
                <i style={{ transform: `scaleX(${recSeconds / MAX_VIDEO_SECONDS})` }} />
              </div>
            )}
          </div>

          <div className="tg-cam-dock">
            {message && <p className="tg-cam-feedback" role="status">{message}</p>}
            <div className="tg-cam-controls">
              <button
                type="button"
                className="tg-cam-icon tg-cam-gallery"
                aria-label="Выбрать из галереи"
                disabled={busy}
                onClick={() => fileRef.current?.click()}
              >
                <Images size={22} aria-hidden="true" />
              </button>
              {mode === "live" ? (
                <div className="tg-cam-live" role="status">
                  <Radio size={23} aria-hidden="true" />
                  <span>Эфиры пока недоступны</span>
                </div>
              ) : (
                <button
                  type="button"
                  className={`tg-cam-shutter ${mode}${recording ? " recording" : ""}`}
                  aria-label={mode === "photo" ? "Снять фото" : recording ? "Остановить запись" : "Начать запись видео"}
                  disabled={!camReady || openingFile}
                  onClick={mode === "photo" ? capturePhoto : recording ? stopRecording : startRecording}
                />
              )}
              <button
                type="button"
                className="tg-cam-icon"
                aria-label="Переключить камеру"
                disabled={!camReady || busy}
                onClick={toggleFacing}
              >
                <SwitchCamera size={23} aria-hidden="true" />
              </button>
            </div>
            <div className="tg-cam-modes" role="group" aria-label="Режим съёмки">
              {MODES.map((item, index) => (
                <button
                  key={item.id}
                  type="button"
                  aria-pressed={mode === item.id}
                  className="tg-cam-mode"
                  disabled={busy}
                  onClick={() => switchMode(index)}
                >
                  {item.label}
                </button>
              ))}
            </div>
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
                <button ref={closeRef} className="tg-cam-icon" type="button" aria-label="Закрыть предпросмотр" disabled={publishing} onClick={onClose}>
                  <X size={22} aria-hidden="true" />
                </button>
              </div>
            </div>

            <div className="tg-cam-publishbar">
              {message && <p className="tg-cam-feedback" role="status">{message}</p>}
              {publishing && <p className="tg-cam-feedback" role="status">Публикуем сторис… {uploadPct}%</p>}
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
    </dialog>
  );
}
