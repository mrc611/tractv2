"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  Phone,
  PhoneOff,
  Video,
  VideoOff,
  Mic,
  MicOff,
  LoaderCircle,
  ShieldCheck,
  RotateCcw,
  AlertCircle,
  Volume2,
  VolumeX,
  ChevronDown,
} from "lucide-react";
import { api, type Person } from "@/lib/types";
import { haptic, stopHaptic, tapHaptic } from "@/lib/haptics";
import { Avatar, formatDuration } from "./ui";
export type CallTarget = {
  person: Person;
  video: boolean;
  chatId?: string;
  incomingId?: string;
};
export function CallDialog({
  target,
  meId,
  onClose,
}: {
  target: CallTarget;
  meId: string;
  onClose: () => void;
}) {
  const [phase, setPhase] = useState<
      | "ready"
      | "incoming"
      | "preparing"
      | "ringing"
      | "connecting"
      | "active"
      | "error"
      | "ended"
    >(target.incomingId ? "incoming" : "ready"),
    [error, setError] = useState(""),
    [muted, setMuted] = useState(false),
    [camera, setCamera] = useState(target.video),
    // Audio calls default to the earpiece (top speaker); video calls keep
    // the loudspeaker, since the phone is held away from the ear.
    [speaker, setSpeaker] = useState(target.video),
    [minimized, setMinimized] = useState(false),
    [seconds, setSeconds] = useState(0);
  const speakerRef = useRef(target.video);
  const wakeLock = useRef<WakeLockSentinel | null>(null);
  const pc = useRef<RTCPeerConnection | null>(null),
    local = useRef<MediaStream | null>(null),
    id = useRef(target.incomingId || ""),
    queue = useRef<RTCIceCandidateInit[]>([]),
    remoteRef = useRef<HTMLVideoElement>(null),
    localRef = useRef<HTMLVideoElement>(null),
    relayRef = useRef<HTMLAudioElement>(null),
    relayCtx = useRef<AudioContext | null>(null),
    seen = useRef(new Set<string>()),
    started = useRef(0),
    ended = useRef(false),
    alive = useRef(true),
    pollBusy = useRef(false),
    ringStart = useRef(0);
  useEffect(() => {
    const ringing = phase === "ringing" || phase === "incoming";
    if (!ringing) return;
    let context: AudioContext | null = null;
    try {
      const shared = (window as Window & { __tractAudio?: AudioContext })
        .__tractAudio;
      context = shared || new AudioContext();
      (window as Window & { __tractAudio?: AudioContext }).__tractAudio =
        context;
      void context.resume().catch(() => {});
    } catch {
      context = null;
    }
    const tone = (frequency: number, at: number, duration: number) => {
      if (!context) return;
      const oscillator = context.createOscillator(),
        gain = context.createGain();
      oscillator.type = "sine";
      oscillator.frequency.value = frequency;
      gain.gain.setValueAtTime(0.0001, at);
      gain.gain.exponentialRampToValueAtTime(0.07, at + 0.02);
      gain.gain.setValueAtTime(0.07, at + duration - 0.06);
      gain.gain.exponentialRampToValueAtTime(0.0001, at + duration);
      oscillator.connect(gain);
      gain.connect(context.destination);
      oscillator.start(at);
      oscillator.stop(at + duration);
    };
    const beep = () => {
      if (!context) return;
      const at = context.currentTime;
      if (phase === "incoming") {
        tone(740, at, 0.28);
        tone(560, at + 0.36, 0.28);
      } else {
        tone(425, at, 0.9);
      }
    };
    const vibrate = () => {
      haptic(phase === "incoming" ? [420, 260, 420] : [70]);
    };
    beep();
    vibrate();
    const audioTimer = window.setInterval(
      beep,
      phase === "incoming" ? 2400 : 4000,
    );
    const vibeTimer = window.setInterval(
      vibrate,
      phase === "incoming" ? 1600 : 4000,
    );
    return () => {
      window.clearInterval(audioTimer);
      window.clearInterval(vibeTimer);
      stopHaptic();
      void context?.close().catch(() => {});
    };
  }, [phase]);
  useEffect(() => {
    speakerRef.current = speaker;
    if (relayRef.current) relayRef.current.volume = speaker ? 1 : 0.35;
    if (remoteRef.current) remoteRef.current.volume = speaker ? 1 : 0.35;
  }, [speaker]);

  // Keep the screen awake while a call is open so the OS does not suspend
  // the page and drop the microphone / connection. Reacquire the lock when
  // the page becomes visible again, since the browser releases it on hide.
  useEffect(() => {
    let cancelled = false;
    const acquire = async () => {
      try {
        if ("wakeLock" in navigator) {
          const lock = await (navigator as Navigator & {
            wakeLock?: { request: (t: string) => Promise<WakeLockSentinel> };
          }).wakeLock?.request("screen");
          if (!cancelled && lock) wakeLock.current = lock;
          else lock?.release().catch(() => {});
        }
      } catch {
        /* Wake Lock is optional. */
      }
    };
    void acquire();
    const onVisible = () => {
      if (document.visibilityState === "visible") void acquire();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      cancelled = true;
      document.removeEventListener("visibilitychange", onVisible);
      wakeLock.current?.release().catch(() => {});
      wakeLock.current = null;
    };
  }, []);


  // Silent audio loop: keeps the audio pipeline alive in the background so the
  // browser does not suspend the tab and drop the microphone.
  useEffect(() => {
    let context: AudioContext | null = null;
    let oscillator: OscillatorNode | null = null;
    let gain: GainNode | null = null;
    let stopped = false;
    try {
      const shared = (window as Window & { __tractAudio?: AudioContext })
        .__tractAudio;
      context = shared || new AudioContext();
      (window as Window & { __tractAudio?: AudioContext }).__tractAudio =
        context;
      void context.resume().catch(() => {});
      oscillator = context.createOscillator();
      gain = context.createGain();
      gain.gain.value = 0.0001;
      oscillator.connect(gain);
      gain.connect(context.destination);
      oscillator.start();
    } catch {
      context = null;
    }
    const keepAlive = window.setInterval(() => {
      if (stopped) return;
      void context?.resume().catch(() => {});
    }, 5000);
    return () => {
      stopped = true;
      window.clearInterval(keepAlive);
      try {
        oscillator?.stop();
      } catch {
        /* Ignore. */
      }
      oscillator?.disconnect();
      gain?.disconnect();
      // Do not close the shared context.
    };
  }, []);

  // Video calls: move the remote picture to Picture-in-Picture when the app
  // is backgrounded or the call is minimized, so the caller stays visible.
  useEffect(() => {
    if (!target.video) return;
    const requestPip = async () => {
      const el = remoteRef.current;
      if (!el || !document.pictureInPictureEnabled) return;
      try {
        if (!document.pictureInPictureElement) await el.requestPictureInPicture();
      } catch {
        /* PiP is optional and may be blocked. */
      }
    };
    const exitPip = async () => {
      try {
        if (document.pictureInPictureElement) await document.exitPictureInPicture();
      } catch {
        /* PiP is optional. */
      }
    };
    const onVisibility = () => {
      if (document.hidden) void requestPip();
      else void exitPip();
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      void exitPip();
    };
  }, [target.video]);

  useEffect(() => {
    if (!target.video) return;
    const el = remoteRef.current;
    if (!el || !document.pictureInPictureEnabled) return;
    if (minimized) void el.requestPictureInPicture().catch(() => {});
    else if (document.pictureInPictureElement === el)
      void document.exitPictureInPicture().catch(() => {});
  }, [minimized, target.video]);

  const stop = useCallback(() => {
    local.current?.getTracks().forEach((t) => t.stop());
    local.current = null;
    pc.current?.close();
    pc.current = null;
  }, []);
  const finish = useCallback(
    async (decline = false) => {
      if (ended.current) return;
      ended.current = true;
      stop();
      if (id.current)
        await api("call-end", {
          id: id.current,
          decline,
          duration: started.current
            ? Math.floor((Date.now() - started.current) / 1000)
            : 0,
        }).catch(() => {});
    },
    [stop],
  );
  useEffect(() => {
    alive.current = true;
    // Declare a call session so mobile OS routes audio to the earpiece by
    // default (iOS Safari). Restore the previous type on unmount.
    const nav = navigator as Navigator & { audioSession?: { type: string } };
    const previousType = nav.audioSession?.type;
    try {
      if (nav.audioSession) nav.audioSession.type = "play-and-record";
    } catch {
      /* Audio session API is optional. */
    }
    return () => {
      alive.current = false;
      try {
        relayCtx.current?.close().catch(() => {});
        relayCtx.current = null;
      } catch {
        /* ignore */
      }
      try {
        const nav2 = navigator as Navigator & { audioSession?: { type: string } };
        if (nav2.audioSession && previousType) nav2.audioSession.type = previousType;
      } catch {
        /* Audio session API is optional. */
      }
      stop();
      if (id.current && !ended.current) void finish();
    };
  }, [finish, stop]);
  async function start() {
    setError("");
    setPhase("preparing");
    if (!target.incomingId) {
      if (id.current && !ended.current) await finish();
      id.current = "";
    }
    queue.current = [];
    seen.current.clear();
    // eslint-disable-next-line react-hooks/purity
    ringStart.current = Date.now();
    started.current = 0;
    ended.current = false;
    try {
      if (
        !navigator.mediaDevices?.getUserMedia ||
        typeof RTCPeerConnection === "undefined"
      )
        throw new Error(
          "Для звонков нужен современный браузер и соединение HTTPS.",
        );
      // On Android Chrome the WebRTC audio route follows the chosen input
      // device: an earpiece input routes output to the earpiece. Pick the
      // device that matches the requested speaker state.
      const audioDeviceId = await pickAudioInput(speakerRef.current);
      const audioConstraints: MediaTrackConstraints = audioDeviceId
        ? {
            deviceId: { exact: audioDeviceId },
            echoCancellation: true,
            noiseSuppression: true,
          }
        : { echoCancellation: true, noiseSuppression: true };
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: audioConstraints,
        video: target.video
          ? { facingMode: "user", width: 640, height: 480 }
          : false,
      });
      if (!alive.current) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }
      local.current = stream;
      if (localRef.current) localRef.current.srcObject = stream;
      const config = await api("ice-config");
      const conn = new RTCPeerConnection({
        iceServers: config.iceServers,
        iceCandidatePoolSize: 2,
        bundlePolicy: "max-bundle",
        rtcpMuxPolicy: "require",
      });
      pc.current = conn;
      stream.getTracks().forEach((t) => conn.addTrack(t, stream));
      conn.ontrack = (e) => {
        const stream = e.streams[0] || new MediaStream([e.track]);
        if (remoteRef.current) {
          remoteRef.current.srcObject = stream;
          // Audio is played through the Web Audio relay so setSinkId works on
          // iOS (direct WebRTC-track audio ignores setSinkId there).
          remoteRef.current.muted = true;
          void remoteRef.current.play().catch(() => {});
        }
        try {
          const AudioCtx =
            window.AudioContext ||
            (window as Window & { webkitAudioContext?: typeof AudioContext })
              .webkitAudioContext;
          if (!AudioCtx) throw new Error("no audio context");
          const ctx = new AudioCtx();
          relayCtx.current = ctx;
          const source = ctx.createMediaStreamSource(stream);
          const dest = ctx.createMediaStreamDestination();
          source.connect(dest);
          if (relayRef.current) {
            relayRef.current.srcObject = dest.stream;
            relayRef.current.volume = speakerRef.current ? 1 : 0.35;
            void relayRef.current.play().catch(() => {});
          }
          void ctx.resume().catch(() => {});
        } catch {
          /* Fall back to the video element audio. */
          if (remoteRef.current) remoteRef.current.muted = false;
        }
        void applyOutputRoute(speakerRef.current);
      };
      conn.onicecandidate = (e) => {
        if (!e.candidate) return;
        const candidate = e.candidate.toJSON();
        if (id.current)
          void api("call-ice", { id: id.current, candidate }).catch(() => {});
        else queue.current.push(candidate);
      };
      conn.onconnectionstatechange = () => {
        if (!alive.current) return;
        if (conn.connectionState === "connected") {
          started.current = Date.now();
          setPhase("active");
        } else if (conn.connectionState === "failed") {
          setError(
            "Не удалось установить соединение. Проверьте сеть. Для некоторых сетей требуется TURN-сервер.",
          );
          setPhase("error");
          void finish();
        }
      };
      if (target.incomingId) {
        const c = await api("call-status", { id: id.current });
        await conn.setRemoteDescription(c.offer);
        const answer = await conn.createAnswer();
        await conn.setLocalDescription(answer);
        await api("call-answer", { id: id.current, sdp: answer.sdp });
        setPhase("connecting");
      } else {
        const offer = await conn.createOffer();
        await conn.setLocalDescription(offer);
        const r = await api("call-start", {
          chatId: target.chatId,
          callee: target.person.id,
          video: target.video,
          sdp: offer.sdp,
        });
        id.current = r.id;
        await Promise.all(
          queue.current
            .splice(0)
            .map((candidate) => api("call-ice", { id: id.current, candidate })),
        );
        // eslint-disable-next-line react-hooks/purity
        ringStart.current = Date.now();
        setPhase("ringing");
      }
    } catch (e) {
      stop();
      const err = e as Error;
      setError(
        err.name === "NotAllowedError"
          ? "Доступ к микрофону или камере не разрешён. Включите разрешения для этого сайта и повторите звонок."
          : err.name === "NotFoundError"
            ? "Микрофон или камера не найдены. Подключите устройство и попробуйте снова."
            : [
                  "InvalidAccessError",
                  "OperationError",
                  "InvalidModificationError",
                ].includes(err.name)
              ? "Не удалось согласовать параметры звонка. Завершите вызов и попробуйте снова."
              : err.message,
      );
      setPhase("error");
    }
  }
  useEffect(() => {
    const timer = setInterval(async () => {
      if (!id.current || ended.current || pollBusy.current) return;
      pollBusy.current = true;
      try {
        const c = await api("call-status", { id: id.current });
        if (!alive.current) return;
        if (
          ["ended", "missed", "declined", "cancelled"].includes(c.status)
        ) {
          ended.current = true;
          stop();
          setError(
            c.status === "declined"
              ? "Собеседник отклонил звонок"
              : c.status === "missed"
                ? "Нет ответа"
                : c.status === "cancelled"
                  ? "Звонок отменён"
                  : "Разговор завершён",
          );
          setPhase("ended");
          return;
        }
        if (
          (phase === "ringing" || phase === "incoming") &&
          Date.now() - new Date(c.createdAt).getTime() > 55000
        ) {
          await finish();
          setError("Собеседник пока не ответил");
          setPhase("ended");
          return;
        }
        const conn = pc.current;
        if (!conn) return;
        if (c.answer && !conn.remoteDescription) {
          await conn.setRemoteDescription(c.answer);
          setPhase("connecting");
        }
        if (conn.remoteDescription)
          for (const candidate of c.candidates as {
            from: string;
            data: RTCIceCandidateInit;
          }[]) {
            const key = JSON.stringify(candidate);
            if (candidate.from !== meId && !seen.current.has(key)) {
              seen.current.add(key);
              await conn.addIceCandidate(candidate.data).catch(() => {});
            }
          }
        if (phase === "connecting" && Date.now() - ringStart.current > 30000) {
          await finish();
          setError(
            "Не удалось соединить устройства за 30 секунд. Если вы в мобильной сети, нужен TURN-сервер: проверьте TURN_URLS и открытые порты.",
          );
          setPhase("error");
        }
        if (started.current)
          setSeconds(Math.floor((Date.now() - started.current) / 1000));
      } catch {
        /* A temporary signaling interruption must not stop an established call. */
      } finally {
        pollBusy.current = false;
      }
    }, 700);
    return () => clearInterval(timer);
  }, [phase, finish, meId, stop]);
  async function pickAudioInput(speakerOn: boolean): Promise<string | undefined> {
    // iOS routing is handled by the audio session type; do not touch input
    // devices there, since labels are unavailable and switching can break.
    const ios =
      /iPhone|iPad|iPod/.test(navigator.userAgent) ||
      (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
    if (ios) return undefined;
    if (!navigator.mediaDevices?.enumerateDevices) return undefined;
    try {
      // Labels are only available after permission has been granted.
      const probe = await navigator.mediaDevices.getUserMedia({ audio: true });
      probe.getTracks().forEach((t) => t.stop());
      const devices = await navigator.mediaDevices.enumerateDevices();
      const inputs = devices.filter((d) => d.kind === "audioinput");
      const label = (d: MediaDeviceInfo) => (d.label || "").toLowerCase();
      const earpiece = inputs.find(
        (d) =>
          label(d).includes("earpiece") ||
          label(d).includes("ear piece") ||
          label(d).includes("receiver"),
      );
      const speakerphone = inputs.find(
        (d) =>
          label(d).includes("speakerphone") ||
          label(d).includes("speaker phone") ||
          label(d).includes("loud"),
      );
      const fallback =
        inputs.find((d) => label(d).includes("default")) || inputs[0];
      const chosen = speakerOn
        ? speakerphone || fallback
        : earpiece || fallback;
      return chosen?.deviceId;
    } catch {
      return undefined;
    }
  }

  async function switchAudioRoute(speakerOn: boolean) {
    const conn = pc.current;
    if (!conn || !local.current) {
      if (remoteRef.current) remoteRef.current.volume = speakerOn ? 1 : 0.35;
      return;
    }
    const newDeviceId = await pickAudioInput(speakerOn);
    if (!newDeviceId) {
      if (remoteRef.current) remoteRef.current.volume = speakerOn ? 1 : 0.35;
      return;
    }
    try {
      const newStream = await navigator.mediaDevices.getUserMedia({
        audio: {
          deviceId: { exact: newDeviceId },
          echoCancellation: true,
          noiseSuppression: true,
        },
        video: false,
      });
      const newTrack = newStream.getAudioTracks()[0];
      const oldTrack = local.current.getAudioTracks()[0];
      if (newTrack && oldTrack) {
        const sender = conn
          .getSenders()
          .find((s) => s.track?.kind === "audio");
        if (sender) await sender.replaceTrack(newTrack);
        oldTrack.stop();
        local.current.removeTrack(oldTrack);
        local.current.addTrack(newTrack);
      }
      newStream.getTracks().forEach((t) => {
        if (t !== newTrack) t.stop();
      });
      if (localRef.current) localRef.current.srcObject = local.current;
      if (remoteRef.current) remoteRef.current.volume = 1;
    } catch {
      if (remoteRef.current) remoteRef.current.volume = speakerOn ? 1 : 0.35;
    }
  }

  async function applyOutputRoute(speakerOn: boolean) {
    const el = relayRef.current || remoteRef.current;
    if (!el) return;
    // Android routing is handled by switchAudioRoute (input device). Only iOS
    // needs setSinkId here.
    const ios =
      /iPhone|iPad|iPod/.test(navigator.userAgent) ||
      (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
    if (!ios) return;
    if (typeof el.setSinkId !== "function") {
      el.volume = speakerOn ? 1 : 0.35;
      return;
    }
    try {
      // iOS only applies setSinkId to streams with more than one audio track.
      const stream = el.srcObject as MediaStream | null;
      if (stream && stream.getAudioTracks().length === 1) {
        const track = stream.getAudioTracks()[0];
        el.srcObject = new MediaStream([track, track.clone()]);
      }
      const devices = await navigator.mediaDevices.enumerateDevices();
      const outputs = devices.filter((d) => d.kind === "audiooutput");
      const label = (d: MediaDeviceInfo) => (d.label || "").toLowerCase();
      let chosen: MediaDeviceInfo | undefined;
      if (speakerOn) {
        chosen = outputs.find(
          (d) => label(d).includes("speaker") || label(d).includes("loud"),
        );
      } else {
        chosen = outputs.find(
          (d) =>
            label(d).includes("receiver") ||
            label(d).includes("earpiece") ||
            label(d).includes("ear"),
        );
      }
      if (!chosen)
        chosen =
          outputs.find((d) => label(d).includes("default")) || outputs[0];
      if (chosen?.deviceId !== undefined) await el.setSinkId(chosen.deviceId);
      el.volume = 1;
    } catch {
      el.volume = speakerOn ? 1 : 0.35;
    }
  }

  const close = useCallback(() => {
    void finish(phase === "incoming");
    onClose();
  }, [finish, phase, onClose]);

  // Media Session: keep the OS audio focus and expose hang-up control so the
  // call is treated as an active call in the background.
  useEffect(() => {
    if (!("mediaSession" in navigator)) return;
    const ms = navigator.mediaSession;
    try {
      ms.metadata = new MediaMetadata({
        title: target.person.name,
        artist: target.video ? "Видеозвонок" : "Аудиозвонок",
        album: "Tract",
      });
    } catch {
      /* MediaMetadata is optional. */
    }
    const hangup = () => {
      tapHaptic();
      close();
    };
    try {
      ms.setActionHandler("hangup" as MediaSessionAction, hangup);
    } catch {
      /* Action may be unsupported. */
    }
    ms.playbackState = "playing";
    return () => {
      try {
        ms.setActionHandler("hangup" as MediaSessionAction, null);
      } catch {
        /* Ignore. */
      }
      ms.playbackState = "none";
    };
  }, [target.person.name, target.video, close]);
  const active = ["preparing", "ringing", "connecting", "active"].includes(
    phase,
  );
  const videoLive =
    target.video && ["connecting", "active"].includes(phase);
  return (
    <>
    <section
      className={
        "call-screen " +
        (videoLive ? "video-live " : "") +
        (minimized ? "minimized" : "")
      }
      role="dialog"
      aria-modal="true"
      aria-label={target.video ? "Видеозвонок" : "Аудиозвонок"}
    >
      <div
        className="call-bg"
        aria-hidden="true"
        style={
          target.person.avatar
            ? { backgroundImage: `url("${target.person.avatar}")` }
            : undefined
        }
      />
      <div className="call-surface">
        <div className="call-topbar">
          <button
            type="button"
            className="call-topbar-btn"
            aria-label="Свернуть звонок"
            disabled={!active}
            onClick={() => setMinimized(true)}
          >
            <ChevronDown size={26} />
          </button>
          <span className="call-topbar-title">
            {target.video ? "Видеозвонок" : "Аудиозвонок"}
          </span>
          <span className="call-topbar-btn" aria-hidden="true" />
        </div>
        <div className="call-person">
          <div
            className={
              "call-avatar " +
              (phase === "ringing" || phase === "incoming" ? "ringing" : "")
            }
          >
            <Avatar
              src={target.person.avatar}
              name={target.person.name}
              size={132}
            />
          </div>
          <h3>{target.person.name}</h3>
          <p className="call-status">
          {phase === "incoming"
            ? "Входящий звонок"
            : phase === "preparing"
              ? "Подключаем устройства…"
              : phase === "ringing"
                ? "Звоним…"
                : phase === "connecting"
                  ? "Соединяем…"
                  : phase === "active"
                    ? formatDuration(seconds)
                    : phase === "ready"
                      ? "Всё готово к звонку"
                      : phase === "ended"
                        ? error
                        : "Не удалось начать звонок"}
          </p>
        </div>
        <div
          className={
            "video-area " +
            (target.video && ["connecting", "active"].includes(phase)
              ? "shown"
              : "")
          }
        >
          <video
            ref={remoteRef}
            autoPlay
            playsInline
            className="remote-video"
          />
          <video
            ref={localRef}
            autoPlay
            muted
            playsInline
            className="local-video"
          />
        </div>
        {phase === "error" && (
          <div className="call-error">
            <AlertCircle size={18} />
            <p>{error}</p>
          </div>
        )}
        <div className="call-controls">
          {phase === "incoming" && (
            <>
              <button
                type="button"
                className="call-btn decline"
                aria-label="Отклонить звонок"
                onClick={() => {
                  tapHaptic();
                  close();
                }}
              >
                <span className="call-btn-icon">
                  <PhoneOff size={26} />
                </span>
                <small>Отклонить</small>
              </button>
              <button
                type="button"
                className="call-btn accept"
                aria-label="Принять звонок"
                onClick={() => {
                  tapHaptic();
                  void start();
                }}
              >
                <span className="call-btn-icon">
                  <Phone size={26} />
                </span>
                <small>Принять</small>
              </button>
            </>
          )}
          {active && phase !== "incoming" && (
            <>
              <button
                type="button"
                className={"call-btn" + (muted ? " off" : "")}
                aria-label={muted ? "Включить микрофон" : "Выключить микрофон"}
                onClick={() => {
                  tapHaptic();
                  local.current
                    ?.getAudioTracks()
                    .forEach((t) => (t.enabled = muted));
                  setMuted(!muted);
                }}
              >
                <span className="call-btn-icon">
                  {muted ? <MicOff size={24} /> : <Mic size={24} />}
                </span>
                <small>Микрофон</small>
              </button>
              <button
                type="button"
                className={"call-btn" + (speaker ? "" : " off")}
                aria-label={
                  speaker
                    ? "Выключить громкую связь"
                    : "Включить громкую связь"
                }
                onClick={() => {
                  tapHaptic();
                  const next = !speaker;
                  setSpeaker(next);
                  void switchAudioRoute(next);
                  void applyOutputRoute(next);
                }}
              >
                <span className="call-btn-icon">
                  {speaker ? <Volume2 size={24} /> : <VolumeX size={24} />}
                </span>
                <small>Динамик</small>
              </button>
              {target.video && (
                <button
                  type="button"
                  className={"call-btn" + (camera ? "" : " off")}
                  aria-label="Переключить камеру"
                  onClick={() => {
                    tapHaptic();
                    local.current
                      ?.getVideoTracks()
                      .forEach((t) => (t.enabled = !camera));
                    setCamera(!camera);
                  }}
                >
                  <span className="call-btn-icon">
                    {camera ? <Video size={24} /> : <VideoOff size={24} />}
                  </span>
                  <small>Камера</small>
                </button>
              )}
              <button
                type="button"
                className="call-btn hangup"
                aria-label="Завершить звонок"
                onClick={() => {
                  tapHaptic();
                  close();
                }}
              >
                <span className="call-btn-icon">
                  <PhoneOff size={26} />
                </span>
                <small>Завершить</small>
              </button>
            </>
          )}
          {(phase === "ready" || phase === "error") && (
            <>
              <button
                type="button"
                className="call-btn accept"
                aria-label={
                  phase === "error" ? "Повторить звонок" : "Позвонить"
                }
                onClick={() => {
                  tapHaptic();
                  void start();
                }}
              >
                <span className="call-btn-icon">
                  {phase === "error" ? (
                    <RotateCcw size={26} />
                  ) : target.video ? (
                    <Video size={26} />
                  ) : (
                    <Phone size={26} />
                  )}
                </span>
                <small>{phase === "error" ? "Повторить" : "Позвонить"}</small>
              </button>
              <button
                type="button"
                className="call-btn hangup"
                aria-label="Закрыть"
                onClick={() => {
                  tapHaptic();
                  close();
                }}
              >
                <span className="call-btn-icon">
                  <PhoneOff size={26} />
                </span>
                <small>Закрыть</small>
              </button>
            </>
          )}
          {phase === "ended" && (
            <button
              type="button"
              className="call-btn accept"
              aria-label="Закрыть"
              onClick={onClose}
            >
              <span className="call-btn-icon">
                <Phone size={26} />
              </span>
              <small>Закрыть</small>
            </button>
          )}
        </div>
        <div className="call-security">
          <ShieldCheck size={13} /> Прямое соединение WebRTC
        </div>
      </div>
    </section>
    <audio ref={relayRef} autoPlay playsInline style={{ display: "none" }} />
    {minimized && (
      <button
        className="call-mini"
        onClick={() => setMinimized(false)}
        aria-label="Развернуть звонок"
      >
        <Avatar
          src={target.person.avatar}
          name={target.person.name}
          size={32}
        />
        <span>
          <strong>{target.person.name}</strong>
          <small>
            {phase === "active"
              ? formatDuration(seconds)
              : phase === "connecting"
                ? "Соединение…"
                : "Звонок"}
          </small>
        </span>
        <i>Развернуть</i>
      </button>
    )}
    </>
  );
}
