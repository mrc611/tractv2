"use client";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import gsap from "gsap";
import {
  CheckCheck,
  Check,
  Clock3,
  Play,
  Pause,
  Reply,
  Bookmark,
  Pin,
  Pencil,
  Trash2,
  FileText,
  Download,
  Forward,
  AlignLeft,
  LockKeyhole,
  Copy,
  ChevronDown,
} from "lucide-react";
import type { Message, Person } from "@/lib/types";
import { time } from "@/lib/types";
import { Avatar, formatDuration } from "./ui";
import { decrypt } from "@/lib/secret";
import { haptic } from "@/lib/haptics";
const heights = Array.from({ length: 54 }, (_, i) =>
  Math.round(
    4 +
      Math.abs(Math.sin(i * 1.9) * Math.cos(i * 0.39)) * 22 +
      Math.abs(Math.sin(i * 0.22)) * 7,
  ),
);
function Voice({
  message: m,
  onError,
}: {
  message: Message;
  onError: (s: string) => void;
}) {
  const audio = useRef<HTMLAudioElement>(null),
    [playing, setPlaying] = useState(false),
    [elapsed, setElapsed] = useState(0),
    [progress, setProgress] = useState(0),
    [transcript, setTranscript] = useState(false);
  const fail = () => {
    setPlaying(false);
    // Playback can fail because the relay expired or the browser cannot decode
    // the recording. Never pretend a transcript opened: voice messages carry
    // no transcription, only an optional caption.
    if (m.text) setTranscript(true);
    onError(
      m.text
        ? "Не удалось воспроизвести запись. Ниже текст сообщения."
        : "Не удалось воспроизвести запись. Попробуйте открыть сообщение позже.",
    );
  };
  useEffect(
    () => () => {
      audio.current?.pause();
    },
    [],
  );
  return (
    <div className="voice-message">
      <div className="voice-line">
        <button
          className="voice-play"
          aria-label={
            playing
              ? "Приостановить запись"
              : "Воспроизвести голосовое сообщение"
          }
          onClick={() => {
            const a = audio.current;
            if (!a) return;
            if (playing) a.pause();
            else a.play().catch(fail);
          }}
        >
          {playing ? (
            <Pause size={17} fill="currentColor" />
          ) : (
            <Play size={18} fill="currentColor" />
          )}
        </button>
        <div className="voice-track">
          <div className="waveform" aria-hidden="true">
            {heights.map((h, i) => (
              <i
                key={i}
                className={i / heights.length < progress ? "played" : ""}
                style={{ height: h }}
              />
            ))}
          </div>
          <span>{formatDuration(playing ? elapsed : m.duration)}</span>
        </div>
        {m.text && (
          <button
            className="transcript-button"
            title="Текст сообщения"
            aria-label="Показать текст сообщения"
            onClick={() => setTranscript(!transcript)}
          >
            <AlignLeft size={13} />
          </button>
        )}
      </div>
      <audio
        ref={audio}
        src={m.media || undefined}
        preload="none"
        playsInline
        onPlay={() => setPlaying(true)}
        onError={fail}
        onPause={() => setPlaying(false)}
        onTimeUpdate={() => {
          const current = audio.current?.currentTime || 0;
          setElapsed(Math.floor(current));
          setProgress(current / (audio.current?.duration || 1));
        }}
        onEnded={() => {
          setPlaying(false);
          setElapsed(0);
          setProgress(0);
        }}
      />
      {transcript && <p className="transcript">{m.text}</p>}
    </div>
  );
}
export type MessageActions = {
  forward: (m: Message) => void;
  reply: (m: Message, text: string) => void;
  edit: (m: Message, text: string) => void;
  remove: (m: Message) => void;
  save: (m: Message) => void;
  pin: (m: Message) => void;
  react: (m: Message, emoji: string) => void;
  photo: (m: Message) => void;
  notice: (s: string) => void;
};
export default function ChatMessage({
  message: m,
  person,
  meId,
  group,
  peerKey,
  actions,
  reply,
  replyAuthor,
  showAvatar = true,
  read = true,
  selecting = false,
  selected = false,
  onSelect,
}: {
  message: Message;
  person?: Person;
  meId: string;
  group: boolean;
  peerKey: string | null;
  actions: MessageActions;
  reply?: Message;
  replyAuthor?: string;
  showAvatar?: boolean;
  read?: boolean;
  selecting?: boolean;
  selected?: boolean;
  onSelect?: () => void;
}) {
  const own = m.senderId === meId,
    [menu, setMenu] = useState(false),
    [more, setMore] = useState(false),
    [decoded, setDecoded] = useState<{
      id: string;
      text: string;
      failed: boolean;
    } | null>(null);
  const menuRef = useRef<HTMLDivElement>(null),
    barRef = useRef<HTMLDivElement>(null),
    previewRef = useRef<HTMLDivElement>(null),
    actionsRef = useRef<HTMLDivElement>(null),
    press = useRef<number | undefined>(undefined),
    openedAt = useRef(0);
  const beginPress = () => {
    if (selecting) return;
    window.clearTimeout(press.current);
    press.current = window.setTimeout(() => {
      setMenu(true);
      haptic(15);
    }, 420);
  };
  const endPress = () => {
    window.clearTimeout(press.current);
    press.current = undefined;
  };
  useEffect(() => {
    if (!m.encrypted) return;
    let active = true;
    decrypt(meId, peerKey, m.chatId, m.text)
      .then((text) => {
        if (active) setDecoded({ id: m.id, text, failed: false });
      })
      .catch(() => {
        if (active)
          setDecoded({
            id: m.id,
            text: "Сообщение доступно на исходном устройстве",
            failed: true,
          });
      });
    return () => {
      active = false;
    };
  }, [m.id, m.text, m.encrypted, m.chatId, meId, peerKey]);
  const text = !m.encrypted
    ? m.text
    : decoded?.id === m.id
      ? decoded.text
      : "Расшифровка…";
  useEffect(() => {
    if (!menu || window.matchMedia("(prefers-reduced-motion: reduce)").matches)
      return;
    const timeline = gsap.timeline();
    timeline
      .fromTo(
        barRef.current,
        { autoAlpha: 0, y: -12, scale: 0.97 },
        { autoAlpha: 1, y: 0, scale: 1, duration: 0.22, ease: "power2.out" },
      )
      .fromTo(
        previewRef.current,
        { autoAlpha: 0, y: 10 },
        { autoAlpha: 1, y: 0, duration: 0.2, ease: "power2.out" },
        "-=0.1",
      )
      .fromTo(
        actionsRef.current,
        { autoAlpha: 0, y: 18 },
        { autoAlpha: 1, y: 0, duration: 0.24, ease: "power2.out" },
        "-=0.12",
      );
    return () => {
      timeline.kill();
    };
  }, [menu]);
  useEffect(() => {
    if (!menu) return;
    openedAt.current = performance.now();
    const close = (e: MouseEvent) => {
      if (!menuRef.current?.contains(e.target as Node)) setMenu(false);
    };
    const esc = (e: KeyboardEvent) => {
      if (e.key === "Escape") setMenu(false);
    };
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", esc);
    };
  }, [menu]);
  const select = (fn: () => void) => {
    setMenu(false);
    fn();
  };
  const rx = Object.entries(m.reactions).filter(([, ids]) => ids.length);
  const author = person?.name || "Удалённый пользователь";
  return (
    <div
      id={"msg-" + m.id}
      className={`message-row ${own ? "outgoing" : "incoming"} ${m.type === "photo" ? "with-photo" : ""} ${m.type === "voice" ? "with-voice" : ""} ${selecting ? "selecting" : ""} ${selected ? "selected" : ""}`}
    >
      {selecting && (
        <>
          <button
            type="button"
            className="select-hit"
            aria-label={selected ? "Убрать из выбранных" : "Выбрать сообщение"}
            aria-pressed={selected}
            onClick={onSelect}
          />
          <span className="select-toggle" aria-hidden="true">
            {selected && <Check size={13} />}
          </span>
        </>
      )}
      {!own && group && (
        <div className="message-avatar">
          {showAvatar && (
            <Avatar name={author} src={person?.avatar} size={31} />
          )}
        </div>
      )}
      <div
        className={`bubble ${m.type} ${m.pending ? "pending" : ""}`}
        onContextMenu={(e) => {
          e.preventDefault();
          if (selecting) return;
          setMenu(!menu);
        }}
        onTouchStart={beginPress}
        onTouchMove={endPress}
        onTouchEnd={endPress}
        onTouchCancel={endPress}
      >
        {!own && group && (
          <div
            className={
              "message-author " +
              (person?.avatar.includes("sofia")
                ? "lilac"
                : person?.avatar.includes("artem")
                  ? "mint"
                  : "peach")
            }
          >
            {author}
            {m.type === "photo" && (
              <span className="author-detail">участник</span>
            )}
          </div>
        )}
        {m.forwardedFrom && (
          <div className="forwarded-caption">
            <Forward size={12} />
            Переслано от {m.forwardedFrom}
          </div>
        )}
        {reply && (
          <div className="reply-quote">
            {reply.type === "photo" && reply.media ? (
              <img src={reply.media} alt="Фото в ответе" />
            ) : (
              <Reply size={14} />
            )}
            <div>
              <strong>{replyAuthor || "Сообщение"}</strong>
              <span>
                {reply.encrypted
                  ? "Секретное сообщение"
                  : reply.type === "photo"
                    ? "Фотография"
                    : reply.text || reply.fileName || "Вложение"}
              </span>
            </div>
          </div>
        )}
        {m.type === "photo" && (
          <button
            className="photo-content"
            onClick={() => actions.photo(m)}
            aria-label="Открыть фотографию"
          >
            <img
              src={m.media || ""}
              alt={m.fileName || "Фотография в чате"}
              loading="eager"
            />
          </button>
        )}
        {m.type === "voice" ? (
          <Voice message={m} onError={actions.notice} />
        ) : m.type === "file" ? (
          <a
            className="file-message"
            href={m.media || "#"}
            download={m.fileName || "Файл"}
          >
            <span>
              <FileText size={24} />
            </span>
            <div>
              <strong>{m.fileName}</strong>
              <small>Документ</small>
            </div>
            <Download size={16} />
          </a>
        ) : null}
        {m.type !== "voice" && text && (
          <div className="message-text">{text}</div>
        )}
        <div className={`message-meta ${rx.length ? "has-reactions" : ""}`}>
          {rx.length > 0 && (
            <div className="reactions">
              {rx.map(([emoji, ids]) => (
                <button
                  key={emoji}
                  onClick={() => actions.react(m, emoji)}
                  className={ids.includes(meId) ? "reacted" : ""}
                  aria-label={`Реакция ${emoji}: ${ids.length}`}
                >
                  <span>{emoji}</span>
                  {ids.length}
                </button>
              ))}
            </div>
          )}
          <span className="message-time">
            {m.encrypted && <LockKeyhole size={10} />}{" "}
            {m.edited && "изменено · "}
            {time(m.createdAt)}
            {own &&
              (m.pending ? (
                <Clock3 size={13} />
              ) : read ? (
                <CheckCheck size={16} />
              ) : (
                <Check size={15} />
              ))}
          </span>
        </div>
        {menu &&
          // Portal: the chat screen is transformed by tab swipes, which would
          // turn position:fixed into "fixed to the swiping screen".
          createPortal(
            <div
              ref={menuRef}
              className={"message-menu " + (own ? "own" : "")}
              role="menu"
            >
              <>
              <button
                className="message-scrim"
                aria-label="Закрыть меню"
                // The finger that long-pressed lifts onto the scrim; ignore
                // that synthetic click so the menu doesn't close at once.
                onClick={() => {
                  if (performance.now() - openedAt.current > 350)
                    setMenu(false);
                }}
              />
              <div
                ref={barRef}
                className={"reaction-bar " + (more ? "expanded" : "")}
              >
                <div className="reaction-scroll">
                  {["👍", "❤️", "🔥", "😍", "🎉", "👏", "😂", "😮", "😢", "🙏", "💯", "🤝"].map((e) => (
                    <button
                      key={e}
                      onClick={() => select(() => actions.react(m, e))}
                    >
                      {e}
                    </button>
                  ))}
                </div>
                <button
                  className={"reaction-more " + (more ? "open" : "")}
                  aria-label="Ещё реакции"
                  onClick={() => setMore(!more)}
                >
                  <ChevronDown size={18} />
                </button>
              </div>
              <div className="message-preview" ref={previewRef}>
                {m.type === "photo" && m.media ? (
                  <img src={m.media} alt={m.fileName || "Фотография"} />
                ) : m.type === "voice" ? (
                  <p>Голосовое сообщение · {formatDuration(m.duration)}</p>
                ) : m.type === "file" ? (
                  <p>{m.fileName || "Файл"}</p>
                ) : (
                  <p>{text.length > 280 ? text.slice(0, 280) + "…" : text}</p>
                )}
              </div>
              <div className="message-actions" ref={actionsRef}>
              <button onClick={() => select(() => actions.reply(m, text))}>
                <Reply />
                Ответить
              </button>
              {text && (
                <button
                  onClick={() =>
                    select(() => {
                      navigator.clipboard
                        .writeText(text)
                        .then(() => actions.notice("Текст скопирован"))
                        .catch(() =>
                          actions.notice(
                            "Копирование недоступно в этом браузере",
                          ),
                        );
                    })
                  }
                >
                  <Copy />
                  Копировать
                </button>
              )}
              {!m.encrypted && !m.local && (
                <button onClick={() => select(() => actions.save(m))}>
                  <Bookmark />В избранное
                </button>
              )}
              {!m.encrypted && !m.local && (
                <button onClick={() => select(() => actions.forward(m))}>
                  <Forward />
                  Переслать
                </button>
              )}
              {!m.local && (
                <button onClick={() => select(() => actions.pin(m))}>
                  <Pin />
                  Закрепить
                </button>
              )}
              {own && m.type === "text" && (
                <button onClick={() => select(() => actions.edit(m, text))}>
                  <Pencil />
                  Редактировать
                </button>
              )}
              {/* Any member may remove any message; secret chats stay local. */}
              {!m.local && (
                <button
                  className="danger"
                  onClick={() => select(() => actions.remove(m))}
                >
                  <Trash2 />
                  Удалить
                </button>
              )}
              </div>
              </>
            </div>,
            document.body,
          )}
      </div>
    </div>
  );
}
