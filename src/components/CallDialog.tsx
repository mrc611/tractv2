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
  ChevronDown,
  SwitchCamera,
} from "lucide-react";
import { api, type Person } from "@/lib/types";
import { haptic, stopHaptic, tapHaptic } from "@/lib/haptics";
import { Avatar, formatDuration } from "./ui";

// One audio context for the whole app: ringtones and the keep-alive share it.
// A closed context must never be reused, so every caller goes through here.
function sharedAudio(): AudioContext | null {
  try {
    const w = window as Window & {
      __tractAudio?: AudioContext;
      webkitAudioContext?: typeof AudioContext;
    };
    if (!w.__tractAudio || w.__tractAudio.state === "closed") {
      const Ctx = window.AudioContext || w.webkitAudioContext;
      if (!Ctx) return null;
      w.__tractAudio = new Ctx();
    }
    void w.__tractAudio.resume().catch(() => {});
    return w.__tractAudio;
  } catch {
    return null;
  }
}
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
    [videoFacing, setVideoFacing] = useState<"user" | "environment">("user"),
    [flipping, setFlipping] = useState(false),
    [seconds, setSeconds] = useState(0);
  const speakerRef = useRef(target.video);
  // Remote sound goes through a Web Audio graph into one <audio> element:
  // iOS 26 ignores setSinkId on an element that plays a WebRTC stream
  // directly, but honours it on the graph's output stream.
  const outCtx = useRef<AudioContext | null>(null),
    outSource = useRef<MediaStreamAudioSourceNode | null>(null),
    outMix = useRef<MediaStreamAudioDestinationNode | null>(null);
  const wakeLock = useRef<WakeLockSentinel | null>(null);
  const pc = useRef<RTCPeerConnection | null>(null),
    local = useRef<MediaStream | null>(null),
    id = useRef(target.incomingId || ""),
    queue = useRef<RTCIceCandidateInit[]>([]),
    remoteRef = useRef<HTMLVideoElement>(null),
    localRef = useRef<HTMLVideoElement>(null),
    relayRef = useRef<HTMLAudioElement>(null),
    seen = useRef(new Set<string>()),
    started = useRef(0),
    ended = useRef(false),
    alive = useRef(true),
    pollBusy = useRef(false),
    ringStart = useRef(0);
  useEffect(() => {
    const ringing = phase === "ringing" || phase === "incoming";
    if (!ringing) return;
    const context = sharedAudio();
    const tone = (frequency: number, at: number, duration: number) => {
      if (!context || context.state === "closed") return;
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
      // The context is shared with later calls; closing it here would leave a
      // dead context behind and silence every following ringtone.
    };
  }, [phase]);
  useEffect(() => {
    speakerRef.current = speaker;
    if (relayRef.current) relayRef.current.volume = speaker ? 1 : 0.35;
    if (remoteRef.current) remoteRef.current.volume = speaker ? 1 : 0.35;
  }, [speaker]);

  // Release the Web Audio graph with the call; the ringtone context is a
  // different one and must stay open.
  useEffect(
    () => () => {
      try {
        outSource.current?.disconnect();
        outMix.current?.disconnect();
        void outCtx.current?.close();
      } catch {
        /* Already closed. */
      }
      outCtx.current = null;
      outSource.current = null;
      outMix.current = null;
    },
    [],
  );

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
    const context = sharedAudio();
    let oscillator: OscillatorNode | null = null;
    let gain: GainNode | null = null;
    let stopped = false;
    try {
      if (!context) throw new Error("no audio context");
      void context.resume().catch(() => {});
      oscillator = context.createOscillator();
      gain = context.createGain();
      gain.gain.value = 0.0001;
      oscillator.connect(gain);
      gain.connect(context.destination);
      oscillator.start();
    } catch {
      /* Another tab or the OS may keep audio busy; the call itself still works. */
    }
    const keepAlive = window.setInterval(() => {
      if (stopped) return;
      void sharedAudio()?.resume().catch(() => {});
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
      // One output mechanism only: the remote stream goes through Web Audio
      // and setSinkId picks the loudspeaker or the earpiece. The microphone
      // stays on the browser default, so no two routers can fight each other.
      // Overlap TURN credential retrieval with the permission prompt.
      // Keep the audio path intact if camera permissions take time.
      const ice = api("ice-config").then(config => ({config}), error => ({error}));
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
        video: target.video
          ? { facingMode: "user", width: {ideal:1280}, height: {ideal:720}, frameRate: {ideal:24, max:30} }
          : false,
      });
      if (!alive.current) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }
      local.current = stream;
      if (localRef.current) localRef.current.srcObject = stream;
      const result = await ice;
      if (!alive.current || ended.current) { stream.getTracks().forEach(t => t.stop()); return; }
      if ("error" in result) throw result.error;
      const {config} = result;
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
        // The video element only shows the picture and stays muted: its audio
        // route cannot follow setSinkId. Sound always goes through the audio
        // element, which plays every remote track directly (no Web Audio step
        // that can stay suspended and leave the call silent).
        if (remoteRef.current) {
          remoteRef.current.srcObject = stream;
          remoteRef.current.muted = true;
          void remoteRef.current.play().catch(() => {});
        }
        playRemoteAudio(stream);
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
    }, phase === "active" ? 700 : 300);
    return () => clearInterval(timer);
  }, [phase, finish, meId, stop]);
  // Route the remote stream through Web Audio into a single <audio> element.
  // A plain setSinkId on an element that plays a WebRTC stream is ignored on
  // iOS 26; on the graph's own stream it follows the selected output device.
  function playRemoteAudio(stream: MediaStream) {
    const audio = relayRef.current;
    const audioTracks = stream.getAudioTracks();
    if (!audio || !audioTracks.length) return;
    const plain = new MediaStream(audioTracks);
    try {
      const w = window as Window & {
        webkitAudioContext?: typeof AudioContext;
      };
      const Ctx = window.AudioContext || w.webkitAudioContext;
      if (!Ctx) throw new Error("no audio context");
      if (!outCtx.current || outCtx.current.state === "closed")
        outCtx.current = new Ctx();
      const ctx = outCtx.current;
      void ctx.resume().catch(() => {});
      try {
        outSource.current?.disconnect();
        outMix.current?.disconnect();
      } catch {
        /* Previous graph may be gone already. */
      }
      const source = ctx.createMediaStreamSource(plain);
      const mix = ctx.createMediaStreamDestination();
      source.connect(mix);
      outSource.current = source;
      outMix.current = mix;
      audio.srcObject = mix.stream;
    } catch {
      // No Web Audio: play the tracks directly. Sound still works, only the
      // output device cannot be chosen.
      audio.srcObject = plain;
    }
    audio.volume = speakerRef.current ? 1 : 0.35;
    void audio.play().catch(() => {});
    void applyOutputRoute(speakerRef.current);
  }

  // speakerOn=true is the loudspeaker (default output, setSinkId("")),
  // false is the earpiece/receiver next to the ear. Must be called from a
  // user gesture on iOS so the audio context is allowed to resume.
  async function applyOutputRoute(speakerOn: boolean) {
    const el = relayRef.current;
    if (!el) return;
    void outCtx.current?.resume().catch(() => {});
    el.volume = speakerOn ? 1 : 0.35;
    if (typeof el.setSinkId !== "function") return;
    try {
      if (speakerOn) {
        await el.setSinkId("");
        return;
      }
      const devices = await navigator.mediaDevices.enumerateDevices();
      const outputs = devices.filter((d) => d.kind === "audiooutput");
      const label = (d: MediaDeviceInfo) => (d.label || "").toLowerCase();
      const earpiece = outputs.find(
        (d) =>
          /receiver|earpiece|ear piece|iphone/.test(label(d)) &&
          !/speaker/.test(label(d)),
      );
      if (earpiece) await el.setSinkId(earpiece.deviceId);
      // No earpiece in the list (some Android builds hide it): keep the
      // current route and rely on the lower volume.
    } catch {
      /* setSinkId may reject without a user gesture; volume stays. */
    }
  }

  // Front/back camera switch. Only the video track is replaced, so the call
  // keeps running with the same peer connection and the same audio track.
  async function flipCamera() {
    const conn = pc.current;
    const stream = local.current;
    if (!conn || !stream || flipping) return;
    const track = stream.getVideoTracks()[0];
    const sender = conn.getSenders().find((s) => s.track?.kind === "video");
    if (!track || !sender) return;
    const settings = track.getSettings() as MediaTrackSettings & {
      facingMode?: string;
    };
    const current = settings.facingMode || videoFacing;
    const next = current === "user" ? "environment" : "user";
    setFlipping(true);
    try {
      const fresh = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: { facingMode: { exact: next }, width: 1280, height: 720 },
      });
      const nextTrack = fresh.getVideoTracks()[0];
      if (!nextTrack) {
        fresh.getTracks().forEach((t) => t.stop());
        return;
      }
      nextTrack.enabled = camera;
      await sender.replaceTrack(nextTrack);
      stream.removeTrack(track);
      track.stop();
      stream.addTrack(nextTrack);
      if (localRef.current) localRef.current.srcObject = stream;
      setVideoFacing(next);
    } catch {
      // A desktop with one camera rejects the exact constraint; keep the
      // current track and report nothing, the call is unaffected.
    } finally {
      setFlipping(false);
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
            className={
              "local-video" + (videoFacing === "user" ? " mirrored" : "")
            }
          />
          {videoLive && (
            <button
              type="button"
              className="call-flip"
              aria-label={
                videoFacing === "user"
                  ? "Переключить на заднюю камеру"
                  : "Переключить на фронтальную камеру"
              }
              disabled={flipping}
              onClick={() => {
                tapHaptic();
                void flipCamera();
              }}
            >
              {flipping ? (
                <LoaderCircle size={20} className="spin" />
              ) : (
                <SwitchCamera size={20} />
              )}
            </button>
          )}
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
              {target.video && (
                <button
                  type="button"
                  className={"call-btn" + (camera ? "" : " off")}
                  aria-label={camera ? "Выключить камеру" : "Включить камеру"}
                  aria-pressed={!camera}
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
                  <small>{camera ? "Камера" : "Камера off"}</small>
                </button>
              )}
              <button
                type="button"
                className={"call-btn" + (muted ? " off" : "")}
                aria-label={muted ? "Включить микрофон" : "Выключить микрофон"}
                aria-pressed={muted}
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
                className="call-btn hangup"
                aria-label="Завершить звонок"
                onClick={() => {
                  tapHaptic();
                  close();
                }}
              >
                <span className="call-btn-icon">
                  <PhoneOff size={28} />
                </span>
                <small>Завершить</small>
              </button>
              <button
                type="button"
                className={"call-btn" + (speaker ? "" : " off")}
                aria-pressed={!speaker}
                aria-label={
                  speaker
                    ? "Переключить звук в ухо"
                    : "Включить громкую связь"
                }
                onClick={() => {
                  tapHaptic();
                  const next = !speaker;
                  setSpeaker(next);
                  // Runs inside the tap: iOS only allows the audio context to
                  // resume and setSinkId from a user gesture. This is the only
                  // route switch; the microphone is never touched.
                  void applyOutputRoute(next);
                }}
              >
                <span className="call-btn-icon">
                  {speaker ? <Volume2 size={24} /> : <Phone size={24} />}
                </span>
                <small>{speaker ? "Динамик" : "Ухо"}</small>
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
