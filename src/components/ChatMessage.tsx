"use client";
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type PointerEvent } from "react";
import { createPortal } from "react-dom";
import { motion, useTransform } from "framer-motion";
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
  SmilePlus,
  X,
  Eye,
  Link2,
} from "lucide-react";
import type { Chat, Message, Person } from "@/lib/types";
import { formatViews, time } from "@/lib/types";
import { getReaction, MORE_REACTIONS, QUICK_REACTIONS, type Reaction } from "@/lib/reactions";
import { ReactionEmoji } from "./ReactionEmoji";
import { Avatar, formatDuration } from "./ui";
import { decrypt } from "@/lib/secret";
import { stripRichText } from "@/lib/rich-text";
import { RichText } from "./RichText";
import { MessageText, type InternalLinks } from "./MessageText";
import { RichBlocks } from "./RichBlocks";
import { haptic } from "@/lib/haptics";
import { trackTouchHold } from "@/lib/hold";
import { TG_SPRING, useTGActionSwipe } from "./tg-ios-kit";
import { formatBytes } from "@/lib/upload";
const remoteMediaMeta = new Map<string, { size?: number; mime?: string }>();
function fitPhotoFrame(w: number, h: number, maxW: number, maxH: number) {
  const ratio = w > 0 && h > 0 ? w / h : 4 / 3;
  let width = Math.min(maxW, w || maxW);
  let height = width / ratio;
  if (height > maxH) {
    height = maxH;
    width = height * ratio;
  }
  // Tiny stickers/avatars sent as photos still get a comfortable frame.
  if (width < 140) {
    width = 140;
    height = width / ratio;
  }
  if (height > maxH) {
    height = maxH;
    width = height * ratio;
  }
  return { width: Math.round(width), height: Math.round(height) };
}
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
  richText = false,
}: {
  message: Message;
  onError: (s: string) => void;
  richText?: boolean;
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
      {transcript &&
        (richText ? (
          <div className="transcript">
            <RichText text={m.text} />
          </div>
        ) : (
          <p className="transcript">{m.text}</p>
        ))}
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
  // Optional: insert an internal tract:message link into the composer.
  linkMessage?: (m: Message) => void;
};
export default function ChatMessage({
  message: m,
  person,
  people,
  meId,
  group,
  peerKey,
  actions,
  reply,
  replyAuthor,
  showAvatar = true,
  showTail = true,
  arrive = false,
  read = true,
  callActive = false,
  selecting = false,
  selected = false,
  richText = false,
  channelPost = false,
  channelName,
  onSelect,
  chatsById,
  onOpenPerson,
  onOpenChat,
  onOpenMessage,
  highlight = false,
}: {
  message: Message;
  person?: Person;
  // All people known to the chat, used for the small avatars on reactions.
  people: Map<string, Person>;
  meId: string;
  group: boolean;
  peerKey: string | null;
  actions: MessageActions;
  reply?: Message;
  replyAuthor?: string;
  showAvatar?: boolean;
  showTail?: boolean;
  arrive?: boolean;
  read?: boolean;
  callActive?: boolean;
  selecting?: boolean;
  selected?: boolean;
  richText?: boolean;
  channelPost?: boolean;
  channelName?: string;
  onSelect?: () => void;
  // Internal-link resolution: @mentions and tract: tokens in the text.
  chatsById?: Map<string, Chat>;
  onOpenPerson?: (p: Person) => void;
  onOpenChat?: (chatId: string) => void;
  onOpenMessage?: (chatId: string, messageId: string) => void;
  highlight?: boolean;
}) {
  const own = m.senderId === meId,
    // Natural photo size, measured on load: channel media frames follow
    // The rule — fit the aspect ratio into a bounded box, never
    // crop or stretch, and never upscale past the intrinsic size.
    [photoSize, setPhotoSize] = useState<{
      w: number;
      h: number;
      src: string;
    } | null>(null),
    [loadedPhotoSrc, setLoadedPhotoSrc] = useState<string | null>(null),
    [remoteMeta, setRemoteMeta] = useState<{
      url: string;
      size?: number;
      mime?: string;
    } | null>(null),
    [videoDuration, setVideoDuration] = useState(m.duration || 0),
    [menu, setMenu] = useState<"pointer" | "keyboard" | null>(null),
    [more, setMore] = useState(false),
    [decoded, setDecoded] = useState<{
      id: string;
      text: string;
      failed: boolean;
    } | null>(null);
  const menuRef = useRef<HTMLDialogElement>(null),
    photoImgRef = useRef<HTMLImageElement>(null),
    press = useRef<ReturnType<typeof trackTouchHold> | null>(null),
    menuPress = useRef<"content" | "backdrop" | null>(null);
  const moreId = useId();
  const canOpenMenu = !selecting && !callActive;
  const mediaUrl = m.media || "";
  // SSR/hydration race: an image from the snapshot can finish loading before
  // React attaches onLoad. Check the live element once mounted so the frame
  // gets its aspect ratio and the photo fades in instead of staying a block.
  useEffect(() => {
    if (m.type !== "photo") return;
    const img = photoImgRef.current;
    if (!img) return;
    const apply = () => {
      if (!img.complete || !img.naturalWidth || !img.naturalHeight) return;
      setLoadedPhotoSrc(mediaUrl);
      setPhotoSize({
        w: img.naturalWidth,
        h: img.naturalHeight,
        src: mediaUrl,
      });
    };
    apply();
    img.addEventListener("load", apply);
    return () => img.removeEventListener("load", apply);
  }, [m.type, mediaUrl]);
  // Large document/video bubbles show size and type like Telegram. The
  // snapshot carries no size column, so a HEAD against /api/media/<id> (which
  // supports Content-Length) fills it in once and caches the result. Cached
  // and data-URL values are derived during render; the effect only updates
  // state asynchronously after a fresh HEAD.
  useEffect(() => {
    if (m.type !== "file" && m.type !== "video") return;
    if (!mediaUrl || mediaUrl.startsWith("data:")) return;
    if (remoteMediaMeta.has(mediaUrl)) return;
    const controller = new AbortController();
    fetch(mediaUrl, {
      method: "HEAD",
      credentials: "same-origin",
      signal: controller.signal,
    })
      .then((response) => {
        if (!response.ok) return;
        const length =
          Number(response.headers.get("content-length")) || undefined;
        const mime =
          response.headers.get("content-type")?.split(";")[0]?.trim() ||
          undefined;
        const meta = { size: length, mime };
        remoteMediaMeta.set(mediaUrl, meta);
        if (!controller.signal.aborted) {
          setRemoteMeta({ url: mediaUrl, ...meta });
        }
      })
      .catch(() => {});
    return () => controller.abort();
  }, [m.type, m.media, m.fileSize, m.mime, mediaUrl]);
  // A modal in the browser's top layer must yield to an incoming call.
  if (menu && !canOpenMenu) setMenu(null);
  const openMenu = (source: "pointer" | "keyboard") => {
    if (!canOpenMenu || menu) return;
    setMore(false);
    setMenu(source);
  };
  const endPress = () => {
    press.current?.cancel();
    press.current = null;
  };
  const openHoldMenu = () => {
    endPress();
    if (!canOpenMenu || menu) return;
    // haptic() falls back to an iOS tick when the Vibration API is missing.
    haptic();
    openMenu("pointer");
  };
  const beginPress = (event: PointerEvent<HTMLDivElement>) => {
    if (event.pointerType !== "touch" || !event.isPrimary || !canOpenMenu || menu) return;
    if ((event.target as Element).closest(".reactions, .message-action-trigger")) return;
    endPress();
    press.current = trackTouchHold(event.nativeEvent, openHoldMenu);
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
  // Rich channel posts keep their markup for editing, but replies, copies
  // and the menu preview show the plain-text form.
  const plainText =
    richText && !m.encrypted ? stripRichText(text) : text;
  const canSwipeReply = canOpenMenu && !menu && !m.pending;
  const swipe = useTGActionSwipe({
    enabled: canSwipeReply,
    width: 68,
    onRelease: (offset) => {
      if (offset <= -48) {
        haptic();
        actions.reply(m, plainText);
      }
      return 0;
    },
  });
  const replyOpacity = useTransform(swipe.x, [-55, -22], [1, 0]);
  const replyScale = useTransform(swipe.x, [-55, -22], [1, 0.75]);
  useLayoutEffect(() => {
    const dialog = menuRef.current;
    if (!menu || !dialog) return;
    menuPress.current = null;
    dialog.showModal();
    if (menu === "keyboard") {
      dialog.querySelector<HTMLButtonElement>(".reaction-quick button:not(:disabled)")?.focus({ preventScroll: true });
    }
    return () => dialog.close();
  }, [menu]);
  useEffect(() => () => {
    press.current?.cancel();
  }, [canOpenMenu]);
  const closeMenu = () => {
    // Close synchronously so Reply/Edit can focus the composer right away.
    menuRef.current?.close();
    setMenu(null);
  };
  const select = (fn: () => void) => {
    closeMenu();
    fn();
  };
  const toggleReaction = (emoji: string) => {
    if (m.pending) return;
    actions.react(m, emoji);
  };
  const reactionButton = (item: Reaction) => (
    <button
      key={item.emoji}
      type="button"
      aria-label={item.label}
      aria-pressed={Boolean(m.reactions[item.emoji]?.includes(meId))}
      title={item.label}
      disabled={m.pending}
      onClick={() => select(() => toggleReaction(item.emoji))}
    >
      <ReactionEmoji emoji={item.emoji} reaction={item} size={30} />
    </button>
  );
  const rx = Object.entries(m.reactions).filter(([, ids]) => ids.length);
  const author =
    person?.name || (group ? "Участник чата" : "Собеседник");
  const peopleByHandle = useMemo(() => {
    const byHandle = new Map<string, Person>();
    people.forEach((p) => {
      if (p.handle) byHandle.set(p.handle.toLowerCase(), p);
    });
    return byHandle;
  }, [people]);
  const linksCtx: InternalLinks = {
    peopleByHandle,
    peopleById: people,
    chatsById,
    onOpenPerson,
    onOpenChat,
    onOpenMessage,
  };
  const photoNatural =
    photoSize && photoSize.src === mediaUrl ? photoSize : null;
  const photoFrame = photoNatural
    ? fitPhotoFrame(
        photoNatural.w,
        photoNatural.h,
        channelPost ? 460 : 300,
        channelPost ? 520 : 420,
      )
    : null;
  const hasCaption = Boolean(text || rx.length);
  const dataMeta = (() => {
    if (!mediaUrl.startsWith("data:")) return null;
    const comma = mediaUrl.indexOf(",");
    const head = comma > 0 ? mediaUrl.slice(5, comma) : "";
    const mime = head.split(";")[0] || undefined;
    const size =
      m.fileSize ||
      (head.includes("base64") && comma > 0
        ? Math.floor(((mediaUrl.length - comma - 1) * 3) / 4)
        : undefined);
    return { size, mime };
  })();
  const mediaMeta =
    (remoteMeta && remoteMeta.url === mediaUrl ? remoteMeta : null) ||
    remoteMediaMeta.get(mediaUrl) ||
    dataMeta ||
    (m.fileSize || m.mime
      ? { size: m.fileSize || undefined, mime: m.mime || undefined }
      : null);
  const fileName = m.fileName || "Файл";
  const ext = (/\.([a-z0-9]{1,5})$/i.exec(fileName)?.[1] || "").toUpperCase();
  const fileSize = mediaMeta?.size ?? m.fileSize ?? undefined;
  const fileSubtitle = [
    ext ? `${ext} · документ` : "Документ",
    fileSize ? formatBytes(fileSize) : "",
  ]
    .filter(Boolean)
    .join(" · ");
  return (
    <motion.div
      id={"msg-" + m.id}
      data-message-id={m.id}
      data-channel-post={channelPost ? "1" : undefined}
      initial={arrive ? { opacity: 0, y: 16, scale: 0.97 } : false}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      transition={TG_SPRING}
      className={`message-row ${own ? "outgoing" : "incoming"} ${channelPost ? "channel-post-row" : ""} ${m.type === "photo" || m.type === "video" ? "with-photo" : ""} ${m.type === "voice" ? "with-voice" : ""} ${selecting ? "selecting" : ""} ${selected ? "selected" : ""} ${highlight ? "message-highlighted" : ""}`}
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
      {!own && group && !channelPost && (
        <div className="message-avatar">
          {showAvatar && (
            <Avatar name={author} src={person?.avatar} size={31} />
          )}
        </div>
      )}
      <motion.span
        className="tg-reply-gesture"
        aria-hidden="true"
        style={{ opacity: replyOpacity, scale: replyScale }}
      >
        <Reply size={18} />
      </motion.span>
      <motion.div
        className={`bubble ${m.type}${richText ? " rich" : ""}${channelPost ? " channel-post" : ""}${m.pending ? " pending" : ""}${showTail ? " has-tail" : ""}${(m.type === "photo" || m.type === "video") ? (hasCaption ? " has-caption" : " no-caption") : ""}`}
        style={{ x: swipe.x }}
        data-tg-swipe={canSwipeReply ? "message" : undefined}
        {...swipe.handlers}
        onContextMenu={(e) => {
          e.preventDefault();
          const touch = "pointerType" in e.nativeEvent && e.nativeEvent.pointerType === "touch";
          const hold = press.current;
          if (hold && !hold.signal.aborted) {
            openHoldMenu();
            return;
          }
          endPress();
          if (touch && hold) return;
          openMenu(e.button === 2 || touch ? "pointer" : "keyboard");
        }}
        onPointerDown={(event) => {
          swipe.handlers.onPointerDown(event);
          beginPress(event);
        }}
      >
        {showTail && <svg className="tg-bubble-tail" viewBox="0 0 12 12" aria-hidden="true"><path d="M12 0C11.1 6.6 8.5 9.2 1.4 10.1a.65.65 0 0 0 .1 1.3H12Z" /></svg>}
        {canOpenMenu && (
          <button
            type="button"
            className="message-action-trigger"
            data-tg-swipe-ignore=""
            title="Реакции и действия"
            aria-label="Реакции и действия с сообщением"
            aria-haspopup="dialog"
            aria-expanded={menu !== null}
            onClick={(e) => openMenu(e.detail === 0 ? "keyboard" : "pointer")}
          >
            <SmilePlus size={17} strokeWidth={1.8} />
          </button>
        )}
        {channelPost && (
          <div className="message-author channel-author">
            {channelName || author}
          </div>
        )}
        {!own && group && !channelPost && (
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
            ) : reply.type === "video" ? (
              <Play size={14} fill="currentColor" />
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
                    : reply.type === "video"
                      ? "Видео"
                      : reply.type === "sticker"
                        ? "Вложение"
                        : (richText ? stripRichText(reply.text) : reply.text) ||
                        reply.fileName ||
                        "Вложение"}
              </span>
            </div>
          </div>
        )}
        {m.type === "photo" && (
          <button
            className={`photo-content${photoFrame ? " sized" : ""}${loadedPhotoSrc === mediaUrl ? " loaded" : ""}`}
            style={
              photoFrame && photoNatural
                ? {
                    width: `${photoFrame.width}px`,
                    aspectRatio: `${photoNatural.w} / ${photoNatural.h}`,
                  }
                : undefined
            }
            onClick={() => actions.photo(m)}
            aria-label="Открыть фотографию"
          >
            <img
              ref={photoImgRef}
              src={mediaUrl}
              alt={m.fileName || "Фотография в чате"}
              loading="eager"
              decoding="async"
              draggable={false}
              onLoad={(event) => {
                const t = event.currentTarget;
                setLoadedPhotoSrc(mediaUrl);
                if (t.naturalWidth > 0 && t.naturalHeight > 0)
                  setPhotoSize({
                    w: t.naturalWidth,
                    h: t.naturalHeight,
                    src: mediaUrl,
                  });
              }}
              onError={(event) => {
                // The server copy may already be gone; show a calm placeholder
                // instead of the browser's broken-image glyph.
                event.currentTarget.style.display = "none";
                event.currentTarget.parentElement?.classList.add("photo-missing");
              }}
            />
          </button>
        )}
        {m.type === "video" && (
          <button
            className="video-content"
            onClick={() => actions.photo(m)}
            aria-label="Открыть видео"
          >
            <video
              src={mediaUrl || undefined}
              preload="metadata"
              muted
              playsInline
              tabIndex={-1}
              onLoadedMetadata={(event) => {
                const duration = event.currentTarget.duration;
                if (Number.isFinite(duration) && duration > 0)
                  setVideoDuration(Math.round(duration));
              }}
            />
            <span className="video-play" aria-hidden="true">
              <Play size={22} fill="currentColor" />
            </span>
            {videoDuration > 0 && (
              <span className="video-duration">
                {formatDuration(videoDuration)}
              </span>
            )}
          </button>
        )}
        {m.type === "sticker" && (
          <div className="message-text sticker-unavailable">
            Стикер недоступен
          </div>
        )}
        {m.type === "voice" ? (
          <Voice message={m} onError={actions.notice} richText={richText} />
        ) : m.type === "file" ? (
          <a
            className="file-message tg-file-card"
            href={m.media || "#"}
            download={fileName}
            onClick={(event) => {
              if (!m.media) event.preventDefault();
            }}
          >
            <span className="tg-file-icon" aria-hidden="true">
              {ext ? <b>{ext}</b> : <FileText size={20} />}
            </span>
            <div className="tg-file-info">
              <strong>{fileName}</strong>
              <small>{fileSubtitle}</small>
            </div>
            <span className="tg-file-download" aria-hidden="true">
              <Download size={18} />
            </span>
          </a>
        ) : null}
        {m.type !== "voice" && text && (
          <div className="message-text" dir="auto">
            {richText && !m.encrypted && channelPost && m.richJson ? (
              <RichBlocks json={m.richJson} fallbackText={text} links={linksCtx} />
            ) : richText && !m.encrypted ? (
              <RichText text={text} links={linksCtx} />
            ) : (
              <MessageText text={text} ctx={linksCtx} />
            )}
          </div>
        )}
        <div
          className={`message-meta ${rx.length ? "has-reactions" : ""} ${channelPost ? "channel-meta" : ""}`}
        >
          {rx.length > 0 && (
            <div className="reactions" data-tg-swipe-ignore="">
              {rx.map(([emoji, ids]) => {
                const item = getReaction(emoji);
                const reacted = ids.includes(meId);
                const reactors = ids
                  .map((id) => people.get(id))
                  .filter((p): p is Person => Boolean(p))
                  .slice(0, 3);
                return (
                  <button
                    key={emoji}
                    type="button"
                    aria-pressed={reacted}
                    aria-label={`Реакция «${item?.label || emoji}»: ${ids.length}`}
                    disabled={m.pending}
                    onClick={() => toggleReaction(emoji)}
                  >
                    <ReactionEmoji emoji={emoji} reaction={item} size={20} />
                    {reactors.length > 0 && (
                      <span className="reaction-avatars" aria-hidden="true">
                        {reactors.map((p) => (
                          <Avatar
                            key={p.id}
                            src={p.avatar}
                            name={p.name}
                            size={16}
                            className="reaction-avatar"
                          />
                        ))}
                      </span>
                    )}
                    {ids.length}
                    {reacted && <Check className="reaction-tick" size={11} aria-hidden="true" />}
                  </button>
                );
              })}
            </div>
          )}
          <span className="message-time">
            {m.encrypted && <LockKeyhole size={10} />}{" "}
            {channelPost && m.authorSignature && (
              <span className="post-signature">{m.authorSignature}</span>
            )}
            {m.edited &&
              (channelPost ? (
                <span className="post-edited">изменено</span>
              ) : (
                "изменено · "
              ))}
            {channelPost && (
              <span
                className="post-views"
                aria-label={`Просмотры: ${m.views || 0}`}
                title="Просмотры"
              >
                <Eye size={13} aria-hidden="true" />
                {formatViews(m.views || 0)}
              </span>
            )}
            {time(m.createdAt)}
            {own &&
              (m.pending ? (
                <Clock3 size={13} />
              ) : channelPost ? null : read ? (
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
            <dialog
              ref={menuRef}
              className={`message-menu ${own ? "own" : ""}`}
              data-entry={menu}
              aria-label="Действия с сообщением"
              onCancel={(event) => {
                event.preventDefault();
                closeMenu();
              }}
              onPointerDown={(event) => {
                menuPress.current = event.target === event.currentTarget ? "backdrop" : "content";
              }}
              onPointerCancel={() => { menuPress.current = null; }}
              onClickCapture={(event) => {
                // Some browsers retarget the click from lifting a long press
                // onto the newly opened dialog. Require a new pointer press,
                // without blocking keyboard or assistive technology clicks.
                if (event.detail > 0 && !menuPress.current) {
                  event.preventDefault();
                  event.stopPropagation();
                }
              }}
              onClick={(event) => {
                const pressedBackdrop = menuPress.current === "backdrop";
                menuPress.current = null;
                if (pressedBackdrop && event.target === event.currentTarget) closeMenu();
              }}
            >
              <div className="message-menu-panel">
                <div className="reaction-bar">
                  <div className="reaction-controls">
                    <div className="reaction-scroll reaction-quick" role="group" aria-label="Быстрые реакции">
                      {QUICK_REACTIONS.map(reactionButton)}
                      <button
                        type="button"
                        className="reaction-more"
                        aria-label={more ? "Свернуть реакции" : "Ещё реакции"}
                        aria-expanded={more}
                        aria-controls={moreId}
                        onClick={() => setMore(!more)}
                      >
                        <ChevronDown size={19} aria-hidden="true" />
                      </button>
                    </div>
                    <button type="button" className="message-menu-close" aria-label="Закрыть меню" onClick={closeMenu}>
                      <X size={18} aria-hidden="true" />
                    </button>
                  </div>
                  <div id={moreId} className="reaction-scroll reaction-grid" role="group" aria-label="Ещё реакции" hidden={!more}>
                    {more && MORE_REACTIONS.map(reactionButton)}
                  </div>
                </div>
                <div className="message-preview">
                  {m.type === "photo" && m.media ? (
                    <img src={m.media} alt={m.fileName || "Фотография"} />
                  ) : m.type === "video" ? (
                    <p>Видео · {formatDuration(m.duration)}</p>
                  ) : m.type === "voice" ? (
                    <p>Голосовое сообщение · {formatDuration(m.duration)}</p>
                  ) : m.type === "file" ? (
                    <p>{m.fileName || "Файл"}</p>
                  ) : m.type === "sticker" ? (
                    <p>Стикер недоступен</p>
                  ) : (
                    <p>
                      {plainText.length > 280
                        ? plainText.slice(0, 280) + "…"
                        : plainText}
                    </p>
                  )}
                </div>
                <div className="message-actions" role="group" aria-label="Действия">
                  <button onClick={() => select(() => actions.reply(m, plainText))}>
                    <Reply />
                    Ответить
                  </button>
                  {text && (
                    <button
                      onClick={() => select(() => {
                        navigator.clipboard
                          .writeText(plainText)
                          .then(() => actions.notice("Текст скопирован"))
                          .catch(() => actions.notice("Копирование недоступно в этом браузере"));
                      })}
                    >
                      <Copy />
                      Копировать
                    </button>
                  )}
                  {actions.linkMessage && (
                    <button
                      onClick={() =>
                        select(() => actions.linkMessage!(m))
                      }
                    >
                      <Link2 />
                      Ссылка на сообщение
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
                    <button className="danger" onClick={() => select(() => actions.remove(m))}>
                      <Trash2 />
                      Удалить
                    </button>
                  )}
                </div>
              </div>
            </dialog>,
            document.body,
          )}
      </motion.div>
    </motion.div>
  );
}
