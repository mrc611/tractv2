"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Phone,
  Video,
  Search,
  MoreHorizontal,
  Pin,
  ChevronRight,
  ChevronLeft,
  ChevronDown,
  X,
  Paperclip,
  Smile,
  Mic,
  Send,
  Square,
  Trash2,
  LockKeyhole,
  Info,
  Bell,
  BellOff,
  Pencil,
  Reply,
  Bookmark,
  UsersRound,
  Check,
  CheckCheck,
  Image as ImageIcon,
  FileText,
  Download,
  ShieldCheck,
  MapPin,
  ArrowLeft,
  LoaderCircle,
  CalendarDays,
  MessageCircle,
  ArrowDown,
  WifiOff,
  RefreshCw,
  SquarePen,
  Clock3,
  Volume2,
  Expand,
  Mountain,
  CheckCircle2,
  ArrowRight,
  Copy,
  Headphones,
} from "lucide-react";
import {
  api,
  preview,
  time,
  dayLabel,
  type Snapshot,
  type Person,
  type Chat,
  type Message,
  type Call,
} from "@/lib/types";
import { publishKey, encrypt } from "@/lib/secret";
import { startPwa } from "@/lib/pwa";
import {
  Avatar,
  Dialog,
  IconButton,
  Empty,
  SearchBox,
  formatDuration,
} from "./ui";
import { Sidebar, Rail, type Section } from "./Sidebar";
import ChatMessage, { type MessageActions } from "./ChatMessage";
import { ChatForm, ChatInfo } from "./ChatForms";
import { Settings } from "./Settings";
import { Admin } from "./Admin";
import { CallDialog, type CallTarget } from "./CallDialog";

type Attachment = {
  type: "photo" | "file" | "voice";
  media: string;
  fileName: string;
  duration?: number;
};
type InstallPrompt = Event & {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: string }>;
};
type Confirmation = {
  title: string;
  description: string;
  label: string;
  run: () => Promise<void>;
};
const toData = (blob: Blob): Promise<string> =>
  new Promise((res, rej) => {
    const r = new FileReader();
    r.readAsDataURL(blob);
    r.onload = () => res(String(r.result));
    r.onerror = () => rej(new Error("Не удалось прочитать файл"));
  });
