"use client";
import { type CSSProperties, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  ArrowUp,
  Camera,
  CameraOff,
  FlipHorizontal,
  Images,
  Radio,
  RotateCcw,
  RotateCw,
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

type View = {
  // -90 when the platform hands us frames that are not rotated to the
  // display orientation (see iosStandaloneFrames). The sign matters: the
  // opposite quarter turn leaves the picture upside down.
  rotate: 0 | -90;
  fit: "cover" | "contain";
  // What the camera and the viewfinder actually reported, kept for the
  // manual frame calibration and its diagnostics.
  videoW: number;
  videoH: number;
  frameW: number;
  frameH: number;
  streamRatio: number;
};

type Turn = 0 | 90 | 180 | 270;

// A per-camera correction on top of the automatic one. The WebKit bug is
// not predictable across iOS versions: on some builds the stream reports
// swapped dimensions, on others the picture is turned while the dimensions
// look correct. A manual offset is the only reliable escape hatch.
type Calibration = { turn: Turn; mirror: boolean };

const CALIBRATION_KEY = "tract-cam-frame-v1";
const CALIBRATION_HINT_KEY = "tract-cam-frame-hint-v1";
const DEFAULT_CALIBRATION: Calibration = { turn: 0, mirror: false };

function normalizeTurn(deg: number): Turn {
  return (((deg % 360) + 360) % 360) as Turn;
}

function calibrationKey(facing: "user" | "environment") {
  return `${CALIBRATION_KEY}:${facing}`;
}

function readCalibration(facing: "user" | "environment"): Calibration {
  if (typeof window === "undefined") return DEFAULT_CALIBRATION;
  try {
    const raw = window.localStorage.getItem(calibrationKey(facing));
    if (!raw) return DEFAULT_CALIBRATION;
    const data = JSON.parse(raw) as Partial<Calibration>;
    const turn =
      data.turn === 90 || data.turn === 180 || data.turn === 270
        ? data.turn
        : 0;
    return { turn, mirror: data.mirror === true };
  } catch {
    return DEFAULT_CALIBRATION;
  }
}

function iosVersion() {
  if (typeof navigator === "undefined") return "";
  const match = navigator.userAgent.match(/\bOS (\d+)[_.](\d+)/);
  return match ? `${match[1]}.${match[2]}` : "";
}

function iosDevice() {
  if (typeof navigator === "undefined") return false;
  const ua = navigator.userAgent;
  return (
    /iPad|iPhone|iPod/.test(ua) ||
    // iPadOS reports a desktop UA; a touch screen gives it away.
    (navigator.maxTouchPoints > 1 && /Macintosh/.test(ua))
  );
}

// WebKit serves camera frames rotated by 90° to home-screen web apps
// (standalone), while the same page in Safari is correct — a known iOS/iPadOS
// bug (webkit.org/b/299591). It shows up as a portrait display receiving
// landscape frames (or the other way round), so the orientation mismatch is
// the signal; devices and browsers without the bug never mismatch and are
// left untouched.
function iosStandaloneFrames() {
  if (typeof navigator === "undefined" || typeof window === "undefined")
    return false;
  if (!iosDevice()) return false;
  return (
    (navigator as Navigator & { standalone?: boolean }).standalone === true ||
    (typeof window.matchMedia === "function" &&
      window.matchMedia("(display-mode: standalone)").matches)
  );
}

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
  // Stories are shot with the rear camera by default (Telegram iOS does the
  // same); the front camera is one tap away on the switch button.
  const [facing, setFacing] = useState<"user" | "environment">("environment");
  // What the browser actually opened. `facingMode: ideal` is a preference:
  // a device with a single camera (or one that ignores the hint) returns
  // the other one, and mirroring must follow reality, not the request.
  const [actualFacing, setActualFacing] = useState<
    "user" | "environment" | null
  >(null);
  const [camError, setCamError] = useState<string | null>(null);
  const [camReady, setCamReady] = useState(false);
  // "cover" fills the fullscreen frame; when the stream's aspect is far
  // from the frame's, cover would crop away most of the picture (the
  // face-filling selfie zoom), so we fall back to "contain" (whole frame).
  const [view, setView] = useState<View>({
    rotate: 0,
    fit: "cover",
    videoW: 0,
    videoH: 0,
    frameW: 0,
    frameH: 0,
    streamRatio: 1,
  });
  const [calibration, setCalibration] = useState<Calibration>(() =>
    typeof window === "undefined"
      ? DEFAULT_CALIBRATION
      : readCalibration("environment"),
  );
  const [canTune] = useState(iosDevice);
  // The rotation differs between iOS builds, so the first time the camera
  // opens on an iPhone/iPad the calibration panel is shown right away:
  // one glance tells whether the picture is upright, and the choice is
  // remembered for this camera. Later visits use the top-bar button.
  const [tuning, setTuning] = useState(() => {
    if (!iosDevice()) return false;
    try {
      if (window.localStorage.getItem(CALIBRATION_HINT_KEY) === "1")
        return false;
    } catch {
      return false;
    }
    const stored = readCalibration("environment");
    return !stored.turn && !stored.mirror;
  });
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
  const stopPaintingRef = useRef<(() => void) | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const recTimerRef = useRef<number | null>(null);
  const fileRef = useRef<HTMLInputElement | null>(null);
  const capturedUrlRef = useRef<string | null>(null);
  const swipeStart = useRef<{ x: number; y: number; id: number } | null>(null);
  const aliveRef = useRef(true);
  const cameraSupported = typeof navigator !== "undefined" && !!navigator.mediaDevices?.getUserMedia;
  const needsAudio = mode === "video";
  const cameraMode = stage === "camera";
  // Mirror only a camera that really is the front one, so the preview and
  // the saved photo agree with what the sensor sees. The manual calibration
  // can flip this if the browser reports the facing incorrectly.
  const autoMirror = (actualFacing ?? facing) === "user";
  const mirror = autoMirror !== calibration.mirror;
  const turn = normalizeTurn(view.rotate + calibration.turn);
  const quarter = turn % 180 !== 0;
  // A quarter turn shows the stream through a box matched to its aspect;
  // there is nothing left to crop inside object-fit, only the screen crop.
  const fit = quarter ? "cover" : view.fit;
  const rotatedBox = (() => {
    if (!quarter || !view.frameW || !view.streamRatio) return null;
    const height = Math.max(view.frameW, view.frameH / view.streamRatio);
    return { width: height * view.streamRatio, height };
  })();
  const turnLabel = turn > 180 ? turn - 360 : turn;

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
      stopPaintingRef.current?.();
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
        const track = stream.getVideoTracks()[0];
        const reported = track?.getSettings?.().facingMode;
        if (reported === "user" || reported === "environment")
          setActualFacing(reported);
        const capabilities = track?.getCapabilities?.() as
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

  // Decide the geometry from the actual stream: rotation for the iOS
  // home-screen bug, and cover vs contain — `visible` is the share of the
  // frame cover would keep. Below 70% the crop itself is the zoom users
  // complain about, so the whole stream is shown instead.
  const updateView = useCallback(() => {
    const video = videoRef.current;
    if (!video || !video.videoWidth || !video.videoHeight) return;
    // The frame is the untransformed parent: getBoundingClientRect on the
    // video would report the rotated box once the fix is applied.
    const frame = video.parentElement?.getBoundingClientRect();
    const frameW = frame?.width || video.clientWidth;
    const frameH = frame?.height || video.clientHeight;
    if (!frameW || !frameH) return;

    const streamRatio = video.videoWidth / video.videoHeight;
    const framesPortrait = video.videoHeight > video.videoWidth;
    // Compare with the viewfinder, not the window: in standalone the window
    // metrics and the fullscreen frame can disagree.
    const displayPortrait = frameH >= frameW;
    const rotate =
      iosStandaloneFrames() && framesPortrait !== displayPortrait ? -90 : 0;
    const boxRatio = frameW / frameH;
    const visible =
      Math.min(streamRatio, boxRatio) / Math.max(streamRatio, boxRatio);
    setView({
      rotate,
      fit: visible >= 0.7 ? "cover" : "contain",
      videoW: video.videoWidth,
      videoH: video.videoHeight,
      frameW,
      frameH,
      streamRatio,
    });
  }, []);

  useEffect(() => {
    if (!cameraMode) return;
    const video = videoRef.current;
    updateView();
    window.addEventListener("resize", updateView);
    window.addEventListener("orientationchange", updateView);
    // iOS can reconfigure the camera track on rotation without a metadata
    // reload; the video element's resize event carries the new dimensions.
    video?.addEventListener("resize", updateView);
    return () => {
      window.removeEventListener("resize", updateView);
      window.removeEventListener("orientationchange", updateView);
      video?.removeEventListener("resize", updateView);
    };
  }, [cameraMode, facing, updateView]);

  // Paint the visible frame (rotation, mirroring and the cover/contain crop
  // included) into any 2D context. Shared by the photo capture and by the
  // video recorder, so both match the preview exactly.
  const paint = useCallback(
    (ctx: CanvasRenderingContext2D, outW: number, outH: number) => {
      const video = videoRef.current;
      if (!video || !video.videoWidth) return false;
      ctx.save();
      ctx.translate(outW / 2, outH / 2);
      // Mirror in screen space: scale first in the call order, so the flip
      // is applied to already-rotated coordinates. The other order would
      // mirror the local y axis, which is vertical on screen after a
      // quarter turn.
      if (mirror) ctx.scale(-1, 1);
      if (turn) ctx.rotate((turn * Math.PI) / 180);
      const boxW = quarter ? outH : outW;
      const boxH = quarter ? outW : outH;
      const streamRatio = video.videoWidth / video.videoHeight;
      const fitW =
        fit === "contain"
          ? Math.min(boxW, boxH * streamRatio)
          : Math.max(boxW, boxH * streamRatio);
      const fitH = fitW / streamRatio;
      ctx.drawImage(video, -fitW / 2, -fitH / 2, fitW, fitH);
      ctx.restore();
      return true;
    },
    [fit, mirror, quarter, turn],
  );

  const resetCameraState = () => {
    setCamReady(false);
    setCamError(null);
    setView({
      rotate: 0,
      fit: "cover",
      videoW: 0,
      videoH: 0,
      frameW: 0,
      frameH: 0,
      streamRatio: 1,
    });
    setActualFacing(null);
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
    const next = facing === "user" ? "environment" : "user";
    resetCameraState();
    setCalibration(readCalibration(next));
    setFacing(next);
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

  const saveCalibration = (next: Calibration) => {
    setCalibration(next);
    try {
      if (next.turn === 0 && !next.mirror) {
        window.localStorage.removeItem(calibrationKey(facing));
      } else {
        window.localStorage.setItem(
          calibrationKey(facing),
          JSON.stringify(next),
        );
      }
    } catch {
      /* storage may be unavailable in private mode */
    }
  };

  const turnFrame = (delta: number) => {
    saveCalibration({
      ...calibration,
      turn: normalizeTurn(calibration.turn + delta),
    });
  };

  const toggleFrameMirror = () => {
    saveCalibration({ ...calibration, mirror: !calibration.mirror });
  };

  const resetFrame = () => {
    saveCalibration(DEFAULT_CALIBRATION);
  };

  const closeTuning = () => {
    setTuning(false);
    try {
      window.localStorage.setItem(CALIBRATION_HINT_KEY, "1");
    } catch {
      /* storage may be unavailable in private mode */
    }
  };

  const capturePhoto = () => {
    const video = videoRef.current;
    if (!video || !video.videoWidth) {
      notify(camError || "Камера ещё не готова");
      return;
    }
    // The capture is exactly the visible frame: paint() applies the same
    // rotation, mirroring and crop as the preview. The server centre-crops
    // to 9:16 for delivery.
    const frame = video.parentElement?.getBoundingClientRect();
    const frameW = Math.round(frame?.width || 0);
    const frameH = Math.round(frame?.height || 0);
    if (!frameW || !frameH) return;
    const scale = Math.min(1, 1080 / Math.max(frameW, frameH));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(frameW * scale));
    canvas.height = Math.max(1, Math.round(frameH * scale));
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    if (!paint(ctx, canvas.width, canvas.height)) return;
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
    closeTuning();
    const startedAt = Date.now();
    // MediaRecorder keeps the raw frames, so a rotated or mirrored stream
    // would be saved differently from the preview. In that case the camera
    // is drawn through the same pipeline as the preview and the canvas
    // stream is recorded instead, with the microphone track mixed back in.
    let recordStream: MediaStream = stream;
    let painting = 0;
    const stopPainting = () => {
      if (painting) {
        window.cancelAnimationFrame(painting);
        painting = 0;
      }
    };
    if (turn || mirror) {
      const frame = videoRef.current?.parentElement?.getBoundingClientRect();
      const frameW = Math.round(frame?.width || 0);
      const frameH = Math.round(frame?.height || 0);
      const canvas = document.createElement("canvas");
      const width = 720;
      canvas.width = width;
      // Even pixel count: H.264 encoders reject odd frame sizes.
      canvas.height = Math.max(
        2,
        Math.round((width * (frameH || 16)) / (frameW || 9) / 2) * 2,
      );
      const ctx = canvas.getContext("2d");
      if (ctx && typeof canvas.captureStream === "function") {
        const tick = () => {
          paint(ctx, canvas.width, canvas.height);
          painting = window.requestAnimationFrame(tick);
        };
        tick();
        const canvasStream = canvas.captureStream(30);
        recordStream = new MediaStream([
          ...canvasStream.getVideoTracks(),
          ...stream.getAudioTracks(),
        ]);
      }
    }
    let recorder: MediaRecorder;
    try {
      recorder = new MediaRecorder(recordStream, {
        mimeType: mime,
        videoBitsPerSecond: 2500000,
        audioBitsPerSecond: 64000,
      });
    } catch {
      stopPainting();
      notify("Не удалось начать запись. Выберите видео из галереи.");
      return;
    }
    recorder.ondataavailable = (event) => {
      if (event.data.size) chunksRef.current.push(event.data);
    };
    recorder.onstop = () => {
      stopPainting();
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
      stopPainting();
      notify("Не удалось начать запись. Выберите видео из галереи.");
      return;
    }
    recorderRef.current = recorder;
    stopPaintingRef.current = stopPainting;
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
              className={`tg-cam-video${mirror ? " mirrored" : ""}`}
              data-ready={camReady}
              data-fit={fit}
              data-rotate={turn || undefined}
              style={
                {
                  ...(rotatedBox
                    ? { width: rotatedBox.width, height: rotatedBox.height }
                    : {}),
                  "--cam-turn": `${turn}deg`,
                } as CSSProperties
              }
              autoPlay
              playsInline
              muted
              aria-hidden="true"
              onLoadedMetadata={updateView}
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
            <div className={`tg-cam-topbar camera${canTune ? " has-tune" : ""}`}>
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
              {canTune && (
                <button
                  type="button"
                  className="tg-cam-icon"
                  aria-label="Настроить кадр"
                  aria-pressed={tuning}
                  disabled={busy}
                  onClick={() => (tuning ? closeTuning() : setTuning(true))}
                >
                  <RotateCcw size={20} aria-hidden="true" />
                </button>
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
            {tuning && (
              <div className="tg-cam-tune" role="group" aria-label="Настройка кадра">
                <p className="tg-cam-tune-title">Кадр стоит неправильно?</p>
                <p className="tg-cam-tune-hint">
                  Поворачивайте кнопками, пока изображение не встанет ровно.
                  Настройка запомнится для этой камеры.
                </p>
                <div className="tg-cam-tune-diag">
                  <span>видео {view.videoW || "—"}×{view.videoH || "—"}</span>
                  <span>кадр {Math.round(view.frameW)}×{Math.round(view.frameH)}</span>
                  <span>авто {view.rotate}°</span>
                  <span>итог {turnLabel}°</span>
                  <span>iOS {iosVersion() || "—"}</span>
                </div>
                <div className="tg-cam-tune-actions">
                  <button type="button" onClick={() => turnFrame(-90)}>
                    <RotateCcw size={18} aria-hidden="true" /> −90°
                  </button>
                  <button type="button" onClick={() => turnFrame(90)}>
                    <RotateCw size={18} aria-hidden="true" /> +90°
                  </button>
                  <button
                    type="button"
                    aria-pressed={mirror}
                    onClick={toggleFrameMirror}
                  >
                    <FlipHorizontal size={18} aria-hidden="true" /> Зеркало
                  </button>
                  <button type="button" onClick={resetFrame}>
                    Сбросить
                  </button>
                </div>
                <button
                  type="button"
                  className="tg-cam-tune-done"
                  onClick={closeTuning}
                >
                  Готово
                </button>
              </div>
            )}
            {recording && (
              <div className="tg-cam-recbar" aria-hidden="true">
                <i style={{ transform: `scaleX(${recSeconds / MAX_VIDEO_SECONDS})` }} />
              </div>
            )}
          </div>

          <div className="tg-cam-dock" hidden={tuning}>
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