const safeStore = (key: string, value: string) => {
  try {
    localStorage.setItem(key, value);
  } catch {
    /* The app remains usable with storage disabled. */
  }
};
const readQueue = (uid: string): Record<string, unknown>[] => {
  try {
    return JSON.parse(localStorage.getItem("tract-outbox:" + uid) || "[]");
  } catch {
    return [];
  }
};
export default function Messenger({
  initial,
  build,
}: {
  initial: Snapshot;
  build: string;
}) {
  const [data, setData] = useState(initial),
    [activeId, setActiveId] = useState(
      initial.chats.find((chat) => chat.kind !== "saved")?.id || "",
    ),
    [section, setSection] = useState<Section>("chats"),
    [ready, setReady] = useState(true),
    [connected, setConnected] = useState(true),
    [mobileChat, setMobileChat] = useState(false);
  const [modal, setModal] = useState<string | null>(null),
    [search, setSearch] = useState(""),
    [chatSearch, setChatSearch] = useState<string | null>(null),
    [menu, setMenu] = useState(false),
    [emojiOpen, setEmojiOpen] = useState(false),
    [toast, setToast] = useState(""),
    [draft, setDraft] = useState(""),
    [sending, setSending] = useState(false),
    [attachment, setAttachment] = useState<Attachment | null>(null),
    [link, setLink] = useState<{
      kind: "reply" | "edit";
      m: Message;
      text: string;
    } | null>(null),
    [showEarlier, setShowEarlier] = useState(false),
    [showDown, setShowDown] = useState(false);
  const [forward, setForward] = useState<Message | null>(null),
    [photo, setPhoto] = useState<Message | null>(null),
    [person, setPerson] = useState<Person | null>(null),
    [callTarget, setCallTarget] = useState<CallTarget | null>(null),
    [chooseVideo, setChooseVideo] = useState(false),
    [confirm, setConfirm] = useState<Confirmation | null>(null),
    [confirmBusy, setConfirmBusy] = useState(false),
    [confirmError, setConfirmError] = useState(""),
    [install, setInstall] = useState<InstallPrompt | null>(null),
    [recording, setRecording] = useState(false),
    [recordSecs, setRecordSecs] = useState(0);
  const [hiddenPins, setHiddenPins] = useState<string[]>([]);
  const searchRef = useRef<HTMLInputElement>(null),
    inputRef = useRef<HTMLTextAreaElement>(null),
    uploadRef = useRef<HTMLInputElement>(null),
    threadRef = useRef<HTMLDivElement>(null),
    rec = useRef<MediaRecorder | null>(null),
    recordStream = useRef<MediaStream | null>(null),
    recordStartedAt = useRef(0),
    discardRecord = useRef(false),
    toastTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined),
    pending = useRef(0),
    nearBottom = useRef(true),
    dataRef = useRef(data),
    flushing = useRef(false),
    typingTime = useRef(0),
    linkHandled = useRef(false),
    syncSeq = useRef(0),
    deliveredIds = useRef(new Set<string>()),
    dismissedCalls = useRef(new Set<string>());
  useEffect(() => {
    dataRef.current = data;
  }, [data]);
  useEffect(() => {
    if (!callTarget) return;
    document.documentElement.dataset.tractCall = "1";
    return () => {
      delete document.documentElement.dataset.tractCall;
      window.dispatchEvent(new Event("tract:call-ended"));
    };
  }, [callTarget]);
  const notify = useCallback((message: string) => {
    setToast(message);
    clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(""), 3700);
  }, []);
  const receive = useCallback((s: Snapshot) => {
    const queue = readQueue(s.me.id);
    const optimistic = queue
      .filter((q) => !s.messages.some((m) => m.id === q.id))
      .map(
        (q) =>
          ({
            id: q.id,
            chatId: q.chatId,
            senderId: s.me.id,
            text: q.text,
            type: "text",
            media: null,
            fileName: null,
            duration: 0,
            replyTo: q.replyTo || null,
            encrypted: String(q.text).startsWith("enc1."),
            edited: false,
            reactions: {},
            createdAt: q.createdAt || new Date().toISOString(),
            pending: true,
          }) as Message,
      );
    const next = { ...s, messages: [...s.messages, ...optimistic] };
    setData(next);
    setActiveId((id) =>
      s.chats.some((c) => c.id === id)
        ? id
        : s.chats.find((c) => c.kind !== "saved")?.id || s.chats[0]?.id || "",
    );
    safeStore("tract-offline", JSON.stringify(next));
    setConnected(true);
    setReady(true);
  }, []);
  const sync = useCallback(async () => {
    const ticket = ++syncSeq.current;
    const r = await fetch("/api/tract", { cache: "no-store" });
    if (r.status === 401) {
      window.location.replace("/?session=expired");
      throw new Error("Сессия завершена");
    }
    if (!r.ok) throw new Error("Сервер временно недоступен");
    const s: Snapshot = await r.json();
    if (ticket !== syncSeq.current || pending.current) return s;
    const last = s.messages.at(-1);
    if (
      last &&
      !deliveredIds.current.has(last.id) &&
      deliveredIds.current.size &&
      last.senderId !== s.me.id &&
      !s.chats.find((c) => c.id === last.chatId)?.muted &&
      Date.now() - new Date(last.createdAt).getTime() < 20000
    ) {
      if (
        s.me.preferences.notifications &&
        document.hidden &&
        "Notification" in window &&
        Notification.permission === "granted"
      ) {
        const title =
          s.chats.find((c) => c.id === last.chatId)?.name || "Tract";
        navigator.serviceWorker?.ready
          .then((reg) =>
            reg.showNotification(title, {
              body: last.encrypted
                ? "Новое секретное сообщение"
                : preview(last).slice(0, 100),
              icon: "/icon-192.png",
              tag: last.chatId,
              data: { chatId: last.chatId },
            }),
          )
          .catch(() => {});
      }
      if (s.me.preferences.sounds) {
        try {
          const a = new AudioContext(),
            osc = a.createOscillator(),
            g = a.createGain();
          osc.frequency.value = 740;
          g.gain.setValueAtTime(0.06, a.currentTime);
          g.gain.exponentialRampToValueAtTime(0.001, a.currentTime + 0.15);
          osc.connect(g);
          g.connect(a.destination);
          osc.start();
          osc.stop(a.currentTime + 0.15);
          osc.onended = () => {
            void a.close();
          };
        } catch {}
      }
    }
    s.messages.forEach((m) => deliveredIds.current.add(m.id));
    receive(s);
    return s;
  }, [receive]);
  useEffect(() => {
    const offline = () => setConnected(false);
    const online = () => void sync().catch(() => setConnected(false));
    const installation = (event: Event) => {
      event.preventDefault();
      setInstall(event as InstallPrompt);
    };
    const hotkey = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setMobileChat(false);
        searchRef.current?.focus();
      }
      if (event.key === "Escape") {
        setMenu(false);
        setEmojiOpen(false);
        setChatSearch(null);
      }
    };
    void sync().catch(() => setConnected(false));
    window.addEventListener("offline", offline);
    window.addEventListener("online", online);
    window.addEventListener("beforeinstallprompt", installation);
    window.addEventListener("keydown", hotkey);
    if ("serviceWorker" in navigator) startPwa(build);
    return () => {
      window.removeEventListener("offline", offline);
      window.removeEventListener("online", online);
      window.removeEventListener("beforeinstallprompt", installation);
      window.removeEventListener("keydown", hotkey);
      recordStream.current?.getTracks().forEach((track) => track.stop());
    };
  }, [sync, build]);
  useEffect(() => {
    if (!ready) return;
    let active = true;
    const tick = async () => {
      if (!navigator.onLine || pending.current || flushing.current) return;
      try {
        const uid = dataRef.current.me.id;
        const queue = readQueue(uid);
        if (queue.length) {
          flushing.current = true;
          for (const q of queue) {
            await api("send", q);
            safeStore(
              "tract-outbox:" + uid,
              JSON.stringify(readQueue(uid).filter((x) => x.id !== q.id)),
            );
          }
        }
        if (active) await sync();
      } catch {
        if (active) setConnected(false);
      } finally {
        flushing.current = false;
      }
    };
    const interval = setInterval(tick, 3200);
    return () => {
      active = false;
      clearInterval(interval);
    };
  }, [ready, sync]);
  // Push updates from the server. The 3.2 s poll above stays as a fallback,
  // but normally a change on one device reaches the others immediately.
  useEffect(() => {
    if (!ready) return;
    let source: EventSource | null = null,
      reload: number | undefined;
    const connect = () => {
      source?.close();
      source = new EventSource("/api/events");
      source.addEventListener("sync", () => {
        window.clearTimeout(reload);
        reload = window.setTimeout(() => {
          void sync().catch(() => setConnected(false));
        }, 80);
      });
    };
    connect();
    const wake = () => {
      if (document.visibilityState !== "visible") return;
      if (!source || source.readyState === EventSource.CLOSED) connect();
      void sync().catch(() => setConnected(false));
    };
    document.addEventListener("visibilitychange", wake);
    window.addEventListener("online", wake);
    return () => {
      source?.close();
      window.clearTimeout(reload);
      document.removeEventListener("visibilitychange", wake);
      window.removeEventListener("online", wake);
    };
  }, [ready, sync]);
  useEffect(() => {
    if (!ready) return;
    let active = true;
    publishKey(data.me.id, data.me.publicKey)
      .then((k) => {
        if (active)
          setData((d) =>
            d.me.publicKey === k ? d : { ...d, me: { ...d.me, publicKey: k } },
          );
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [data.me.id, data.me.publicKey, ready]);
  const chat = data.chats.find((c) => c.id === activeId);
  const activeChatId = chat?.id;
  const activeChatKind = chat?.kind;
  const unreadCount = chat?.unread || 0;
  const persons = useMemo(
    () => new Map(data.people.map((p) => [p.id, p])),
    [data.people],
  );
  const peer = chat?.memberIds
    .map((id) => persons.get(id))
    .find((p) => p && p.id !== data.me.id);
  const allMessages = useMemo(
    () => data.messages.filter((m) => m.chatId === activeId),
    [data.messages, activeId],
  );
  const latestDate = allMessages.at(-1)?.createdAt || new Date().toISOString();
  const currentDay = new Date(latestDate).toDateString();
  const visible = allMessages.filter(
    (m) =>
      (showEarlier ||
        chatSearch !== null ||
        new Date(m.createdAt).toDateString() === currentDay) &&
      (chatSearch === null ||
        !chatSearch.trim() ||
        (!m.encrypted &&
          (m.text + " " + (m.fileName || ""))
            .toLowerCase()
            .includes(chatSearch.toLowerCase()))),
  );
  useEffect(() => {
    if (!activeChatId || !ready) return;
    const timer = window.setTimeout(() => {
      setDraft(
        activeChatKind === "secret"
          ? ""
          : localStorage.getItem("tract-draft:" + activeChatId) || "",
      );
      setAttachment(null);
      setLink(null);
      setMenu(false);
      setEmojiOpen(false);
      setShowEarlier(false);
      setChatSearch(null);
      setShowDown(false);
      nearBottom.current = true;
      if (threadRef.current) threadRef.current.scrollTop = 0;
    }, 0);
    return () => window.clearTimeout(timer);
  }, [activeChatId, activeChatKind, ready]);
  useEffect(() => {
    if (ready && activeChatId && activeChatKind !== "secret")
      safeStore("tract-draft:" + activeChatId, draft);
  }, [draft, activeChatId, activeChatKind, ready]);
  useEffect(() => {
    if (ready && connected && activeChatId && unreadCount) {
      void api("read", { chatId: activeChatId })
        .then(() =>
          setData((d) => ({
            ...d,
            chats: d.chats.map((item) =>
              item.id === activeChatId ? { ...item, unread: 0 } : item,
            ),
          })),
        )
        .catch(() => {});
    }
  }, [activeChatId, unreadCount, ready, connected]);
  useEffect(() => {
    if (!callTarget && ready) {
      const c = data.calls.find(
        (c) =>
          c.callee === data.me.id &&
          c.status === "ringing" &&
          Date.now() - new Date(c.createdAt).getTime() < 55000 &&
          !dismissedCalls.current.has(c.id),
      );
      const p = c && persons.get(c.caller);
      if (c && p) {
        dismissedCalls.current.add(c.id);
        setCallTarget({ person: p, video: c.video, incomingId: c.id });
      }
    }
  }, [data.calls, callTarget, ready, persons, data.me.id]);
  useEffect(() => {
    if (!recording) return;
    recordStartedAt.current = Date.now();
    const timer = setInterval(
      () =>
        setRecordSecs(
          Math.floor((Date.now() - recordStartedAt.current) / 1000),
        ),
      400,
    );
    return () => clearInterval(timer);
  }, [recording]);
  useEffect(() => {
    if (!ready || linkHandled.current) return;
    linkHandled.current = true;
    const params = new URLSearchParams(location.search);
    const dest = params.get("chat"),
      view = params.get("view");
    const chosen = dest
      ? data.chats.find((c) => c.id === dest)
      : view === "saved"
        ? data.chats.find((c) => c.kind === "saved")
        : null;
    if (chosen) {
      window.setTimeout(() => {
        setActiveId(chosen.id);
        setMobileChat(true);
        if (view === "saved") setSection("saved");
      }, 0);
    }
    if (params.size) history.replaceState(null, "", location.pathname);
  }, [ready, data.chats]);
  useEffect(() => {
    if (!("serviceWorker" in navigator)) return;
    const handler = (e: MessageEvent) => {
      if (
        e.data?.type === "open-chat" &&
        dataRef.current.chats.some((c) => c.id === e.data.chatId)
      ) {
        setActiveId(e.data.chatId);
        setMobileChat(true);
        setSection("chats");
        setModal(null);
      }
    };
    navigator.serviceWorker.addEventListener("message", handler);
    return () =>
      navigator.serviceWorker.removeEventListener("message", handler);
  }, []);
  const act = useCallback(
    async (action: string, payload: Record<string, unknown> = {}) => {
      if (!ready)
        throw new Error("Подключение к пространству ещё не завершено");
      if (!navigator.onLine)
        throw new Error("Для этого действия нужно подключение к сети");
      pending.current++;
      let r;
      try {
        r = await api(action, payload);
      } finally {
        pending.current--;
      }
      await sync();
      return r;
    },
    [ready, sync],
  );
  const doAct = (
    action: string,
    payload: Record<string, unknown>,
    success?: string,
  ) => {
    setMenu(false);
    void act(action, payload)
      .then(() => {
        if (success) notify(success);
      })
      .catch((e) => notify(e.message));
  };
  const stopRecord = (discard: boolean) => {
    discardRecord.current = discard;
    if (rec.current?.state === "recording") rec.current.stop();
  };
  const selectChat = (id: string) => {
    stopRecord(true);
    setActiveId(id);
    setMobileChat(true);
    setModal(null);
    setPerson(null);
    setMenu(false);
    setChatSearch(null);
  };
  function navigate(next: Section) {
    setSection(next);
    setSearch("");
    setModal(null);
    if (next === "saved") {
      const saved = data.chats.find((c) => c.kind === "saved");
      if (saved) selectChat(saved.id);
    } else setMobileChat(false);
  }
  const openDirect = async (p: Person, secret = false) => {
    const kind = secret ? "secret" : "direct";
    const existing = data.chats.find(
      (c) => c.kind === kind && c.memberIds.includes(p.id),
    );
    const id =
      existing?.id ||
      String((await act("create-chat", { kind, people: [p.id] })).id);
    return id;
  };
  const direct = (p: Person, secret = false) => {
    void openDirect(p, secret)
      .then((id) => {
        setSection("chats");
        selectChat(id);
      })
      .catch((e) => notify(e.message));
  };
  const callPerson = async (p: Person, video: boolean) => {
    try {
      const id = chat?.memberIds.includes(p.id) ? chat.id : await openDirect(p);
      setModal(null);
      setPerson(null);
      setCallTarget({ person: p, video, chatId: id });
    } catch (e) {
      notify((e as Error).message);
    }
  };
  const startCall = (video: boolean) => {
    if (!chat) return;
    if (chat.kind === "group") {
      setChooseVideo(video);
      setModal("call-picker");
    } else if (peer) void callPerson(peer, video);
  };
  const callFromLog = (c: Call) => {
    const p = persons.get(c.caller === data.me.id ? c.callee : c.caller);
    if (p) void callPerson(p, c.video);
    else notify("Пользователь больше недоступен");
  };
  const scrollDown = () =>
    requestAnimationFrame(() => {
      threadRef.current?.scrollTo({
        top: threadRef.current.scrollHeight,
        behavior: "smooth",
      });
    });
  async function send(voice?: Attachment) {
    if (!chat || sending || !ready) return;
    const a = voice || attachment,
      original = draft.trim();
    if (!original && !a) return;
    setEmojiOpen(false);
    setSending(true);
    let id = "",
      optimistic = false;
    const oldLink = link;
    let payload: Record<string, unknown> = {};
    try {
      if (original.length > 6000)
        throw new Error("Сообщение не должно быть длиннее 6000 символов");
      if (chat.kind === "secret" && a)
        throw new Error(
          "В секретном чате доступны зашифрованные текстовые сообщения",
        );
      if (!connected && a)
        throw new Error("Для отправки файла нужно подключение к сети");
      let text = voice ? "" : original;
      if (chat.kind === "secret") {
        await publishKey(data.me.id, data.me.publicKey);
        text = await encrypt(
          data.me.id,
          peer?.publicKey || null,
          chat.id,
          text,
        );
      }
      if (oldLink?.kind === "edit") {
        await act("edit-message", { id: oldLink.m.id, text });
        setLink(null);
        setDraft("");
        notify("Сообщение изменено");
        return;
      }
      id = crypto.randomUUID();
      const createdAt = new Date().toISOString();
      payload = {
        id,
        chatId: chat.id,
        text,
        type: a?.type || "text",
        media: a?.media || null,
        fileName: a?.fileName || null,
        duration: a?.duration || 0,
        replyTo: oldLink?.m.id || null,
        createdAt,
      };
      const m: Message = {
        id,
        chatId: chat.id,
        senderId: data.me.id,
        text,
        type: a?.type || "text",
        media: a?.media || null,
        fileName: a?.fileName || null,
        duration: a?.duration || 0,
        replyTo: oldLink?.m.id || null,
        encrypted: chat.kind === "secret",
        edited: false,
        reactions: {},
        createdAt,
        pending: true,
      };
      pending.current++;
      optimistic = true;
      setData((d) => ({ ...d, messages: [...d.messages, m] }));
      setDraft("");
      setLink(null);
      setAttachment(null);
      setChatSearch(null);
      scrollDown();
      if (!navigator.onLine || !connected) {
        safeStore(
          "tract-outbox:" + data.me.id,
          JSON.stringify([...readQueue(data.me.id), payload]),
        );
        notify("Сообщение будет отправлено при подключении");
        return;
      }
      await api("send", payload);
      setData((d) => ({
        ...d,
        messages: d.messages.map((m) =>
          m.id === id ? { ...m, pending: false } : m,
        ),
      }));
    } catch (e) {
      if (optimistic) {
        setData((d) => ({
          ...d,
          messages: d.messages.filter((m) => m.id !== id),
        }));
        setDraft(original);
        setAttachment(a);
        setLink(oldLink);
      }
      notify((e as Error).message);
    } finally {
      if (optimistic) pending.current--;
      setSending(false);
      if (connected && !pending.current)
        void sync().catch(() => setConnected(false));
      inputRef.current?.focus();
    }
  }
  async function record() {
    if (!chat || !ready) return;
    if (chat.kind === "secret") {
      notify(
        "В секретном чате доступны только зашифрованные текстовые сообщения",
      );
      return;
    }
    try {
      if (
        !navigator.mediaDevices?.getUserMedia ||
        typeof MediaRecorder === "undefined"
      )
        throw new Error(
          "Запись голоса недоступна в этом браузере. Используйте HTTPS и современный браузер.",
        );
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      recordStream.current = stream;
      const chunks: Blob[] = [];
      // Safari records AAC in MP4, Chrome/Android record Opus in WebM. Prefer a
      // format the other side can play without conversion when the browser
      // supports it; the server still converts WebM for older iOS devices.
      const preferred = [
        "audio/mp4;codecs=mp4a.40.2",
        "audio/mp4",
        "audio/webm;codecs=opus",
        "audio/webm",
        "audio/ogg;codecs=opus",
      ];
      const mimeType = preferred.find((type) => {
        try {
          return MediaRecorder.isTypeSupported(type);
        } catch {
          return false;
        }
      });
      const recorder = new MediaRecorder(
        stream,
        mimeType ? { mimeType, audioBitsPerSecond: 64000 } : {},
      );
      rec.current = recorder;
      discardRecord.current = false;
      setRecordSecs(0);
      setRecording(true);
      const autoStop = setTimeout(() => {
        if (recorder.state === "recording") recorder.stop();
      }, 180000);
      recorder.ondataavailable = (e) => {
        if (e.data.size) chunks.push(e.data);
      };
      recorder.onstop = async () => {
        clearTimeout(autoStop);
        stream.getTracks().forEach((t) => t.stop());
        setRecording(false);
        if (discardRecord.current) return;
        const blob = new Blob(chunks, {
          type: recorder.mimeType || "audio/webm",
        });
        if (blob.size > 4 * 1024 * 1024) {
          notify("Запись превышает 4 МБ. Запишите более короткое сообщение.");
          return;
        }
        await send({
          type: "voice",
          media: await toData(blob),
          fileName: "Голосовое сообщение",
          duration: Math.max(
            1,
            Math.round((Date.now() - recordStartedAt.current) / 1000),
          ),
        });
      };
      recorder.start();
    } catch (e) {
      notify(
        (e as Error).name === "NotAllowedError"
          ? "Разрешите доступ к микрофону в настройках браузера"
          : (e as Error).name === "NotFoundError"
            ? "Микрофон не найден. Подключите устройство для записи."
            : (e as Error).message,
      );
    }
  }
  async function fileSelected(file?: File) {
    if (uploadRef.current) uploadRef.current.value = "";
    if (!file) return;
    if (file.size > 4 * 1024 * 1024) {
      notify("Максимальный размер вложения — 4 МБ");
      return;
    }
    if (chat?.kind === "secret") {
      notify("Вложения в секретных чатах недоступны");
      return;
    }
    try {
      const isPhoto = /^image\/(png|jpeg|webp|gif)$/.test(file.type);
      const blob = isPhoto
        ? file
        : new Blob([file], { type: "application/octet-stream" });
      setAttachment({
        type: isPhoto ? "photo" : "file",
        media: await toData(blob),
        fileName: file.name,
      });
      inputRef.current?.focus();
    } catch (e) {
      notify((e as Error).message);
    }
  }
  const ask = (c: Confirmation) => {
    setConfirmError("");
    setConfirm(c);
    setMenu(false);
  };
  const actions: MessageActions = {
    forward: setForward,
    notice: notify,
    reply: (m, text) => {
      setLink({ kind: "reply", m, text });
      inputRef.current?.focus();
    },
    edit: (m, text) => {
      setLink({ kind: "edit", m, text });
      setDraft(text);
      inputRef.current?.focus();
    },
    remove: (m) =>
      ask({
        title: "Удалить сообщение?",
        description:
          "Сообщение будет удалено у всех участников чата. Это действие нельзя отменить.",
        label: "Удалить сообщение",
        run: async () => {
          await act("delete-message", { id: m.id });
          notify("Сообщение удалено");
        },
      }),
    save: (m) => doAct("save-message", { id: m.id }, "Сообщение в избранном"),
    pin: (m) => {
      setHiddenPins((x) => x.filter((id) => id !== activeId));
      doAct("pin-message", { id: m.id }, "Сообщение закреплено");
    },
    photo: setPhoto,
    react: (m, emoji) => {
      if (!ready) return;
      const ids = m.reactions[emoji] || [],
        reactions = {
          ...m.reactions,
          [emoji]: ids.includes(data.me.id)
            ? ids.filter((x) => x !== data.me.id)
            : [...ids, data.me.id],
        };
      setData((d) => ({
        ...d,
        messages: d.messages.map((x) =>
          x.id === m.id ? { ...x, reactions } : x,
        ),
      }));
      void act("react", { id: m.id, emoji }).catch((e) => {
        setData((d) => ({
          ...d,
          messages: d.messages.map((x) =>
            x.id === m.id ? { ...x, reactions: m.reactions } : x,
          ),
        }));
        notify(e.message);
      });
    },
  };
  const logoutNow = async () => {
    await api("logout");
    for (let index = localStorage.length - 1; index >= 0; index--) {
      const key = localStorage.key(index);
      if (
        key &&
        (key === "tract-offline" ||
          key === "tract-signed-out" ||
          key.startsWith("tract-outbox:") ||
          key.startsWith("tract-draft:"))
      )
        localStorage.removeItem(key);
    }
    window.location.replace("/");
  };
  const deleteChat = () => {
    if (!chat) return;
    ask({
      title: chat.owner === data.me.id ? "Удалить чат?" : "Покинуть чат?",
      description:
        chat.owner === data.me.id
          ? `«${chat.name}» и вся переписка будут удалены для всех участников.`
          : `Вы покинете «${chat.name}» и больше не будете получать сообщения.`,
      label: chat.owner === data.me.id ? "Удалить чат" : "Покинуть чат",
      run: async () => {
        await act("chat-delete", { chatId: chat.id });
        notify("Чат удалён из списка");
      },
    });
  };
  const countOnline =
    chat?.memberIds.filter((id) => persons.get(id)?.online).length || 0;
  const status =
    chat?.kind === "group"
      ? `${chat.memberIds.length} участников`
      : chat?.kind === "saved"
        ? "Личное облако"
        : chat?.kind === "secret"
          ? "Секретный чат"
          : peer?.online
            ? "в сети"
            : "был(а) недавно";
  return (
    <main
      className={`messenger ${mobileChat ? "mobile-conversation" : ""} ${data.me.preferences.compact ? "compact" : ""}`}
    >
      <Rail
        me={data.me}
        section={section}
        setSection={navigate}
        onSettings={() => setModal("settings")}
        onAdmin={() => setModal("admin")}
      />
      <Sidebar
        data={data}
        section={section}
        active={activeId}
        onSelect={selectChat}
        onNew={() => {
          if (section === "calls") {
            setChooseVideo(false);
            setModal("new-call");
          } else setModal("new");
        }}
        onPerson={setPerson}
        onCall={callFromLog}
        connected={connected}
        search={search}
        setSearch={setSearch}
        searchRef={searchRef}
        onSettings={() => setModal("settings")}
      />
      <section className="conversation" aria-label="Переписка">
        {chat ? (
          <>
            <header className="conversation-header">
              <IconButton
                icon={ArrowLeft}
                label="К списку чатов"
                className="mobile-back"
                onClick={() => setMobileChat(false)}
              />
              <button
                className="chat-identity"
                onClick={() => setModal("info")}
              >
                <Avatar src={chat.avatar} name={chat.name} size={43} />
                <span>
                  <strong>
                    {chat.kind === "secret" && <LockKeyhole size={15} />}{" "}
                    {chat.name}
                    {chat.kind === "group" && (
                      <ChevronDown className="name-chevron" size={15} />
                    )}
                  </strong>
                  <small>
                    {chat.typingIds?.length ? (
                      <span className="typing-label">
                        {persons.get(chat.typingIds[0])?.name.split(" ")[0]}{" "}
                        печатает…
                      </span>
                    ) : (
                      status
                    )}
                    {!chat.typingIds?.length && chat.kind === "group" && (
                      <>
                        <i className="status-separator" />
                        <span className="online-count">
                          {countOnline} в сети
                        </span>
                      </>
                    )}
                  </small>
                </span>
              </button>
              <div className="conversation-tools">
                {chat.kind !== "saved" && (
                  <>
                    <IconButton
                      icon={Phone}
                      label="Аудиозвонок"
                      onClick={() => startCall(false)}
                    />
                    <IconButton
                      icon={Video}
                      label="Видеозвонок"
                      onClick={() => startCall(true)}
                      className="video-tool"
                    />
                  </>
                )}
                <span className="tool-divider" />
                <IconButton
                  icon={Search}
                  label="Поиск в чате"
                  onClick={() => setChatSearch(chatSearch === null ? "" : null)}
                />
                <div className="header-menu-wrap">
                  <IconButton
                    icon={MoreHorizontal}
                    label="Действия с чатом"
                    onClick={() => setMenu(!menu)}
                  />
                  {menu && (
                    <>
                      <button
                        className="click-away"
                        onClick={() => setMenu(false)}
                        aria-label="Закрыть меню"
                      />
                      <div className="context-menu header-menu">
                        <button
                          onClick={() => {
                            setMenu(false);
                            setModal("info");
                          }}
                        >
                          <Info />
                          Информация о чате
                        </button>
                        <button
                          onClick={() => doAct("chat-pin", { chatId: chat.id })}
                        >
                          <Pin />
                          {chat.pinned ? "Открепить чат" : "Закрепить чат"}
                        </button>
                        <button
                          onClick={() =>
                            doAct("chat-mute", { chatId: chat.id })
                          }
                        >
                          {chat.muted ? <Bell /> : <BellOff />}
                          {chat.muted
                            ? "Включить уведомления"
                            : "Отключить уведомления"}
                        </button>
                        {hiddenPins.includes(chat.id) && (
                          <button
                            onClick={() => {
                              setHiddenPins((v) =>
                                v.filter((id) => id !== chat.id),
                              );
                              setMenu(false);
                            }}
                          >
                            <Pin />
                            Показать закреплённое
                          </button>
                        )}
                        {chat.kind === "group" && chat.owner === data.me.id && (
                          <button
                            onClick={() => {
                              setMenu(false);
                              setModal("edit-chat");
                            }}
                          >
                            <Pencil />
                            Редактировать группу
                          </button>
                        )}
                        {chat.kind !== "saved" && (
                          <button className="danger" onClick={deleteChat}>
                            <Trash2 />
                            {chat.owner === data.me.id
                              ? "Удалить чат"
                              : "Покинуть чат"}
                          </button>
                        )}
                      </div>
                    </>
                  )}
                </div>
              </div>
            </header>
            {chatSearch !== null ? (
              <div className="in-chat-search">
                <Search size={17} />
                <input
                  autoFocus
                  value={chatSearch}
                  onChange={(e) => setChatSearch(e.target.value)}
                  placeholder="Найти сообщение в этом чате"
                  aria-label="Найти сообщение в этом чате"
                />
                <span>{visible.length} сообщ.</span>
                <IconButton
                  icon={X}
                  label="Закрыть поиск"
                  onClick={() => setChatSearch(null)}
                  size={16}
                />
              </div>
            ) : chat.pinText && !hiddenPins.includes(chat.id) ? (
              <div className="pinned-message">
                <div className="pin-symbol">
                  <Pin size={18} />
                </div>
                <button className="pin-copy" onClick={() => setModal("pinned")}>
                  <strong>Закреплённое сообщение</strong>
                  <span>{chat.pinText}</span>
                </button>
                <IconButton
                  icon={X}
                  label="Скрыть закреплённое сообщение"
                  onClick={() => setHiddenPins((v) => [...v, chat.id])}
                  size={14}
                />
              </div>
            ) : null}
            {!connected && (
              <div className="offline-banner">
                <WifiOff size={14} />
                Без сети · сообщения сохраняются в очереди
                <button
                  onClick={() => {
                    void sync().catch(() =>
                      notify("Соединение ещё недоступно"),
                    );
                  }}
                >
                  Повторить
                </button>
              </div>
            )}
            <div
              className={
                "chat-canvas " +
                (data.me.preferences.wallpaper === false ? "plain" : "")
              }
            >
              <div
                className="thread-scroll"
                ref={threadRef}
                onScroll={() => {
                  const e = threadRef.current;
                  if (e) {
                    nearBottom.current =
                      e.scrollHeight - e.scrollTop - e.clientHeight < 90;
                    setShowDown(
                      !nearBottom.current &&
                        e.scrollHeight > e.clientHeight + 100,
                    );
                  }
                }}
              >
                <div className="thread-content">
                  {visible.length > 0 ? (
                    <>
                      <div className="date-divider">
                        <span />
                        <button
                          title="Показать предыдущие сообщения"
                          onClick={() => setShowEarlier(!showEarlier)}
                        >
                          {showEarlier
                            ? "Вся переписка"
                            : dayLabel(latestDate) === "Сегодня"
                              ? "Сегодня, " +
                                new Date(latestDate).toLocaleDateString(
                                  "ru-RU",
                                  { day: "numeric", month: "long" },
                                )
                              : dayLabel(latestDate)}
                          {showEarlier && <ChevronDown size={11} />}
                        </button>
                        <span />
                      </div>
                      {visible.map((m, i) => (
                        <div className="message-group" key={m.id}>
                          {showEarlier &&
                            i > 0 &&
                            new Date(
                              visible[i - 1].createdAt,
                            ).toDateString() !==
                              new Date(m.createdAt).toDateString() && (
                              <div className="date-divider">
                                <button>{dayLabel(m.createdAt)}</button>
                              </div>
                            )}
                          <ChatMessage
                            message={m}
                            person={persons.get(m.senderId)}
                            meId={data.me.id}
                            group={chat.kind === "group"}
                            peerKey={peer?.publicKey || null}
                            reply={
                              m.replyTo
                                ? data.messages.find((x) => x.id === m.replyTo)
                                : undefined
                            }
                            replyAuthor={
                              persons.get(
                                data.messages.find((x) => x.id === m.replyTo)
                                  ?.senderId || "",
                              )?.name
                            }
                            read={
                              chat.kind === "saved" ||
                              !chat.readAt ||
                              new Date(m.createdAt).getTime() <=
                                new Date(chat.readAt).getTime()
                            }
                            actions={actions}
                          />
                        </div>
                      ))}
                    </>
                  ) : (
                    <Empty
                      icon={
                        chatSearch
                          ? Search
                          : chat.kind === "secret"
                            ? LockKeyhole
                            : chat.kind === "saved"
                              ? Bookmark
                              : MessageCircle
                      }
                      title={
                        chatSearch
                          ? "Сообщения не найдены"
                          : chat.kind === "secret"
                            ? "Секретный чат"
                            : chat.kind === "saved"
                              ? "Ваше избранное"
                              : "Начните разговор"
                      }
                      text={
                        chatSearch
                          ? "Попробуйте другой поисковый запрос."
                          : chat.kind === "secret"
                            ? "Переписка шифруется на устройствах. Только вы и ваш собеседник можете прочитать сообщения."
                            : chat.kind === "saved"
                              ? "Сохраняйте важные сообщения, файлы и идеи в одном месте."
                              : "Отправьте первое сообщение — здесь начнётся ваша история."
                      }
                    />
                  )}
                </div>
              </div>
              {showDown && (
                <button
                  className="scroll-down"
                  onClick={scrollDown}
                  title="К последнему сообщению"
                >
                  <ArrowDown size={18} />
                </button>
              )}
              <div className="composer-area">
                {(link || attachment) && (
                  <div className="composition-preview">
                    {attachment ? (
                      attachment.type === "photo" ? (
                        <img src={attachment.media} alt="Вложение" />
                      ) : (
                        <FileText size={23} />
                      )
                    ) : link?.kind === "edit" ? (
                      <Pencil size={18} />
                    ) : (
                      <Reply size={19} />
                    )}
                    <span>
                      <strong>
                        {attachment
                          ? "Вложение"
                          : link?.kind === "edit"
                            ? "Редактирование"
                            : "Ответ · " +
                              (persons.get(link!.m.senderId)?.name ||
                                "Пользователь")}
                      </strong>
                      <small>
                        {attachment?.fileName || link?.text || "Сообщение"}
                      </small>
                    </span>
                    <IconButton
                      icon={X}
                      label="Отменить"
                      onClick={() => {
                        if (link?.kind === "edit") setDraft("");
                        setLink(null);
                        setAttachment(null);
                      }}
                      size={16}
                    />
                  </div>
                )}
                <form
                  className={"composer " + (recording ? "is-recording" : "")}
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (recording) stopRecord(false);
                    else void send();
                  }}
                >
                  <input
                    type="file"
                    ref={uploadRef}
                    className="hidden-input"
                    aria-label="Выбрать вложение"
                    onChange={(e) => void fileSelected(e.target.files?.[0])}
                  />
                  {recording ? (
                    <>
                      <IconButton
                        icon={Trash2}
                        label="Отменить запись"
                        onClick={() => stopRecord(true)}
                      />
                      <div className="record-label">
                        <i />
                        Запись голосового{" "}
                        <strong>{formatDuration(recordSecs)}</strong>
                      </div>
                      <button
                        type="submit"
                        className="send-button"
                        title="Отправить запись"
                      >
                        <Square size={16} fill="currentColor" />
                      </button>
                    </>
                  ) : (
                    <>
                      <IconButton
                        icon={Paperclip}
                        label="Прикрепить файл"
                        onClick={() =>
                          chat.kind === "secret"
                            ? notify("Секретный чат поддерживает только текст")
                            : uploadRef.current?.click()
                        }
                        className="attach-button"
                        size={21}
                      />
                      <textarea
                        rows={1}
                        ref={inputRef}
                        placeholder={
                          chat.kind === "secret"
                            ? "Секретное сообщение…"
                            : "Написать сообщение…"
                        }
                        value={draft}
                        maxLength={6000}
                        aria-label="Написать сообщение"
                        onChange={(e) => {
                          setDraft(e.target.value);
                          if (
                            ready &&
                            connected &&
                            Date.now() - typingTime.current > 2600 &&
                            chat.kind !== "saved"
                          ) {
                            typingTime.current = Date.now();
                            void api("typing", { chatId: chat.id }).catch(
                              () => {},
                            );
                          }
                        }}
                        onPaste={(e) => {
                          const file = e.clipboardData.files[0];
                          if (file) {
                            e.preventDefault();
                            void fileSelected(file);
                          }
                        }}
                        onKeyDown={(e) => {
                          if (
                            e.key === "Enter" &&
                            !e.shiftKey &&
                            !e.nativeEvent.isComposing &&
                            (data.me.preferences.enterSend !== false ||
                              e.ctrlKey)
                          ) {
                            e.preventDefault();
                            void send();
                          }
                        }}
                      />
                      <div className="emoji-wrap">
                        <IconButton
                          icon={Smile}
                          label="Эмодзи"
                          onClick={() => setEmojiOpen(!emojiOpen)}
                          size={20}
                        />
                        {emojiOpen && (
                          <>
                            <button
                              className="click-away"
                              aria-label="Закрыть эмодзи"
                              onClick={() => setEmojiOpen(false)}
                            />
                            <div className="emoji-picker">
                              <div className="form-section-heading">Эмодзи</div>
                              <div>
                                {[
                                  "😊",
                                  "❤️",
                                  "👍",
                                  "🔥",
                                  "🙌",
                                  "😍",
                                  "🎉",
                                  "🏔️",
                                  "🌿",
                                  "👋",
                                  "✨",
                                  "📸",
                                  "🤍",
                                  "👌",
                                  "🚀",
                                  "☕",
                                  "😂",
                                  "🤔",
                                  "💙",
                                  "🎒",
                                  "🥳",
                                  "🌄",
                                  "🫶",
                                  "💯",
                                ].map((e) => (
                                  <button
                                    type="button"
                                    key={e}
                                    onClick={() => {
                                      setDraft((v) => v + e);
                                      setEmojiOpen(false);
                                      inputRef.current?.focus();
                                    }}
                                  >
                                    {e}
                                  </button>
                                ))}
                              </div>
                            </div>
                          </>
                        )}
                      </div>
                      {draft.trim() || attachment ? (
                        <button
                          className="send-button"
                          type="submit"
                          title="Отправить сообщение"
                          aria-label="Отправить сообщение"
                          disabled={sending || !ready}
                        >
                          {sending ? (
                            <LoaderCircle size={19} className="spin" />
                          ) : (
                            <Send size={19} />
                          )}
                        </button>
                      ) : (
                        <button
                          className="send-button mic-button"
                          type="button"
                          title="Записать голосовое сообщение"
                          aria-label="Записать голосовое сообщение"
                          onClick={record}
                        >
                          <Mic size={20} />
                        </button>
                      )}
                    </>
                  )}
                </form>
                <div className="composer-hints">
                  <span>
                    {chat.kind === "secret" ? (
                      <>
                        <ShieldCheck size={11} />
                        Сквозное шифрование
                      </>
                    ) : (
                      <>
                        <CircleDot />{" "}
                        {chat.kind === "group"
                          ? "Групповой чат"
                          : chat.kind === "saved"
                            ? "Личная коллекция"
                            : "Личный чат"}
                      </>
                    )}
                  </span>
                  <span>
                    <kbd>Enter</kbd> — отправить
                  </span>
                </div>
              </div>
            </div>
          </>
        ) : (
          <Empty
            title="Выберите чат"
            text="Откройте диалог слева или начните новый разговор."
          >
            <button className="primary-btn" onClick={() => setModal("new")}>
              Новый чат
            </button>
          </Empty>
        )}
      </section>
      {modal === "new" || (modal === "edit-chat" && chat) ? (
        <ChatForm
          data={data}
          edit={modal === "edit-chat" ? chat : undefined}
          onClose={() => setModal(null)}
          action={act}
          onDone={(id) => {
            setSection("chats");
            selectChat(id);
          }}
        />
      ) : null}
      {modal === "info" && chat && (
        <ChatInfo
          chat={chat}
          data={data}
          onTimer={(seconds) =>
            doAct("chat-timer", { chatId: chat.id, seconds }, "Таймер обновлён")
          }
          onClose={() => setModal(null)}
          onEdit={() => setModal("edit-chat")}
          onMute={() =>
            doAct(
              "chat-mute",
              { chatId: chat.id },
              chat.muted ? "Звук включён" : "Уведомления отключены",
            )
          }
          onPhoto={(m) => {
            setModal(null);
            setPhoto(m);
          }}
          onPerson={(p) => {
            setModal(null);
            setPerson(p);
          }}
        />
      )}
      {modal === "settings" && (
        <Settings
          data={data}
          action={act}
          onClose={() => setModal(null)}
          onAdmin={() => setModal("admin")}
          notify={notify}
          install={install}
          onLogout={() => {
            setModal(null);
            ask({
              title: "Выйти из аккаунта?",
              description:
                "Вы выйдете из аккаунта на этом устройстве. Чтобы продолжить общение, войдите по номеру телефона и паролю.",
              label: "Выйти",
              run: logoutNow,
            });
          }}
        />
      )}
      {modal === "admin" && data.me.role === "admin" && (
        <Admin
          data={data}
          action={act}
          onClose={() => setModal(null)}
          notify={notify}
        />
      )}
      {(modal === "call-picker" || modal === "new-call") && (
        <Dialog
          title="Кому позвонить?"
          kicker={chooseVideo ? "ВИДЕОЗВОНОК" : "АУДИОЗВОНОК"}
          onClose={() => setModal(null)}
        >
          <div className="dialog-body">
            <p className="form-intro">
              Выберите собеседника для личного звонка.
            </p>
            {data.people
              .filter(
                (p) =>
                  p.id !== data.me.id &&
                  (modal === "new-call" || chat?.memberIds.includes(p.id)),
              )
              .map((p) => (
                <button
                  className="person-row"
                  key={p.id}
                  onClick={() => callPerson(p, chooseVideo)}
                >
                  <Avatar
                    name={p.name}
                    src={p.avatar}
                    size={42}
                    online={p.online}
                  />
                  <span className="row-copy">
                    <strong>{p.name}</strong>
                    <small>{p.online ? "в сети" : "был(а) недавно"}</small>
                  </span>
                  {chooseVideo ? <Video size={17} /> : <Phone size={16} />}
                </button>
              ))}
          </div>
        </Dialog>
      )}
      {modal === "pinned" && chat && (
        <Dialog
          title="Закреплённое сообщение"
          kicker={chat.name}
          onClose={() => setModal(null)}
        >
          <div className="dialog-body">
            <div className="pinned-detail">
              <Pin size={21} />
              <p>
                {data.messages.find((m) => m.id === chat.pinId)?.encrypted
                  ? "Секретное сообщение. Откройте его в переписке."
                  : data.messages.find((m) => m.id === chat.pinId)?.text ||
                    chat.pinText}
              </p>
            </div>
            <button
              className="secondary-btn full"
              onClick={() => {
                setModal(null);
                setShowEarlier(true);
                setTimeout(
                  () =>
                    document
                      .getElementById("msg-" + chat.pinId)
                      ?.scrollIntoView({ block: "center", behavior: "smooth" }),
                  50,
                );
              }}
            >
              Перейти к сообщению <ArrowRight size={15} />
            </button>
          </div>
        </Dialog>
      )}
      {person && (
        <Dialog
          title="Профиль контакта"
          kicker="КОНТАКТЫ"
          onClose={() => setPerson(null)}
        >
          <div className="dialog-body">
            <div className="info-profile">
              <Avatar
                name={person.name}
                src={person.avatar}
                size={82}
                online={person.online}
              />
              <h3>{person.name}</h3>
              {person.handle && (
                <span className="handle-tag">@{person.handle}</span>
              )}
              <span>{person.online ? "в сети" : "был(а) недавно"}</span>
            </div>
            <p className="person-bio">{person.bio || "Пользователь Tract"}</p>
            {person.phone && (
              <p className="person-phone">
                <Phone size={15} />
                {person.phone}
              </p>
            )}
            <div className="profile-action-grid">
              <button onClick={() => direct(person)}>
                <MessageCircle />
                Написать
              </button>
              <button onClick={() => callPerson(person, false)}>
                <Phone />
                Позвонить
              </button>
              <button onClick={() => callPerson(person, true)}>
                <Video />
                Видео
              </button>
            </div>
            <button
              className="secondary-btn full"
              onClick={() => direct(person, true)}
            >
              <LockKeyhole size={15} />
              Открыть секретный чат
            </button>
          </div>
        </Dialog>
      )}
      {forward && (
        <Dialog
          title="Переслать сообщение"
          kicker="ВЫБЕРИТЕ ЧАТ"
          onClose={() => setForward(null)}
        >
          <div className="dialog-body">
            <p className="form-intro">
              Сообщение появится в выбранном чате с указанием автора.
            </p>
            {data.chats
              .filter((c) => c.kind !== "secret" && c.id !== forward.chatId)
              .map((c) => (
                <button
                  className="person-row"
                  key={c.id}
                  onClick={async () => {
                    try {
                      await act("forward-message", {
                        id: forward.id,
                        chatId: c.id,
                      });
                      setForward(null);
                      notify("Переслано в «" + c.name + "»");
                    } catch (e) {
                      notify((e as Error).message);
                    }
                  }}
                >
                  <Avatar name={c.name} src={c.avatar} size={38} />
                  <span className="row-copy">
                    <strong>{c.name}</strong>
                    <small>
                      {c.kind === "group"
                        ? "Группа"
                        : c.kind === "saved"
                          ? "Личное облако"
                          : "Личный чат"}
                    </small>
                  </span>
                  <ChevronRight size={15} />
                </button>
              ))}
          </div>
        </Dialog>
      )}
      {photo && (
        <Dialog
          title={photo.fileName || "Фотография"}
          kicker={persons.get(photo.senderId)?.name || "МЕДИА"}
          wide
          className="photo-dialog"
          onClose={() => setPhoto(null)}
        >
          <img
            className="expanded-photo"
            src={photo.media!}
            alt={photo.fileName || "Фотография"}
          />
          <div className="photo-detail-footer">
            <span>{photo.text}</span>
            <a
              title="Скачать фотографию"
              aria-label="Скачать фотографию"
              href={photo.media!}
              download={photo.fileName || "photo.jpg"}
            >
              <Download size={19} />
            </a>
          </div>
        </Dialog>
      )}
      {confirm && (
        <Dialog
          title={confirm.title}
          kicker="ПОДТВЕРЖДЕНИЕ"
          onClose={() => !confirmBusy && setConfirm(null)}
        >
          <div className="dialog-body">
            <p className="confirm-description">{confirm.description}</p>
            {confirmError && <div className="form-error">{confirmError}</div>}
            <div className="dialog-actions">
              <button
                className="secondary-btn"
                onClick={() => setConfirm(null)}
              >
                Отмена
              </button>
              <button
                className="danger-btn"
                disabled={confirmBusy}
                onClick={async () => {
                  setConfirmBusy(true);
                  try {
                    await confirm.run();
                    setConfirm(null);
                  } catch (e) {
                    setConfirmError((e as Error).message);
                  } finally {
                    setConfirmBusy(false);
                  }
                }}
              >
                {confirmBusy ? (
                  <LoaderCircle className="spin" size={15} />
                ) : null}
                {confirm.label}
              </button>
            </div>
          </div>
        </Dialog>
      )}
      {callTarget && (
        <CallDialog
          target={callTarget}
          meId={data.me.id}
          onClose={() => {
            setCallTarget(null);
            void sync().catch(() => {});
          }}
        />
      )}
      {toast && (
        <div className="toast" role="status">
          <span className="toast-icon">
            <Check size={14} />
          </span>
          {toast}
          <button aria-label="Скрыть уведомление" onClick={() => setToast("")}>
            <X size={13} />
          </button>
        </div>
      )}
    </main>
  );
}
function CircleDot() {
  return (
    <svg width="11" height="11" viewBox="0 0 12 12" fill="none">
      <circle cx="6" cy="6" r="4" stroke="currentColor" />
      <circle cx="6" cy="6" r="1.4" fill="currentColor" />
    </svg>
  );
}
