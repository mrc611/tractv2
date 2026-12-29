"use client";
import { loadPrivate, mergePrivate, privateAction, postPrivate, pumpPrivate, markPrivateRead } from "@/lib/private-chat";
import { cleanDocument, cleanMedia } from "@/lib/clean-upload";
import { withBase } from "@/lib/base";
import {
  startTransition,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { MotionConfig } from "framer-motion";
import {
  Eye,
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
  UserPlus,
  UserX,
  Megaphone,
  Bold,
  Italic,
  Underline,
  Strikethrough,
  EyeOff,
  Code,
  SquareCode,
  Link,
  Heading1,
  Heading2,
  Quote,
  List,
  ListOrdered,
  Plus,
  Undo2,
  Redo2,
  Sparkles,
  Newspaper,
  PenLine,
  Table2,
  ListChecks,
  AlignLeft,
  Minus,
} from "lucide-react";
import {
  api,
  preview,
  time,
  dayLabel,
  subscriberLabel,
  type Snapshot,
  type Person,
  type Chat,
  type Message,
  type Call,
} from "@/lib/types";
import {
  publishKey,
  encryptForDevices,
  decrypt,
  localPublicKey,
  currentDeviceId,
} from "@/lib/secret";
import {
  loadSecretStore, flushSecrets,
  addLocalChat,
  addLocalMessage,
  addLocalPerson,
  draftChatId,
  isDraftChatId,
  mergeSecretStore,
  readSecretStore,
  removeLocalChat,
  removeLocalMessage,
  updateLocalMessage,
  writeSecretStore,
} from "@/lib/secret-store";
import { clearMediaCache, startPwa } from "@/lib/pwa";
import { disablePush, ensurePush } from "@/lib/push-client";
import { syncAppBadge } from "@/lib/badge";
import { MOBILE_TABS, MobileTabs, type MobileTab } from "./MobileTabs";
import { MobileSettings } from "./MobileSettings";
import { PersonProfile } from "./PersonProfile";
import { useScreenHistory } from "@/lib/nav";
import { bindHorizontalSwipe } from "@/lib/swipe";
import { isTGMobileViewport, TGChatRoom, TGHeader, TGNavigationStack, TGPhotoViewer, useTGMobileViewport } from "./tg-ios-kit";
import {
  Avatar,
  Dialog,
  IconButton,
  Empty,
  SearchBox,
  formatDuration,
} from "./ui";
import { Sidebar, type Section } from "./Sidebar";
import ChatMessage, { type MessageActions } from "./ChatMessage";
import { ChatForm, ChatInfo } from "./ChatForms";
import { Admin } from "./Admin";
import { CallDialog, type CallTarget } from "./CallDialog";
import { haptic, tapHaptic } from "@/lib/haptics";
import { isImage, preparePhoto } from "@/lib/image";
import { formatBytes, MAX_UPLOAD_BYTES, uploadChatFile } from "@/lib/upload";
import { markAppReady } from "./Splash";
import { useKeyboard } from "@/lib/keyboard";
import { PasscodeLock } from "./PasscodeLock";
import { RichBlocks } from "./RichBlocks";
import { RichText } from "./RichText";
import {
  RichEditor,
  type RichEditorHandle,
  type RichFormat,
} from "./RichEditor";
import {
  ArticleEditor,
  type ArticleEditorHandle,
  type ArticleFormat,
} from "./ArticleEditor";
import { stripRichText } from "@/lib/rich-text";
import {
  parseRichJson,
  richDocToMarkup,
  richDocToText,
  sanitizeRichDoc,
  type RichDoc,
} from "@/lib/rich-blocks";
import {
  hasPasscode,
  removePasscode,
  getAutoLock,
} from "@/lib/passcode";


type Attachment = {
  type: "photo" | "video" | "file" | "voice";
  media: string;
  fileName: string;
  duration?: number;
  // Present for freshly picked attachments that still need to be streamed
  // to /api/files/* before the message is sent. Voice messages stay inline.
  file?: Blob;
  size?: number;
  mime?: string;
  serverMedia?: string;
};
type AuthorSignatureMode = "none" | "name" | "handle";
type InstallPrompt = Event & {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: string }>;
};
type SecretRelayItem = {
  id: string;
  from: string;
  fromDeviceId?: string | null;
  toDeviceId?: string | null;
  kind: string;
  chatId: string;
  messageId: string | null;
  text: string;
  createdAt: string;
};
const secretDevicesOf = (
  p?: Person | null,
): { id: string; publicKey: string }[] =>
  p?.devices?.length
    ? p.devices.filter((d) => d.publicKey)
    : p?.publicKey
      ? [{ id: "primary", publicKey: p.publicKey }]
      : [];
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
// Attachments are relayed through /api/media/<id>; forwarding or saving one
// re-uploads the bytes while this device still has them cached.
const refreshedMedia = async (m: Message): Promise<Record<string, unknown>> => {
  if (!m.media || m.media.startsWith("data:")) return {};
  const response = await fetch(m.media);
  if (!response.ok)
    throw new Error(
      "Вложение больше не хранится на сервере. Отправьте его заново с устройства, где оно сохранено.",
    );
  // Forwarding/saving re-uploads the bytes inline; never pull a multi-hundred
  // megabyte (or 4 GB) document into browser memory for that.
  const length = Number(response.headers.get("content-length") || 0);
  if (length > 24 * 1024 * 1024) {
    void response.body?.cancel();
    throw new Error(
      "Большой файл нельзя переслать или сохранить таким способом — скачайте его на устройство.",
    );
  }
  return { media: await toData(await response.blob()) };
};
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
const LIST_TABS = MOBILE_TABS.filter((tab) => tab !== "settings");
// A secret chat opened but never messaged exists only in memory (The
// lazy secret-chat mechanic): nothing is persisted and no invite is sent
// until the first message. While it is open, it is re-injected into every
// merged snapshot so polls cannot make the open composer vanish.
const withPendingSecretChat = (
  snapshot: Snapshot,
  pending: { chat: Chat; person: Person } | null,
): Snapshot => {
  if (!pending) return snapshot;
  if (snapshot.chats.some((chat) => chat.id === pending.chat.id))
    return snapshot;
  return {
    ...snapshot,
    chats: [...snapshot.chats, pending.chat],
    people: snapshot.people.some((person) => person.id === pending.person.id)
      ? snapshot.people
      : [...snapshot.people, pending.person],
  };
};

export default function Messenger({
  initial,
  build,
  version,
}: {
  initial: Snapshot;
  build: string;
  version: string;
}) {
  useEffect(() => {
    const applyTheme = () => {
      const saved = localStorage.getItem("tract-theme");
      document.documentElement.dataset.tractTheme = saved === "light" ? "light" : "dark";
    };
    applyTheme();
    window.addEventListener("storage", applyTheme);
    window.addEventListener("tract:theme-change", applyTheme);
    return () => {
      window.removeEventListener("storage", applyTheme);
      window.removeEventListener("tract:theme-change", applyTheme);
    };
  }, []);
  const [data, setData] = useState(() => {
      // Server-rendered and first client render must match: local secret chats
      // are merged after hydration by the first sync.
      const chats = initial.chats.filter((chat) => chat.kind !== "secret");
      const ids = new Set(chats.map((chat) => chat.id));
      return {
        ...initial,
        chats,
        messages: initial.messages.filter((message) => ids.has(message.chatId)),
      };
    }),
    [activeId, setActiveId] = useState(
      initial.chats.find(
        (chat) => chat.kind !== "saved" && chat.kind !== "secret",
      )?.id || "",
    ),
    [section, setSection] = useState<Section>("chats"),
    [ready, setReady] = useState(true),
    [connected, setConnected] = useState(true),
    [mobileChat, setMobileChat] = useState(false);
  // Консоль администратора открывается на выбранной вкладке.
  const [adminTab, setAdminTab] = useState<"users" | "security">("users");
  const [modal, setModal] = useState<string | null>(null),
    [newKind, setNewKind] = useState<"direct" | "group" | "secret" | "channel">(
      "direct",
    ),
    [search, setSearch] = useState(""),
    [chatSearch, setChatSearch] = useState<string | null>(null),
    [menu, setMenu] = useState(false),
    [toast, setToast] = useState(""),
    // In-app incoming-message banners (Messenger-style), shown only while
    // the app is open and looking at a different chat. The OS push for the
    // same message is suppressed by the service worker in that case.
    [inboxToasts, setInboxToasts] = useState<
      {
        key: string;
        chatId: string;
        title: string;
        body: string;
        avatar?: string;
      }[]
    >([]),
    [highlightId, setHighlightId] = useState<{ id: string; nonce: number } | null>(
      null,
    ),
    // Active @-mention being typed in the composer: caret range + query.
    [mention, setMention] = useState<{ start: number; end: number; query: string } | null>(
      null,
    ),
    [mentionIx, setMentionIx] = useState(0),
    [mentionDismissed, setMentionDismissed] = useState(""),
    [draft, setDraft] = useState(""),
    // Which chat the current draft text belongs to. The save effect only
    // writes while this matches the active chat, so a chat switch can
    // never persist the previous chat's text under the new chat's key.
    [draftOwnerId, setDraftOwnerId] = useState<string | null>(null),
    [authorSignatureMode, setAuthorSignatureMode] =
      useState<AuthorSignatureMode>("none"),
    [postPreview, setPostPreview] = useState(false),
    [postEditorOpen, setPostEditorOpen] = useState(false),
    [postFormatOpen, setPostFormatOpen] = useState(false),
    [postEmojiOpen, setPostEmojiOpen] = useState(false),
    [postTrayOpen, setPostTrayOpen] = useState(true),
    [postSignatureOpen, setPostSignatureOpen] = useState(false),
    // «Статья» mode inside the post sheet: the block editor replaces the
    // markup RichEditor. `draft` stays the plain-text projection while in
    // article mode so length checks, counters and fallbacks keep working.
    [postMode, setPostMode] = useState<"text" | "article">("text"),
    [articleDoc, setArticleDoc] = useState<RichDoc | null>(null),
    [sending, setSending] = useState(false),
    [attachment, setAttachment] = useState<Attachment | null>(null),
    [uploadProgress, setUploadProgress] = useState<number | null>(null),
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
    [selecting, setSelecting] = useState(false),
    [selected, setSelected] = useState<Set<string>>(new Set()),
    [deleteTarget, setDeleteTarget] = useState<{
      ids: string[] | null;
    } | null>(null),
    [install, setInstall] = useState<InstallPrompt | null>(null),
    [settings, setSettings] = useState({ open: false, session: 0 }),
    [secretPrimary, setSecretPrimary] = useState(false),
    [recording, setRecording] = useState(false),
    [recordSecs, setRecordSecs] = useState(0);
  const [hiddenPins, setHiddenPins] = useState<string[]>([]);
  // Блокировка приложения кодом (как «Пасс-код» в iOS). Код —
  // локальный для устройства (localStorage), поэтому решение о блокировке
  // принимаем по хранилищу этого устройства, а не по серверному флагу.
  const [passcodeLocked, setPasscodeLockedState] = useState(
    hasPasscode(data.me.id),
  );
  // Зеркало в ref: sync/pullSecret проверяют его синхронно, без ожидания
  // ре-рендера, поэтому заблокированное приложение не ходит в сеть вообще.
  const passcodeLockedRef = useRef(passcodeLocked);
  const setPasscodeLocked = (locked: boolean) => {
    passcodeLockedRef.current = locked;
    setPasscodeLockedState(locked);
  };
  const searchRef = useRef<HTMLInputElement>(null),
    inputRef = useRef<HTMLTextAreaElement>(null),
    uploadRef = useRef<HTMLInputElement>(null),
    uploadAbortRef = useRef<AbortController | null>(null),
    threadRef = useRef<HTMLDivElement>(null),
    conversationRef = useRef<HTMLElement>(null),
    messengerRef = useRef<HTMLElement>(null),
    rec = useRef<MediaRecorder | null>(null),
    recordStream = useRef<MediaStream | null>(null),
    recordStartedAt = useRef(0),
    discardRecord = useRef(false),
    toastTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined),
    pending = useRef(0),
    pendingSearch = useRef(false),
    avatarLong = useRef(false),
    avatarPress = useRef(0),
    avatarPressTimer = useRef<number | null>(null),
    richSelection = useRef<{ start: number; end: number } | null>(null),
    postRichSelection = useRef<{ start: number; end: number } | null>(null),
    postEditorRichRef = useRef<RichEditorHandle | null>(null),
    articleEditorRef = useRef<ArticleEditorHandle | null>(null),
    composerRichRef = useRef<RichEditorHandle | null>(null),
    draftBeforeEditRef = useRef<string | null>(null),
    // A secret chat opened but never messaged lives only in memory: no store
    // row, no contact and no invite reach the peer before the first message
    // (The lazy secret-chat mechanic). It is re-injected into merged
    // snapshots while open and dropped the moment it is left or sent.
    pendingSecret = useRef<{ chat: Chat; person: Person } | null>(null),
    viewedChannelPosts = useRef(new Set<string>()),
    nearBottom = useRef(true),
    dataRef = useRef(data),
    flushing = useRef(false),
    typingTime = useRef(0),
    linkHandled = useRef(false),
    syncSeq = useRef(0),
    deliveredIds = useRef(new Set<string>()),
    dismissedCalls = useRef(new Set<string>()),
    pendingCall = useRef(""),
    activeIdRef = useRef(activeId),
    privateNoticeAt = useRef(0);
  useEffect(() => {
    activeIdRef.current = activeId;
  }, [activeId]);
  useEffect(() => {
    if (!highlightId) return;
    const timer = window.setTimeout(() => setHighlightId(null), 2400);
    return () => window.clearTimeout(timer);
  }, [highlightId]);
  // Device-store merge that survives snapshot syncs: the not-yet-messaged
  // secret chat (and its peer) is held in memory only and re-injected after
  // every merge so the open composer does not vanish on the next poll. It is
  // persisted (and cleared) the moment the first message is sent.
  const mergeSecret = useCallback(
    (snapshot: Snapshot): Snapshot =>
      withPendingSecretChat(
        mergeSecretStore(mergePrivate(snapshot), dataRef.current.me.id),
        pendingSecret.current,
      ),
    [],
  );
  // Dropping the in-memory secret room (leaving before the first message):
  // nothing was persisted, so it simply stops being re-injected by merges
  // and disappears from the chat list.
  const discardPendingSecret = useCallback(() => {
    if (!pendingSecret.current) return;
    pendingSecret.current = null;
    setData((current) => mergeSecret(current));
  }, [mergeSecret]);
  const mobileViewport = useTGMobileViewport();
  const mobileSettings = settings.open;
  const activeTab = mobileSettings ? "settings" : section === "saved" ? "chats" : section;
  const overlayOpen = Boolean(modal || person || callTarget || forward || photo || confirm || deleteTarget || postEditorOpen);
  const closePostEditor = useCallback(() => {
    if (postPreview) { setPostPreview(false); return; }
    // Closing the editor mid-edit must restore the pre-edit composer draft,
    // exactly like cancelling from the context chip; otherwise Escape/X left
    // the edited text in the composer as an unsent "new" draft and kept the
    // edit link alive. An attachment picked inside the editor is dropped too,
    // so it can never silently replace the edited message's media.
    if (link?.kind === "edit") {
      setDraft(draftBeforeEditRef.current ?? "");
      draftBeforeEditRef.current = null;
      setLink(null);
      setAttachment(null);
    }
    setPostMode("text");
    setArticleDoc(null);
    setPostEditorOpen(false);
  }, [link, postPreview]);
  // Plain draft → block document seed when «Статья» is opened on existing
  // markup text: paragraphs from blank-line splits, marks dropped (the
  // reverse trip through richDocToMarkup restores the common ones).
  const docFromDraft = (text: string): RichDoc => {
    const plain = stripRichText(text).trim();
    if (!plain) return { type: "doc", content: [{ type: "paragraph" }] };
    const doc = sanitizeRichDoc({
      type: "doc",
      content: plain
        .split(/\n{2,}/)
        .map((chunk) => chunk.trim())
        .filter(Boolean)
        .map((chunk) => ({
          type: "paragraph",
          content: chunk
            .split("\n")
            .flatMap((line, i) =>
              i === 0
                ? [{ type: "text", text: line }]
                : [{ type: "hardBreak" }, { type: "text", text: line }],
            ),
        })),
    });
    return doc || { type: "doc", content: [{ type: "paragraph" }] };
  };
  const enterArticleMode = () => {
    if (postMode === "article") {
      articleEditorRef.current?.focus();
      return;
    }
    if (!articleDoc) setArticleDoc(docFromDraft(draft));
    setPostMode("article");
    requestAnimationFrame(() => articleEditorRef.current?.focus());
  };
  const exitArticleMode = () => {
    const doc = articleEditorRef.current?.getDoc() || articleDoc;
    if (doc) {
      setArticleDoc(doc);
      setDraft(richDocToMarkup(doc));
    }
    setPostMode("text");
    requestAnimationFrame(() => postEditorRichRef.current?.focus());
  };
  const resetArticleState = () => {
    setPostMode("text");
    setArticleDoc(null);
  };
  const closeSettings = useCallback(() => {
    // Reset the settings subpage when leaving, while keeping its next visit ready.
    setSettings((current) => current.open ? { open: false, session: current.session + 1 } : current);
  }, []);
  const switchTab = useCallback((tab: MobileTab) => {
    // Tab paging already animates on the compositor; rendering the next
    // (mounted) screen must not block frames or restart that animation.
    startTransition(() => {
      setModal(null);
      setPerson(null);
      setMenu(false);
      discardPendingSecret();
      setMobileChat(false);
      setChatSearch(null);
      if (tab === "settings") {
        setSettings((current) => current.open ? current : { ...current, open: true });
      } else {
        closeSettings();
        setSection(tab);
        setSearch("");
      }
    });
  }, [closeSettings, discardPendingSecret]);
  const openSearch = useCallback(() => {
    if (activeTab === "chats") {
      searchRef.current?.focus();
      return;
    }
    // The search lives in the chats list, so land there first and focus it
    // after the tab switch has committed.
    pendingSearch.current = true;
    switchTab("chats");
  }, [activeTab, switchTab]);
  useEffect(() => {
    if (!pendingSearch.current || activeTab !== "chats") return;
    pendingSearch.current = false;
    searchRef.current?.focus();
  }, [activeTab]);

  const previousChat = useRef("");
  const closeConversation = useCallback(() => {
    if (dataRef.current.chats.some(c => c.id === activeId && c.kind === "saved")) {
      setSection("chats");
      const others = dataRef.current.chats.filter(c => c.kind !== "saved");
      setActiveId((others.find(c => c.id === previousChat.current) ?? others[0])?.id ?? "");
    }
    // Backing out of a not-yet-messaged secret chat discards the in-memory
    // room entirely: it must not linger in the chat list.
    discardPendingSecret();
    setMobileChat(false);
    setChatSearch(null);
  }, [discardPendingSecret, activeId]);
  useScreenHistory(mobileChat, closeConversation);
  useScreenHistory(mobileSettings, closeSettings);
  useScreenHistory(Boolean(callTarget), () => setCallTarget(null));
  // Keep the newest message in view while the keyboard resizes the thread.
  useKeyboard(() => {
    const element = threadRef.current;
    if (element && nearBottom.current)
      element.scrollTop = element.scrollHeight;
  });
  useEffect(() => {
    dataRef.current = data;
  }, [data]);
  // The ordinary composer grows with its text in every chat kind (direct,
  // group, secret and saved). Channel posts use the full-screen editor
  // instead, but the inline field still honours saved drafts and edits.
  function resizeComposer(element: HTMLTextAreaElement | null = inputRef.current) {
    if (!element) return;
    element.style.height = "auto";
    const max = Math.max(
      180,
      Math.min(560, Math.floor(window.innerHeight * 0.6)),
    );
    element.style.height = Math.min(element.scrollHeight, max) + "px";
  }
  useEffect(() => {
    const frame = requestAnimationFrame(() => resizeComposer());
    return () => cancelAnimationFrame(frame);
  }, [draft, recording]);
  useEffect(() => {
    const onResize = () => resizeComposer();
    window.addEventListener("resize", onResize);
    window.addEventListener("orientationchange", onResize);
    return () => {
      window.removeEventListener("resize", onResize);
      window.removeEventListener("orientationchange", onResize);
    };
  }, []);
  useEffect(() => {
    if (!postEditorOpen) return;
    const frame = requestAnimationFrame(() => {
      if (!postEditorRichRef.current) return;
      postEditorRichRef.current.focusEnd();
    });
    return () => cancelAnimationFrame(frame);
  }, [postEditorOpen]);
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
  const receive = useCallback((snapshot: Snapshot) => {
    // Server secret chats no longer exist; the local device store is merged in.
    const s = mergeSecret(snapshot);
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
            encrypted: /^611\./.test(String(q.text)),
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
        : (s.chats.find(
            (c) =>
              c.kind !== "saved" &&
              !isDraftChatId(c.id) &&
              c.hasMessages !== false,
          ) ||
            s.chats.find((c) => c.kind !== "saved"))?.id ||
          s.chats[0]?.id ||
          "",
    );

    setConnected(true);
    setReady(true);
  }, [mergeSecret]);
  useEffect(() => {
    if (!ready || passcodeLocked) return;
    const uid = data.me.id;
    let alive = true;
    const failed = () => notify("Не удалось записать историю. Проверьте место на устройстве и закройте другие вкладки Tract");
    const tick = async () => {
      if (!alive || passcodeLockedRef.current) return;
      try {
        await Promise.all([loadSecretStore(uid), loadPrivate(uid)]);
        if (!alive) return;
        if (localStorage.getItem("tract-offline")) localStorage.removeItem("tract-offline");
        setData(d => mergeSecret(d));
        if (navigator.onLine) {
          // Device keys can be registered after this tab's last snapshot.
          // Refresh the device directory before choosing encrypted relay targets.
          const response = await fetch(withBase("/api/tract"), { cache: "no-store" });
          if (!response.ok) throw new Error("Не удалось обновить список устройств");
          const freshSnapshot: Snapshot = await response.json();
          if (freshSnapshot.me.id !== uid) throw new Error("Сменился аккаунт. Обновите страницу");
          await pumpPrivate(freshSnapshot);
        }
        if (alive) setData(d => mergeSecret(d));
      } catch (e) {
        if (alive && !(e instanceof TypeError)) {
          const now = Date.now();
          if (now - privateNoticeAt.current > 30000) {
            privateNoticeAt.current = now;
            notify((e as Error).message);
          }
        }
      }
    };
    void tick();
    const interval = window.setInterval(() => { if (!document.hidden) void tick(); }, 4000);
    window.addEventListener("tract:storage-error", failed);
    return () => {
      alive = false;
      window.clearInterval(interval);
      window.removeEventListener("tract:storage-error", failed);
    };
  }, [ready, passcodeLocked, data.me.id, mergeSecret, notify]);
  const pushInboxToast = useCallback(
    (t: { chatId: string; title: string; body: string; avatar?: string }) => {
      if (dataRef.current.me.preferences.notifications === false) return;
      const key = t.chatId + ":" + Date.now();
      setInboxToasts((list) =>
        [{ ...t, key }, ...list.filter((x) => x.chatId !== t.chatId)].slice(0, 3),
      );
      window.setTimeout(() => {
        setInboxToasts((list) => list.filter((x) => x.key !== key));
      }, 6500);
    },
    [],
  );
  const dismissInboxToast = useCallback((chatId: string) => {
    setInboxToasts((list) => list.filter((x) => x.chatId !== chatId));
  }, []);
  const playBeep = useCallback(() => {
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
  }, []);
  const openChatById = useCallback(
    (chatId: string) => {
      if (!dataRef.current.chats.some((c) => c.id === chatId)) return;
      if (pendingSecret.current?.chat.id !== chatId) discardPendingSecret();
      setActiveId(chatId);
      setMobileChat(true);
      setSection("chats");
      setModal(null);
      setPerson(null);
      dismissInboxToast(chatId);
    },
    [discardPendingSecret, dismissInboxToast],
  );
  const openMessageById = useCallback(
    (chatId: string, messageId: string) => {
      if (!dataRef.current.chats.some((c) => c.id === chatId)) {
        notify("Чат недоступен на этом устройстве");
        return;
      }
      openChatById(chatId);
      setChatSearch(null);
      setHighlightId({ id: messageId, nonce: Date.now() });
      window.setTimeout(() => {
        document
          .getElementById("msg-" + messageId)
          ?.scrollIntoView({ behavior: "smooth", block: "center" });
      }, 90);
    },
    [notify, openChatById],
  );
  const sync = useCallback(async () => {
    // Пока приложение заблокировано код-паролем, контент не запрашивается:
    // возвращаем последний снапшот, на сеть не ходим.
    if (passcodeLockedRef.current) return dataRef.current;
    const ticket = ++syncSeq.current;
    const r = await fetch(withBase("/api/tract"), { cache: "no-store" });
    if (r.status === 401) {
      window.location.replace(withBase("/?session=expired"));
      throw new Error("Сессия завершена");
    }
    if (!r.ok) throw new Error("Сервер временно недоступен");
    const s: Snapshot = await r.json();
    if (s.me.id !== dataRef.current.me.id) throw new Error("Сменился аккаунт. Обновите страницу");
    if (ticket !== syncSeq.current || pending.current) return s;
    // Fresh incoming messages since the previous snapshot. While the app
    // is open and looking at another chat they become Messenger-style
    // in-app banners; a banner is never duplicated into an OS push (the
    // service worker already suppresses pushes for visible clients, and
    // the page must not showNotification on top of that). OS pushes cover
    // the case when no visible client exists.
    const fresh = deliveredIds.current.size
      ? s.messages.filter(
          (m) =>
            !deliveredIds.current.has(m.id) &&
            m.senderId !== s.me.id &&
            Date.now() - new Date(m.createdAt).getTime() < 20000,
        )
      : [];
    if (fresh.length && !document.hidden) {
      const latestByChat = new Map<string, Message>();
      fresh.forEach((m) => latestByChat.set(m.chatId, m));
      let beep = false;
      latestByChat.forEach((m, chatId) => {
        const changedChat = s.chats.find((c) => c.id === chatId);
        if (!changedChat || changedChat.muted || changedChat.kind === "saved")
          return;
        if (chatId === activeIdRef.current) return;
        beep = true;
        if (s.me.preferences.notifications !== false)
          pushInboxToast({
            chatId,
            title: changedChat.name || "Tract",
            body: preview(m, changedChat.kind === "channel").slice(0, 120),
            avatar: changedChat.avatar || undefined,
          });
      });
      if (beep && s.me.preferences.sounds) {
        haptic(70);
        playBeep();
      }
    }
    s.messages.forEach((m) => deliveredIds.current.add(m.id));
    receive(s);
    return s;
  }, [receive, pushInboxToast, playBeep]);
  useEffect(() => {
    // Chats are server-rendered, so the first frame is already usable.
    requestAnimationFrame(() => markAppReady());
  }, []);
  useEffect(() => {
    if (!ready) return;
    let alive = true;
    void publishKey(data.me.id, data.me.publicKey).then(() => localPublicKey(data.me.id)).then((key) => {
      if (!alive) return;
      // Any registered device identity may pull its own relay queue; there
      // is no longer a single "primary" device gating secret chats.
      setSecretPrimary(Boolean(key));
    }).catch(() => {});
    return () => {
      alive = false;
    };
  }, [ready, data.me.id, data.me.publicKey]);
  // Delivers a secret event to every registered device of the peer (one
  // envelope copy each) and, as sync copies, to this account's other
  // devices. Plain events (invite/delete/chat-delete) carry no text except
  // a self-addressed invite, whose text names the peer because on the
  // receiving own device the envelope's sender is the account itself.
  const deliverSecret = useCallback(
    async (args: {
      peer: Person;
      kind: "invite" | "message" | "edit" | "delete" | "chat-delete";
      chatId: string;
      messageId?: string;
      plain?: string;
    }): Promise<boolean> => {
      const me = dataRef.current.me;
      await publishKey(me.id, me.publicKey).catch(() => {});
      const myDeviceId = (await currentDeviceId(me.id)) || undefined;
      const peerDevices = secretDevicesOf(args.peer);
      if (!peerDevices.length) return false;
      const ownDevices = secretDevicesOf(me).filter(
        (d) => d.id !== myDeviceId,
      );
      const peerSends: Promise<unknown>[] = [];
      const ownSends: Promise<unknown>[] = [];
      const send = (
        bucket: Promise<unknown>[],
        toUser: string,
        toDeviceId: string,
        text: string,
        kind: string = args.kind,
        withMessageId: boolean = true,
      ) =>
        bucket.push(
          api("secret-send", {
            toUser,
            toDeviceId,
            fromDeviceId: myDeviceId,
            kind,
            chatId: args.chatId,
            ...(withMessageId && args.messageId
              ? { messageId: args.messageId }
              : {}),
            text,
          }),
        );
      if (args.kind === "message" || args.kind === "edit") {
        if (!args.plain) return false;
        if (args.kind === "message") {
          // A device registered after this chat was created never received
          // the original invite and would drop a bare message copy. Send a
          // fresh invite to every device first; devices that already know
          // the chat ignore it. Self copies name the peer in `text`.
          const inviteSends: Promise<unknown>[] = [];
          for (const d of peerDevices)
            send(inviteSends, args.peer.id, d.id, "", "invite", false);
          for (const d of ownDevices)
            send(inviteSends, me.id, d.id, args.peer.id, "invite", false);
          await Promise.allSettled(inviteSends);
        }
        for (const copy of await encryptForDevices(
          me.id,
          peerDevices,
          args.chatId,
          args.plain,
        ))
          send(peerSends, args.peer.id, copy.deviceId, copy.text);
        for (const copy of await encryptForDevices(
          me.id,
          ownDevices,
          args.chatId,
          args.plain,
        ))
          send(ownSends, me.id, copy.deviceId, copy.text);
      } else {
        for (const d of peerDevices) send(peerSends, args.peer.id, d.id, "");
        for (const d of ownDevices)
          send(
            ownSends,
            me.id,
            d.id,
            args.kind === "invite" ? args.peer.id : "",
          );
      }
      const settled = await Promise.allSettled([...peerSends, ...ownSends]);
      const peerResults = settled.slice(0, peerSends.length);
      void ownSends;
      return peerResults.some((r) => r.status === "fulfilled");
    },
    [],
  );
  const pullSecret = useCallback(async () => {
    if (!secretPrimary || !ready || passcodeLockedRef.current) return;
    try {
      const me = dataRef.current.me;
      const myDeviceId = await currentDeviceId(me.id);
      await loadSecretStore(me.id);
      const response = await api(
        "secret-fetch",
        { deviceId: myDeviceId, durable: true },
      );
      const items = ((response as { items?: SecretRelayItem[] }).items || []);
      if (!items.length) return;
      const people = new Map(
        dataRef.current.people.map((person) => [person.id, person]),
      );
      const knownIds = new Set(people.keys());
      // Sender profiles ride along because envelopes are one-shot: an
      // unknown sender can only be materialised from this response.
      for (const sender of (response as { senders?: Person[] }).senders ||
        [])
        if (!people.has(sender.id)) people.set(sender.id, sender);
      const arrivedSenders: Person[] = [];
      const autoContactIds = new Set<string>();
      const store = readSecretStore(me.id);
      const serverChatIds = new Set(
        dataRef.current.chats
          .filter((entry) => entry.kind !== "secret")
          .map((entry) => entry.id),
      );
      const ack: string[] = [];
      const freshSecret: { chatId: string; title: string; avatar?: string }[] =
        [];
      for (const item of items) {
        const person = people.get(item.from);
        // Acknowledge the batch only after the encrypted vault commits.
        if (!person) {
          ack.push(item.id);
          continue;
        }
        // A secret envelope must never land in a server chat thread: its
        // chatId is attacker-controlled and can collide with a channel id.
        if (serverChatIds.has(item.chatId)) {
          ack.push(item.id);
          continue;
        }
        // A sync copy from this account's other device names the actual
        // peer in `text` (invite); for everything else the peer is the
        // envelope's sender.
        const peerId =
          item.from === me.id ? item.text?.trim() || "" : item.from;
        const peerPerson =
          item.from === me.id ? people.get(peerId) : person;
        // Accepting a secret invite is the one path that establishes a new
        // secret contact implicitly: the inviter becomes a contact so the
        // chat's peer stays visible (name, avatar, public key). Any other
        // kind from an unknown sender is used only transiently above.
        if (
          item.from !== me.id &&
          !knownIds.has(item.from) &&
          item.kind === "invite"
        ) {
          arrivedSenders.push(person);
          autoContactIds.add(item.from);
          void api("add-contact", { userId: item.from }).catch(() => {});
        }
        const known = store.chats.find((entry) => entry.id === item.chatId);
        if (item.kind === "chat-delete") {
          if (known?.memberIds.includes(item.from)) {
            store.chats = store.chats.filter(
              (entry) => entry.id !== item.chatId,
            );
            store.messages = store.messages.filter(
              (message) => message.chatId !== item.chatId,
            );
          }
          ack.push(item.id);
          continue;
        }
        // Only the two devices of a secret chat may post into it.
        if (known && !known.memberIds.includes(item.from)) {
          ack.push(item.id);
          continue;
        }
        let chat = known;
        if (!chat) {
          if (item.kind !== "invite" || !peerPerson || !peerId) {
            ack.push(item.id);
            continue;
          }
          chat = {
            id: item.chatId,
            name: peerPerson.name,
            kind: "secret",
            avatar: peerPerson.avatar,
            description: "",
            owner: peerId,
            timerSeconds: 0,
            pinText: "",
            pinId: null,
            pinned: false,
            muted: false,
            unread: item.from === me.id ? 0 : 1,
            memberIds: [me.id, peerId],
            createdAt: item.createdAt,
            readAt: item.createdAt,
          };
          store.chats.push(chat);
          ack.push(item.id);
          continue;
        }
        if (item.kind === "invite") {
          ack.push(item.id);
          continue;
        }
        if (item.kind === "message" && item.messageId) {
          if (!store.messages.some((message) => message.id === item.messageId)) {
            const text = await decrypt(
              me.id,
              person.devices?.find((d) => d.id === item.fromDeviceId)
                ?.publicKey || person.publicKey,
              item.chatId,
              item.text,
              item.fromDeviceId || undefined,
            ).catch(() => null);
            if (text === null) {
              // The stored key cannot decrypt it, so a retry never succeeds.
              ack.push(item.id);
              continue;
            }
            store.messages.push({
              id: item.messageId,
              chatId: item.chatId,
              senderId: item.from,
              text,
              type: "text",
              media: null,
              fileName: null,
              duration: 0,
              replyTo: null,
              encrypted: false,
              edited: false,
              reactions: {},
              createdAt: item.createdAt,
              local: true,
            });
            // A sync copy of my own message from another device is not unread.
            if (item.from !== me.id) {
              chat.unread = 1;
              freshSecret.push({
                chatId: item.chatId,
                title: person.name,
                avatar: person.avatar || undefined,
              });
            }
          }
          ack.push(item.id);
        } else if (item.kind === "edit" && item.messageId) {
          const text = await decrypt(
            me.id,
            person.devices?.find((d) => d.id === item.fromDeviceId)?.publicKey ||
              person.publicKey,
            item.chatId,
            item.text,
            item.fromDeviceId || undefined,
          ).catch(() => null);
          if (text === null) {
            ack.push(item.id);
            continue;
          }
          store.messages = store.messages.map((message) =>
            message.chatId === item.chatId && message.senderId === item.from && message.id === item.messageId
              ? { ...message, text, edited: true }
              : message,
          );
          ack.push(item.id);
        } else if (item.kind === "delete" && item.messageId) {
          store.messages = store.messages.filter(
            (message) => message.chatId !== item.chatId || message.senderId !== item.from || message.id !== item.messageId,
          );
          ack.push(item.id);
        }
      }
      if (freshSecret.length && !document.hidden) {
        const seen = new Set<string>();
        let beep = false;
        for (const fresh of freshSecret) {
          if (seen.has(fresh.chatId) || fresh.chatId === activeIdRef.current)
            continue;
          seen.add(fresh.chatId);
          beep = true;
          pushInboxToast({
            chatId: fresh.chatId,
            title: fresh.title,
            body: "Новое секретное сообщение",
            avatar: fresh.avatar,
          });
        }
        if (beep && me.preferences.sounds) playBeep();
      }
      await writeSecretStore(me.id, store);
      if (ack.length) await api("secret-ack", { ids: ack, deviceId: myDeviceId, durable: true }).catch(() => {});
      setData((current) => {
        const merged = withPendingSecretChat(
          mergeSecretStore(current, me.id),
          pendingSecret.current,
        );
        if (!arrivedSenders.length) return merged;
        return {
          ...merged,
          people: [
            ...merged.people,
            ...arrivedSenders.filter(
              (s) => !merged.people.some((p) => p.id === s.id),
            ),
          ],
          contactIds: [
            ...new Set([...merged.contactIds, ...autoContactIds]),
          ],
        };
      });
    } catch {
      /* The next poll retries. */
    }
  }, [secretPrimary, ready, pushInboxToast, playBeep]);
  useEffect(() => {
    // Пока приложение заблокировано код-паролем, контент не тянется вообще:
    // ни снапшот, ни релей секретных чатов.
    if (!secretPrimary || passcodeLocked) return;
    void pullSecret();
    const timer = window.setInterval(() => {
      if (!document.hidden) void pullSecret();
    }, 5000);
    const wake = () => void pullSecret();
    window.addEventListener("online", wake);
    document.addEventListener("visibilitychange", wake);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("online", wake);
      document.removeEventListener("visibilitychange", wake);
    };
  }, [secretPrimary, pullSecret, passcodeLocked]);
  useEffect(() => {
    const offline = () => setConnected(false);
    const online = () => {
      if (!passcodeLocked) void sync().catch(() => setConnected(false));
    };
    const installation = (event: Event) => {
      event.preventDefault();
      setInstall(event as InstallPrompt);
    };
    const hotkey = (event: KeyboardEvent) => {
      if (passcodeLocked) return;
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        discardPendingSecret();
        setMobileChat(false);
        searchRef.current?.focus();
      }
      if (event.key === "Escape") {
        setMenu(false);
        setChatSearch(null);
        closePostEditor();
      }
    };
    if (!passcodeLocked) void sync().catch(() => setConnected(false));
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
  }, [sync, build, discardPendingSecret, closePostEditor, passcodeLocked]);
  useEffect(() => {
    // Заблокированное приложение не отправляет очередь и не синхронизируется,
    // пока код не введён: эффект встанет на паузу и оживёт на разблокировке.
    if (!ready || passcodeLocked) return;
    let active = true;
    const tick = async () => {
      if (!navigator.onLine || pending.current || flushing.current) return;
      try {
        const uid = dataRef.current.me.id;
        const queue = readQueue(uid);
        if (queue.length) {
          flushing.current = true;
          for (const q of queue) {
            try {
              const dest = dataRef.current.chats.find(c => c.id === q.chatId);
              if (!dest || dest.kind !== "channel") continue;
              await api("send", q);
            } catch (error) {
              const status = (error as { status?: number }).status;
              // A message the server refuses for good would otherwise block
              // every queued message behind it forever.
              // 401 keeps the message until the session is restored, and
              // timeouts/429 are retried once the server is ready again.
              const permanent =
                typeof status === "number" &&
                status >= 400 &&
                status < 500 &&
                status !== 401 &&
                status !== 408 &&
                status !== 429;
              if (!permanent) throw error;
              notify(
                "Одно из отложенных сообщений не отправлено: " +
                  (error as Error).message,
              );
            }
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
  }, [ready, sync, notify, passcodeLocked]);
  // Both panels and the tab indicator follow the swipe without React renders.
  useLayoutEffect(() => {
    const root = messengerRef.current;
    if (!root || !mobileViewport || mobileChat || overlayOpen) return;
    const panel = root.querySelector<HTMLElement>(`[data-tab-panel="${activeTab}"]`);
    if (!panel) return;
    const index = MOBILE_TABS.indexOf(activeTab);
    const indicator = root.querySelector<HTMLElement>(".tg-tab-indicator");
    return bindHorizontalSwipe(panel, {
      viewport: root,
      indicator: indicator ? { element: indicator, index } : undefined,
      canStart: () => !panel.hasAttribute("data-tab-swipe-disabled"),
      destination: (direction) => {
        const next = MOBILE_TABS[index - direction];
        if (!next) return;
        const underlay = root.querySelector<HTMLElement>(`[data-tab-panel="${next}"]`);
        if (underlay) return { underlay, commit: () => switchTab(next) };
      },
    });
  }, [activeTab, mobileViewport, mobileChat, overlayOpen, switchTab]);
  // Push updates from the server. The 3.2 s poll above stays as a fallback,
  // but normally a change on one device reaches the others immediately.
  useEffect(() => {
    if (!ready || passcodeLocked) return;
    let source: EventSource | null = null,
      reload: number | undefined;
    const connect = () => {
      source?.close();
      source = new EventSource(withBase("/api/events"));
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
    // iOS restores a frozen PWA from the back-forward cache without a
    // visibilitychange; its EventSource is dead by then.
    const restored = (e: PageTransitionEvent) => {
      if (!e.persisted) return;
      connect();
      void sync().catch(() => setConnected(false));
    };
    window.addEventListener("pageshow", restored);
    return () => {
      source?.close();
      window.clearTimeout(reload);
      document.removeEventListener("visibilitychange", wake);
      window.removeEventListener("online", wake);
      window.removeEventListener("pageshow", restored);
    };
  }, [ready, sync, passcodeLocked]);
  useEffect(() => {
    if (!ready) return;
    let active = true;
    publishKey(data.me.id, data.me.publicKey)
      .then((k) => {
        // Only fill an empty legacy slot locally; a new device must not
        // overwrite the account's primary key in local state (the server
        // keeps the first-registered key there for older clients).
        if (active)
          setData((d) =>
            d.me.publicKey
              ? d
              : { ...d, me: { ...d.me, publicKey: k } },
          );
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [data.me.id, data.me.publicKey, ready]);
  // Every device that already allowed notifications registers its own push
  // endpoint, so a message reaches all of them and not just one.
  useEffect(() => {
    if (!ready || data.me.preferences.notifications === false) return;
    void ensurePush().catch(() => {});
    // iOS can silently drop a subscription while the app sleeps and never
    // fires pushsubscriptionchange; re-check on return, at most every 10 min.
    let last = Date.now();
    const recheck = () => {
      if (document.visibilityState !== "visible") return;
      if (Date.now() - last < 10 * 60_000) return;
      last = Date.now();
      void ensurePush().catch(() => {});
    };
    document.addEventListener("visibilitychange", recheck);
    return () => document.removeEventListener("visibilitychange", recheck);
  }, [ready, data.me.preferences.notifications]);
  const chat = data.chats.find((c) => c.id === activeId);
  const activeChatId = chat?.id;
  const activeChatKind = chat?.kind;
  const unreadCount = chat?.unread || 0;
  const persons = useMemo(
    () => new Map(data.people.map((p) => [p.id, p])),
    [data.people],
  );
  const chatsById = useMemo(
    () => new Map(data.chats.map((c) => [c.id, c])),
    [data.chats],
  );
  // Inserts text into the plain-text composer at the caret (or replaces an
  // explicit range, used by @-mention completion), then restores focus and
  // caret behind the inserted text.
  const insertIntoComposer = useCallback(
    (insert: string, range?: { start: number; end: number }) => {
      const el = inputRef.current;
      const start = range?.start ?? el?.selectionStart ?? draft.length;
      const end = range?.end ?? el?.selectionEnd ?? start;
      const next = draft.slice(0, start) + insert + draft.slice(end);
      setDraft(next);
      setMention(null);
      requestAnimationFrame(() => {
        const node = inputRef.current;
        if (!node) return;
        node.focus();
        const pos = start + insert.length;
        node.setSelectionRange(pos, pos);
        resizeComposer(node);
      });
    },
    [draft],
  );
  const detectMention = useCallback((value: string, caret: number) => {
    const before = value.slice(0, caret);
    const match = before.match(/(?:^|\s)@([A-Za-z0-9_]*)$/);
    if (!match) {
      setMention(null);
      return;
    }
    const at = before.lastIndexOf("@");
    setMention({ start: at, end: caret, query: match[1] });
    setMentionIx(0);
  }, []);
  const mentionCandidates = useMemo<Person[]>(() => {
    if (!mention) return [];
    if (mentionDismissed === `${mention.start}:${mention.query}`) return [];
    const q = mention.query.toLowerCase();
    return data.people
      .filter(
        (p) =>
          p.id !== data.me.id &&
          Boolean(p.handle) &&
          p.handle!.toLowerCase().includes(q),
      )
      .slice(0, 6);
  }, [mention, mentionDismissed, data.people, data.me.id]);
  const pickMention = useCallback(
    (person: Person) => {
      if (!mention || !person.handle) return;
      insertIntoComposer("@" + person.handle + " ", {
        start: mention.start,
        end: mention.end,
      });
    },
    [insertIntoComposer, mention],
  );
  const peer = chat?.memberIds
    .map((id) => persons.get(id))
    .find((p) => p && p.id !== data.me.id);
  const allMessages = useMemo(
    () => data.messages.filter((m) => m.chatId === activeId),
    [data.messages, activeId],
  );
  const latestDate = allMessages[0]?.createdAt || new Date().toISOString();
  // Keep the whole history visible; date dividers still separate days.
  const visible = allMessages.filter(
    (m) =>
      chatSearch === null ||
      !chatSearch.trim() ||
      (!m.encrypted &&
        (m.text + " " + (m.fileName || ""))
          .toLowerCase()
          .includes(chatSearch.toLowerCase())),
  );
  // A channel view counts once, when the post itself becomes visible in
  // the thread — not merely because the channel was opened. The server
  // deduplicates by user, and the local set prevents repeat calls.
  useEffect(() => {
    if (!ready || activeChatKind !== "channel" || !activeChatId) return;
    dataRef.current.messages
      .filter((m) => m.chatId === activeChatId && m.viewed)
      .forEach((m) => viewedChannelPosts.current.add(m.id));
    const root = threadRef.current;
    const inRoot = root
      ? Array.from(
          root.querySelectorAll<HTMLElement>(
            '[data-channel-post="1"][data-message-id]',
          ),
        )
      : [];
    const nodes = inRoot.length
      ? inRoot
      : Array.from(
          document.querySelectorAll<HTMLElement>(
            '[data-channel-post="1"][data-message-id]',
          ),
        ).filter((el) => el.dataset.messageId && el.offsetParent !== null);
    if (!nodes.length) return;
    const mark = (ids: string[]) => {
      // Only real messages count: the editor's live preview renders a
      // synthetic post outside the thread and must never be tallied.
      const known = new Set(dataRef.current.messages.map((m) => m.id));
      const fresh = ids.filter(
        (id) =>
          id && known.has(id) && !viewedChannelPosts.current.has(id),
      );
      if (!fresh.length) return;
      fresh.forEach((id) => viewedChannelPosts.current.add(id));
      void api("mark-views", { ids: fresh })
        .then(() => {
          setData((d) => ({
            ...d,
            messages: d.messages.map((m) => {
              if (!fresh.includes(m.id)) return m;
              if (m.viewed || m.senderId === d.me.id) return { ...m, viewed: true };
              return {
                ...m,
                viewed: true,
                views: Math.max(1, (m.views || 1) + 1),
              };
            }),
          }));
        })
        .catch(() => {
          fresh.forEach((id) => viewedChannelPosts.current.delete(id));
        });
    };
    const observer = new IntersectionObserver(
      (entries) => {
        const ids = entries
          .filter((entry) => entry.isIntersecting)
          .map(
            (entry) =>
              (entry.target as HTMLElement).dataset.messageId || "",
          )
          .filter(Boolean);
        if (ids.length) mark(ids);
      },
      { root: inRoot.length ? root : null, threshold: [0, 0.25] },
    );
    nodes.forEach((node) => observer.observe(node));
    return () => observer.disconnect();
  }, [ready, activeChatId, activeChatKind, allMessages, chatSearch, mobileChat]);
  useEffect(() => {
    const element = threadRef.current;
    if (!element || !nearBottom.current) return;
    element.scrollTop = element.scrollHeight;
  }, [activeChatId, allMessages.length, mobileChat]);
  // Per-chat composer reset as a render-phase adjustment (React's
  // documented pattern): when the active chat changes, the draft and
  // composer state are swapped before anything commits. Doing this in a
  // deferred effect let the draft-save effect below persist the previous
  // chat's text under the new chat's key, so text typed in one chat
  // reappeared in every chat opened afterwards.
  if (ready && activeChatId && draftOwnerId !== activeChatId) {
    // One-time cleanup: the cross-chat draft leak above already wrote
    // poisoned copies under other chats' keys on installed clients.
    // Drop every saved draft once so phantom text cannot resurface;
    // drafts typed after the fix persist as usual.
    try {
      if (!localStorage.getItem("tract-draft-purged-v1")) {
        Object.keys(localStorage)
          .filter((key) => key.startsWith("tract-draft:"))
          .forEach((key) => localStorage.removeItem(key));
        localStorage.setItem("tract-draft-purged-v1", "1");
      }
    } catch {
      /* storage disabled — nothing to purge */
    }
    setDraftOwnerId(activeChatId);
    setDraft(
      activeChatKind !== "channel" || typeof window === "undefined"
        ? ""
        : localStorage.getItem("tract-draft:" + activeChatId) || "",
    );
    setAttachment(null);
    setLink(null);
    setAuthorSignatureMode("none");
    setPostEditorOpen(false);
    setMenu(false);
    setShowEarlier(false);
    setChatSearch(null);
    setShowDown(false);
    setSelecting(false);
    setSelected(new Set());
    setMention(null);
    setMentionDismissed("");
    setMentionIx(0);
  }
  useEffect(() => {
    if (!activeChatId || !ready) return;
    richSelection.current = null;
    nearBottom.current = true;
    const timer = window.setTimeout(() => {
      if (threadRef.current)
        threadRef.current.scrollTop = threadRef.current.scrollHeight;
    }, 0);
    return () => window.clearTimeout(timer);
  }, [activeChatId, activeChatKind, ready]);
  useEffect(() => {
    if (
      ready &&
      activeChatId &&
      activeChatKind === "channel" &&
      draftOwnerId === activeChatId &&
      // While editing, the composer holds the message text, not the draft:
      // persisting it would overwrite the saved draft with the edit text.
      link?.kind !== "edit"
    )
      safeStore("tract-draft:" + activeChatId, draft);
  }, [draft, activeChatId, activeChatKind, ready, draftOwnerId, link]);
  useEffect(() => {
    if (ready && connected && activeChatId && unreadCount) {
      void markPrivateRead(data.me.id, activeChatId).catch(() => {});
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
  }, [activeChatId, activeChatKind, unreadCount, ready, connected, data.me.id]);
  const unreadTotal = data.chats.reduce(
    (count, c) => count + (c.kind === "saved" ? 0 : c.unread || 0),
    0,
  );
  useEffect(() => {
    if (!ready) return;
    syncAppBadge(unreadTotal);
    // Pushes received while hidden bump the worker's estimate; returning to
    // the app must correct it even when the real total did not change.
    const onVisible = () => {
      if (document.visibilityState === "visible") syncAppBadge(unreadTotal);
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [ready, unreadTotal]);
  useEffect(() => {
    if (callTarget || !ready) return;
    const wanted = pendingCall.current;
    // A call reopened from its notification may have rung for longer than the
    // usual window, up to the server's one-minute cutoff.
    const c =
      data.calls.find((c) => {
        const age = Date.now() - new Date(c.createdAt).getTime();
        return (
          c.id === wanted &&
          c.callee === data.me.id &&
          c.status === "ringing" &&
          age < 60000 &&
          !dismissedCalls.current.has(c.id)
        );
      }) ||
      data.calls.find((c) => {
        const age = Date.now() - new Date(c.createdAt).getTime();
        return (
          c.callee === data.me.id &&
          c.status === "ringing" &&
          age < 55000 &&
          !dismissedCalls.current.has(c.id)
        );
      });
    const p = c && persons.get(c.caller);
    if (c && p) {
      dismissedCalls.current.add(c.id);
      pendingCall.current = "";
      setCallTarget({ person: p, video: c.video, incomingId: c.id });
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
    const call = params.get("call");
    if (call) {
      pendingCall.current = call;
      void sync().catch(() => {});
    }
    if (params.size) history.replaceState(null, "", location.pathname);
  }, [ready, data, sync]);
  useEffect(() => {
    if (!("serviceWorker" in navigator)) return;
    const handler = (e: MessageEvent) => {
      if (e.data?.type === "open-call" && e.data.callId) {
        pendingCall.current = e.data.callId;
        void sync().catch(() => {});
        return;
      }
      if (
        e.data?.type === "open-chat" &&
        dataRef.current.chats.some((c) => c.id === e.data.chatId)
      ) {
        if (pendingSecret.current?.chat.id !== e.data.chatId)
          discardPendingSecret();
        dismissInboxToast(e.data.chatId);
        setActiveId(e.data.chatId);
        setMobileChat(true);
        setSection("chats");
        setModal(null);
      }
    };
    navigator.serviceWorker.addEventListener("message", handler);
    return () =>
      navigator.serviceWorker.removeEventListener("message", handler);
  }, [sync, discardPendingSecret, dismissInboxToast]);
  // A suspended tab stops its poll; coming back must ring at once, not after
  // the next tick. Same for a phone that just regained a network.
  useEffect(() => {
    if (!ready) return;
    const resume = () => {
      if (document.visibilityState === "visible") void sync().catch(() => {});
    };
    document.addEventListener("visibilitychange", resume);
    window.addEventListener("online", resume);
    return () => {
      document.removeEventListener("visibilitychange", resume);
      window.removeEventListener("online", resume);
    };
  }, [ready, sync]);
  // Автоблокировка кодом, как в iOS: по бездействию и по возврату
  // из фона. Во время звонка и при свёрнутом приложении во время звонка
  // отсчёт не идёт — приложение не блокируется.
  useEffect(() => {
    if (!hasPasscode(data.me.id)) return;
    let hide = 0;
    const callActive = () => Boolean(callTarget);
    const canLock = () => hasPasscode(data.me.id) && !callActive();
    const handle = () => {
      if (document.visibilityState === "hidden") {
        hide = Date.now();
        return;
      }
      if (!hide) return;
      const elapsed = Date.now() - hide;
      hide = 0;
      if (!canLock()) return;
      const delay = getAutoLock(data.me.id);
      if (delay === -1) return;
      const threshold = delay === 0 ? 0 : delay * 60_000;
      if (elapsed >= threshold) setPasscodeLocked(true);
    };
    document.addEventListener("visibilitychange", handle);
    // Отсчёт бездействия в активном приложении.
    let lastActivity = Date.now();
    const bump = () => {
      lastActivity = Date.now();
    };
    const events = ["pointerdown", "keydown", "touchstart", "scroll", "mousemove"];
    events.forEach((e) =>
      document.addEventListener(e, bump, { passive: true }),
    );
    const timer = window.setInterval(() => {
      if (document.visibilityState !== "visible") return;
      if (!canLock()) return;
      const delay = getAutoLock(data.me.id);
      if (delay <= 0 || delay === -1) return;
      if (Date.now() - lastActivity >= delay * 60_000) {
        setPasscodeLocked(true);
        lastActivity = Date.now();
      }
    }, 10_000);
    return () => {
      document.removeEventListener("visibilitychange", handle);
      events.forEach((e) => document.removeEventListener(e, bump));
      window.clearInterval(timer);
    };
  }, [data.me.id, callTarget]);
  // Messenger-style drafts: a direct chat opened with a new person exists
  // only on this device until an explicit action materialises it on the
  // server (first message, call, pin/mute). Creating the room alone still
  // creates no contact — that happens with the first sent message.
  const materializeDraft = useCallback(async (draftId: string) => {
    const me = dataRef.current.me;
    const draft =
      dataRef.current.chats.find((c) => c.id === draftId) ||
      readSecretStore(me.id).chats.find((c) => c.id === draftId);
    if (!draft) throw new Error("Чат недоступен");
    const peerId = draft.memberIds.find((id) => id !== me.id);
    if (!peerId) throw new Error("Чат недоступен");
    const r = await api("create-chat", {
      kind: "direct",
      people: [peerId],
    });
    const realId = String(r.id);
    removeLocalChat(me.id, draftId);
    try {
      localStorage.removeItem("tract-draft:" + draftId);
    } catch {
      /* saved text cleanup is best-effort */
    }
    setData((d) => ({
      ...d,
      chats: d.chats.map((c) => (c.id === draftId ? { ...c, id: realId } : c)),
    }));
    setActiveId((id) => (id === draftId ? realId : id));
    return realId;
  }, []);
  const act = useCallback(
    async (action: string, payload: Record<string, unknown> = {}) => {
      if (!ready)
        throw new Error("Подключение к пространству ещё не завершено");
      if (await privateAction(dataRef.current, action, payload)) {
        setData(d => mergePrivate(d));
        void pumpPrivate(dataRef.current).catch(() => {});
        return { ok: true };
      }
      if (!navigator.onLine)
        throw new Error("Для этого действия нужно подключение к сети");
      let effective = payload;
      const cid =
        typeof payload.chatId === "string" ? payload.chatId : "";
      if (cid && isDraftChatId(cid)) {
        if (action === "chat-delete") {
          removeLocalChat(dataRef.current.me.id, cid);
          try {
            localStorage.removeItem("tract-draft:" + cid);
          } catch {
            /* best-effort cleanup */
          }
          setData((d) => ({
            ...d,
            chats: d.chats.filter((c) => c.id !== cid),
          }));
          setActiveId((id) =>
            id === cid
              ? dataRef.current.chats.find(
                  (c) =>
                    c.id !== cid &&
                    c.kind !== "saved" &&
                    !isDraftChatId(c.id),
                )?.id ||
                dataRef.current.chats.find(
                  (c) => c.id !== cid && c.kind !== "saved",
                )?.id ||
                ""
              : id,
          );
          return { ok: true };
        }
        if (action === "read" || action === "chat-unread")
          return { ok: true };
        if (
          ["chat-pin", "chat-mute", "chat-timer"].includes(action)
        ) {
          const realId = await materializeDraft(cid);
          effective = { ...payload, chatId: realId };
        }
      }
      // Secret chats exist only in this device's store (plus the peer's):
      // there is no server row to delete, so a server chat-delete would
      // fail with «Чат недоступен». Route list/peek/bulk deletions through
      // the same relay path as deleting from inside the conversation:
      // tell every device of the peer (and this account's other devices),
      // then drop the local copy.
      const secretTarget = cid
        ? dataRef.current.chats.find((c) => c.id === cid)
        : undefined;
      const isPendingSecret = Boolean(
        cid && pendingSecret.current?.chat.id === cid,
      );
      if (
        cid &&
        action === "chat-delete" &&
        (secretTarget?.kind === "secret" || isPendingSecret)
      ) {
        const meId = dataRef.current.me.id;
        // Local first: relay delivery is best-effort and api() has no
        // timeout, so awaiting it would leave the chat undeleted whenever a
        // secret-send hangs on a flaky mobile network. Drop the local copy
        // immediately, then fan the delete out in the background — the peer
        // picks the envelope up on their next poll anyway.
        let relayPeer: Person | undefined;
        if (isPendingSecret) {
          // Never messaged: the peer never learned about this chat, so
          // there is nobody to notify — it just stops being re-injected.
          pendingSecret.current = null;
        } else {
          const peerId = (secretTarget ?? pendingSecret.current?.chat)
            ?.memberIds.find((id) => id !== meId);
          relayPeer = peerId
            ? dataRef.current.people.find((p) => p.id === peerId)
            : undefined;
          removeLocalChat(meId, cid);
        }
        setData((current) => mergeSecret(current));
        setActiveId((id) =>
          id === cid
            ? dataRef.current.chats.find(
                (c) => c.id !== cid && c.kind !== "saved",
              )?.id || ""
            : id,
        );
        if (relayPeer)
          void deliverSecret({
            peer: relayPeer,
            kind: "chat-delete",
            chatId: cid,
          }).catch(() => false);
        return { ok: true };
      }
      pending.current++;
      let r;
      try {
        r = await api(action, effective);
      } finally {
        pending.current--;
      }
      await sync();
      return r;
    },
    [ready, sync, materializeDraft, deliverSecret, mergeSecret],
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
    // Leaving a not-yet-messaged secret chat discards the in-memory room:
    // nothing was persisted, so it simply stops being re-injected by merges.
    if (pendingSecret.current && pendingSecret.current.chat.id !== id)
      pendingSecret.current = null;
    dismissInboxToast(id);
    if (id !== activeId) previousChat.current = activeId;
    setActiveId(id);
    const target = data.chats.find((item) => item.id === id);
    if (target?.kind === "secret" && target.unread) {
      const store = readSecretStore(data.me.id);
      const local = store.chats.find((item) => item.id === id);
      if (local) {
        local.unread = 0;
        writeSecretStore(data.me.id, store);
        setData((current) => mergeSecret(current));
      }
    }
    if (isTGMobileViewport()) setMobileChat(true);
    closeSettings();
    setModal(null);
    setPerson(null);
    setMenu(false);
    setChatSearch(null);
  };
  function navigate(next: Section) {
    setSection(next);
    setSearch("");
    setModal(null);
    closeSettings();
    if (next === "saved") {
      const saved = data.chats.find((c) => c.kind === "saved");
      if (saved) selectChat(saved.id);
    } else {
      discardPendingSecret();
      setMobileChat(false);
    }
  }
  const openSettings = () => switchTab("settings");
  const openDirect = async (p: Person, secret = false) => {
    if (secret) {
      const existing = readSecretStore(data.me.id).chats.find(
        (chat) => chat.kind === "secret" && chat.memberIds.includes(p.id),
      );
      if (existing) return existing.id;
      const chatId = crypto.randomUUID(),
        createdAt = new Date().toISOString();
      // In-memory only until the first message: no store row, no contact and
      // no invite envelope yet, so backing out leaves nothing on either
      // device — exactly like established messengers, where a secret chat is established
      // only by the first sent message. Reopening the same peer within the
      // session returns to the same pending room (keeps its state).
      const pending = pendingSecret.current;
      if (pending && pending.chat.memberIds.includes(p.id)) return pending.chat.id;
      pendingSecret.current = {
        chat: {
          id: chatId,
          name: p.name,
          kind: "secret",
          avatar: p.avatar,
          description: "",
          owner: data.me.id,
          timerSeconds: 0,
          pinText: "",
          pinId: null,
          pinned: false,
          muted: false,
          unread: 0,
          memberIds: [data.me.id, p.id],
          createdAt,
          readAt: createdAt,
        },
        person: p,
      };
      setData((current) => mergeSecret(current));
      return chatId;
    }
    const existing = data.chats.find(
      (c) => c.kind === "direct" && c.memberIds.includes(p.id),
    );
    if (existing) return existing.id;
    // Messenger-style draft: opening the conversation creates nothing on the
    // server and no contact. The room materialises on the first message
    // (and the peer becomes a contact only then, server-side).
    const createdAt = new Date().toISOString();
    addLocalPerson(data.me.id, p);
    addLocalChat(data.me.id, {
      id: draftChatId(p.id),
      name: p.name,
      kind: "direct",
      avatar: p.avatar,
      description: "",
      owner: data.me.id,
      timerSeconds: 0,
      pinText: "",
      pinId: null,
      pinned: false,
      muted: false,
      unread: 0,
      memberIds: [data.me.id, p.id],
      createdAt,
      readAt: createdAt,
    });
    setData((current) => mergeSecret(current));
    return draftChatId(p.id);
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
      const opened = chat?.memberIds.includes(p.id)
        ? chat.id
        : await openDirect(p);
      // A call is an explicit action: materialise a draft room first.
      const id = isDraftChatId(opened)
        ? await materializeDraft(opened)
        : opened;
      setModal(null);
      setPerson(null);
      setCallTarget({ person: p, video, chatId: id });
    } catch (e) {
      notify((e as Error).message);
    }
  };
  const toggleContact = async (p: Person) => {
    const isContact = data.contactIds.includes(p.id);
    try {
      await api(isContact ? "remove-contact" : "add-contact", {
        userId: p.id,
      });
      const ids = new Set(
        isContact
          ? data.contactIds.filter((id) => id !== p.id)
          : [...data.contactIds, p.id],
      );
      // A removed contact that shares no chat drops out of the directory.
      const keep = isContact
        ? data.chats.some((c) => c.memberIds.includes(p.id))
        : true;
      setData((current) => ({
        ...current,
        contactIds: [...ids],
        people: keep
          ? current.people.some((x) => x.id === p.id)
            ? current.people
            : [...current.people, p]
          : current.people.filter((x) => x.id !== p.id),
      }));
      notify(isContact ? "Контакт удалён" : "Контакт добавлен");
    } catch (e) {
      notify((e as Error).message);
    }
  };
  const leaveChannel = async (chatId: string) => {
    try {
      await act("channel-leave", { chatId });
      const next =
        data.chats.find((c) => c.id !== chatId && c.kind !== "saved")?.id ||
        data.chats.find((c) => c.id !== chatId)?.id;
      if (next) selectChat(next);
      else closeConversation();
      notify("Вы покинули канал");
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
  // Channel-post formatting (Messenger-style rich text). The composer stays a
  // plain textarea; toolbar buttons wrap/unwrap the current selection (or
  // prefix the touched lines) using the safe markup dialect from
  // src/lib/rich-text.ts, then restore a useful selection.
  const richFormats = [
    ["bold", Bold, "Жирный"],
    ["italic", Italic, "Курсив"],
    ["underline", Underline, "Подчёркнутый"],
    ["strike", Strikethrough, "Зачёркнутый"],
    ["spoiler", EyeOff, "Скрытый текст"],
    ["code", Code, "Код"],
    ["codeBlock", SquareCode, "Блок кода"],
    ["link", Link, "Ссылка"],
    ["heading1", Heading1, "Крупный заголовок"],
    ["heading2", Heading2, "Заголовок"],
    ["quote", Quote, "Цитата"],
    ["bullet", List, "Маркированный список"],
    ["ordered", ListOrdered, "Нумерованный список"],
  ] as const;
  const applyRichFormat = (format: RichFormat) => {
    // WYSIWYG editors (post editor sheet and the channel composer) apply
    // formatting to the rendered DOM directly; the markup-string path below
    // remains only as a fallback for the plain textarea.
    if (
      postEditorOpen &&
      postMode === "article" &&
      articleEditorRef.current
    ) {
      articleEditorRef.current.applyFormat(format);
      return;
    }
    if (postEditorOpen && postEditorRichRef.current) {
      postEditorRichRef.current.applyFormat(format);
      return;
    }
    if (composerRichRef.current) {
      composerRichRef.current.applyFormat(format);
      return;
    }
    const ta = inputRef.current;
    if (!ta) return;
    const value = draft;
    const liveStart = ta.selectionStart ?? value.length,
      liveEnd = ta.selectionEnd ?? liveStart;
    // Mobile browsers may collapse the textarea selection when a toolbar
    // button is tapped; fall back to the last selection reported by the
    // textarea itself. A deliberate caret collapse updates that record too.
    const stored = richSelection.current;
    const useStored =
      stored !== null &&
      liveStart === liveEnd &&
      stored.end > stored.start &&
      stored.end <= value.length;
    const start = useStored ? stored.start : liveStart,
      end = useStored ? stored.end : liveEnd,
      selected = value.slice(start, end);
    let next = value,
      selStart = start,
      selEnd = end;
    const finish = () => {
      setDraft(next);
      richSelection.current = {
        start: selStart,
        end: selEnd,
      };
      requestAnimationFrame(() => {
        ta.focus();
        ta.setSelectionRange(selStart, selEnd);
      });
    };
    const wrap = (before: string, after: string, fallback: string) => {
      const inner = selected || fallback;
      if (
        selected &&
        selected.length >= before.length + after.length &&
        selected.startsWith(before) &&
        selected.endsWith(after)
      ) {
        const unwrapped = selected.slice(
          before.length,
          selected.length - after.length,
        );
        next =
          value.slice(0, start) + unwrapped + value.slice(end);
        selStart = start;
        selEnd = start + unwrapped.length;
        return;
      }
      next =
        value.slice(0, start) + before + inner + after + value.slice(end);
      selStart = start + before.length;
      selEnd = selStart + inner.length;
    };
    const applyLines = (transform: (lines: string[]) => string[]) => {
      const lineStart = value.lastIndexOf("\n", start - 1) + 1;
      let lineEnd = value.indexOf("\n", end);
      if (lineEnd < 0) lineEnd = value.length;
      const changed = transform(value.slice(lineStart, lineEnd).split("\n")).join(
        "\n",
      );
      next = value.slice(0, lineStart) + changed + value.slice(lineEnd);
      selStart = lineStart;
      selEnd = lineStart + changed.length;
    };
    switch (format) {
      case "bold":
        wrap("**", "**", "текст");
        break;
      case "italic":
        wrap("*", "*", "текст");
        break;
      case "underline":
        wrap("<u>", "</u>", "текст");
        break;
      case "strike":
        wrap("~~", "~~", "текст");
        break;
      case "spoiler":
        wrap("||", "||", "текст");
        break;
      case "code":
        if (selected.includes("\n")) {
          const inner = selected;
          next =
            value.slice(0, start) + "```\n" + inner + "\n```" + value.slice(end);
          selStart = start + 4;
          selEnd = selStart + inner.length;
        } else wrap("`", "`", "код");
        break;
      case "codeBlock": {
        const inner = selected || "код";
        const fenced = "```\n" + inner + "\n```";
        if (selected === fenced) {
          next = value.slice(0, start) + inner + value.slice(end);
          selStart = start;
          selEnd = start + inner.length;
        } else {
          const beforePad =
            start > 0 && value[start - 1] !== "\n" ? "\n" : "";
          const afterPad =
            end < value.length && value[end] !== "\n" ? "\n" : "";
          next =
            value.slice(0, start) +
            beforePad +
            fenced +
            afterPad +
            value.slice(end);
          selStart = start + beforePad.length + 4;
          selEnd = selStart + inner.length;
        }
        break;
      }
      case "link": {
        const label = selected || "текст ссылки";
        next =
          value.slice(0, start) + `[${label}](https://)` + value.slice(end);
        selStart = start + label.length + 3;
        selEnd = selStart + 8;
        break;
      }
      case "heading1":
      case "heading2": {
        const prefix = format === "heading1" ? "# " : "## ";
        applyLines((lines) => {
          const body = lines.filter((line) => line.trim());
          const all =
            body.length > 0 && body.every((line) => line.startsWith(prefix));
          return lines.map((line) =>
            !line.trim()
              ? line
              : all
                ? line.slice(prefix.length)
                : prefix + line.replace(/^\s{0,3}#{1,3}\s+/, ""),
          );
        });
        break;
      }
      case "quote":
        applyLines((lines) => {
          const body = lines.filter((line) => line.trim());
          const all =
            body.length > 0 &&
            body.every((line) => /^\s{0,3}>\s?/.test(line));
          return lines.map((line) =>
            !line.trim()
              ? line
              : all
                ? line.replace(/^\s{0,3}>\s?/, "")
                : "> " + line.replace(/^\s{0,3}>\s?/, ""),
          );
        });
        break;
      case "bullet":
        applyLines((lines) => {
          const body = lines.filter((line) => line.trim());
          const all =
            body.length > 0 &&
            body.every((line) => /^\s*(?:[-•]|\*)\s+/.test(line));
          return lines.map((line) =>
            !line.trim()
              ? line
              : all
                ? line.replace(/^\s*(?:[-•]|\*)\s+/, "")
                : "- " + line.replace(/^\s*(?:[-•]|\*)\s+/, ""),
          );
        });
        break;
      case "ordered":
        applyLines((lines) => {
          const body = lines.filter((line) => line.trim());
          const all =
            body.length > 0 &&
            body.every((line) => /^\s*\d+[.)]\s+/.test(line));
          let index = 0;
          return lines.map((line) => {
            if (!line.trim()) return line;
            if (all) return line.replace(/^\s*\d+[.)]\s+/, "");
            index++;
            return `${index}. ` + line.replace(/^\s*\d+[.)]\s+/, "");
          });
        });
        break;
    }
    finish();
  };
  async function send(voice?: Attachment): Promise<boolean> {
    if (!chat || sending || !ready) return false;
    const a = voice || attachment,
      original = draft.trim();
    // In «Статья» mode the editor document (not the synced plain draft)
    // is authoritative for the outgoing text and the richJson payload.
    const articlePayload =
      postMode === "article" && chat?.kind === "channel"
        ? sanitizeRichDoc(
            articleEditorRef.current?.getDoc() || articleDoc,
          )
        : null;
    const articleText = articlePayload ? richDocToText(articlePayload) : "";
    // An edit that replaces the attachment (or keeps the existing one) may
    // legitimately have an empty caption.
    if (
      !original &&
      !articleText &&
      !a &&
      !(link?.kind === "edit" && link.m.media)
    )
      return false;
    setSending(true);
    let id = "",
      optimistic = false,
      succeeded = false;
    const oldLink = link;
    let payload: Record<string, unknown> = {};
    try {
      const maxLength = articlePayload
        ? 32768
        : chat.kind === "channel"
          ? 10000
          : 6000;
      if ((articlePayload ? articleText : original).length > maxLength)
        throw new Error(
          `Сообщение не должно быть длиннее ${maxLength} символов`,
        );
      if (chat.kind === "secret" && a)
        throw new Error(
          "В секретном чате доступны зашифрованные текстовые сообщения",
        );
      if (!connected && a)
        throw new Error("Для отправки файла нужно подключение к сети");
      if (chat.kind === "secret") {
        if (!peer || !secretDevicesOf(peer).length)
          throw new Error(
            "Подождите, пока собеседник войдёт в Tract: нужен ключ его устройства.",
          );
        await publishKey(data.me.id, data.me.publicKey);
        const plain = voice ? "" : original;
        if (!plain) throw new Error("Введите сообщение");
        // Lazy secret invite: the peer's devices learn about the chat (and
        // both sides gain the contact) only with the first message, exactly
        // like a regular draft. Backing out earlier leaves nothing behind.
        const firstSecretMessage = !readSecretStore(data.me.id).messages.some(
          (m) => m.chatId === chat.id,
        );
        if (firstSecretMessage) {
          void api("add-contact", { userId: peer.id }).catch(() => {});
          // deliverSecret fans the invite out to every device of the peer
          // and syncs it to this account's other devices.
          const invited = await deliverSecret({
            peer,
            kind: "invite",
            chatId: chat.id,
          }).catch(() => false);
          if (!invited)
            throw new Error(
              "Не удалось отправить приглашение в секретный чат",
            );
          // The first sent message establishes the secret chat: persist it
          // (and the peer) on this device. Until now it existed only in
          // memory, so a failed invite left nothing behind.
          const pending = pendingSecret.current;
          if (pending?.chat.id === chat.id) {
            addLocalChat(data.me.id, pending.chat);
            addLocalPerson(data.me.id, pending.person);
            pendingSecret.current = null;
          }
        }
        if (oldLink?.kind === "edit") {
          updateLocalMessage(data.me.id, oldLink.m.id, {
            text: plain,
            edited: true,
          });
          setData((current) => mergeSecret(current));
          setLink(null);
          setDraft("");
          draftBeforeEditRef.current = null;
          setSending(false);
          const delivered = await deliverSecret({
            peer,
            kind: "edit",
            chatId: chat.id,
            messageId: oldLink.m.id,
            plain,
          }).catch(() => false);
          if (!delivered) notify("Изменение не доставлено");
          notify("Сообщение изменено");
          return true;
        }
        const secretId = crypto.randomUUID(),
          secretAt = new Date().toISOString();
        addLocalMessage(data.me.id, {
          id: secretId,
          chatId: chat.id,
          senderId: data.me.id,
          text: plain,
          type: "text",
          media: null,
          fileName: null,
          duration: 0,
          replyTo: oldLink?.m.id || null,
          encrypted: false,
          edited: false,
          reactions: {},
          createdAt: secretAt,
          local: true,
        });
        await flushSecrets(data.me.id);
        setData((current) => mergeSecret(current));
        setDraft("");
        setLink(null);
        setAttachment(null);
        setChatSearch(null);
        scrollDown();
        const delivered = await deliverSecret({
          peer,
          kind: "message",
          chatId: chat.id,
          messageId: secretId,
          plain,
        }).catch(() => false);
        if (!delivered)
          notify("Сообщение не доставлено — попробуйте ещё раз");
        return true;
      }
      let effectiveChatId = chat.id;
      if (isDraftChatId(chat.id)) {
        // First message materialises the room on the server (and, in the
        // same server transaction, makes the peer a contact). Offline we
        // cannot create the room yet, so keep the typed text for retry.
        if (!navigator.onLine || !connected)
          throw new Error(
            "Для отправки первого сообщения нужно подключение к сети",
          );
        effectiveChatId = await materializeDraft(chat.id);
      }
      if (chat.kind !== "channel") {
        const previous = oldLink?.kind === "edit" ? oldLink.m : null;
        if (a?.file && a.file.size > 3 * 1024 * 1024)
          throw new Error("Личное вложение пока ограничено 3 МБ");
        const media = a?.file ? await toData(a.file) : a?.media ?? previous?.media ?? null;
        const message: Message = {
          id: previous?.id ?? crypto.randomUUID(), chatId: effectiveChatId, senderId: data.me.id,
          text: voice ? "" : original, type: a?.type ?? previous?.type ?? "text",
          media, fileName: a?.fileName ?? previous?.fileName ?? null,
          duration: a?.duration ?? previous?.duration ?? 0, replyTo: previous ? previous.replyTo : oldLink?.m.id ?? null,
          encrypted: false, edited: !!previous, reactions: {}, createdAt: previous?.createdAt ?? new Date().toISOString(),
        };
        await postPrivate(data, { ...chat, id: effectiveChatId }, { op: previous ? "edit" : "send", message });
        setData(d => mergePrivate(d));
        setDraft(previous ? draftBeforeEditRef.current ?? "" : "");
        draftBeforeEditRef.current = null;
        setLink(null);
        setAttachment(null);
        setChatSearch(null);
        scrollDown();
        void pumpPrivate(dataRef.current).catch(() => notify("Сообщение в очереди на этом устройстве"));
        return true;
      }
      // The upload id doubles as the future message id: /api/media/<id>
      // then resolves to the file on disk without an extra DB column.
      const uploadTargetId =
        oldLink?.kind === "edit" ? oldLink.m.id : crypto.randomUUID();
      let uploadedMedia: string | null = null;
      let uploadedDisplay: string | null = null;
      if (a && a.file && a.type !== "voice") {
        if (!navigator.onLine || !connected)
          throw new Error("Для отправки файла нужно подключение к сети");
        setUploadProgress(0);
        const controller = new AbortController();
        uploadAbortRef.current = controller;
        try {
          const uploaded = await uploadChatFile({
            id: uploadTargetId,
            chatId: effectiveChatId,
            file: a.file,
            fileName: a.fileName || "file",
            mime: a.mime || a.file.type || "application/octet-stream",
            onProgress: (value) => setUploadProgress(value),
            signal: controller.signal,
          });
          uploadedMedia = uploaded.url;
          uploadedDisplay = withBase(uploaded.url);
        } finally {
          uploadAbortRef.current = null;
          setUploadProgress(null);
        }
      }
      const mediaForPayload = uploadedMedia || a?.media || null;
      const mediaForDisplay = uploadedDisplay || a?.media || null;
      let text = voice ? "" : articlePayload ? articleText : original;
      if (oldLink?.kind === "edit") {
        await act("edit-message", {
          id: oldLink.m.id,
          text,
          ...(articlePayload
            ? { richJson: JSON.stringify(articlePayload) }
            : oldLink.m.richJson
              ? { richJson: null }
              : {}),
          // A freshly attached file replaces the post media, exactly as
          // the editor preview showed it; without one it is kept.
          ...(a && a.type !== "voice"
            ? {
                type: a.type,
                media: mediaForPayload,
                fileName: a.fileName || null,
                duration: a.duration || 0,
              }
            : {}),
          ...(chat.kind === "channel"
            ? { authorSignatureMode }
            : {}),
        });
        id = oldLink.m.id;
        setLink(null);
        setDraft(draftBeforeEditRef.current ?? "");
        draftBeforeEditRef.current = null;
        setAttachment(null);
        resetArticleState();
        notify("Сообщение изменено");
        return true;
      }
      id = uploadTargetId;
      const createdAt = new Date().toISOString();
      const signatureLabel =
        chat.kind === "channel"
          ? authorSignatureMode === "handle"
            ? data.me.handle
              ? "@" + data.me.handle
              : data.me.name
            : authorSignatureMode === "name"
              ? data.me.name
              : null
          : null;
      payload = {
        id,
        chatId: effectiveChatId,
        text,
        type: a?.type || "text",
        media: mediaForPayload,
        fileName: a?.fileName || null,
        duration: a?.duration || 0,
        replyTo: oldLink?.m.id || null,
        ...(articlePayload
          ? { richJson: JSON.stringify(articlePayload) }
          : {}),
        ...(chat.kind === "channel" ? { authorSignatureMode } : {}),
        createdAt,
      };
      const m: Message = {
        id,
        chatId: effectiveChatId,
        senderId: data.me.id,
        text,
        type: a?.type || "text",
        media: mediaForDisplay,
        fileName: a?.fileName || null,
        duration: a?.duration || 0,
        mime: a?.mime || null,
        fileSize: a?.size || null,
        replyTo: oldLink?.m.id || null,
        encrypted: false,
        edited: false,
        views: chat.kind === "channel" ? 1 : undefined,
        viewed: chat.kind === "channel" ? true : undefined,
        authorSignature: signatureLabel,
        richJson: articlePayload ? JSON.stringify(articlePayload) : null,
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
        resetArticleState();
        return true;
      }
      await api("send", payload);
      succeeded = true;
      setData((d) => ({
        ...d,
        messages: d.messages.map((m) =>
          m.id === id ? { ...m, pending: false } : m,
        ),
      }));
      resetArticleState();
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
      setUploadProgress(null);
      setSending(false);
      if (connected && !pending.current)
        void sync().catch(() => setConnected(false));
      if (postEditorOpen) postEditorRichRef.current?.focus();
      else inputRef.current?.focus();
    }
    return succeeded;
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
        let cleaned: Blob;
        try { cleaned = await cleanMedia(blob); }
        catch { notify("Не удалось очистить аудиозапись. Сообщение не отправлено"); return; }
        await send({
          type: "voice",
          media: await toData(cleaned),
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
    if (chat?.kind === "secret") {
      notify("Вложения в секретных чатах недоступны");
      return;
    }
    try {
      // HEIC and large camera photos are re-encoded first; this also strips
      // EXIF/location and keeps a chat photo close to Telegram's ~10 MB cap.
      const photo = isImage(file)
        ? await preparePhoto(file)
        : null;
      const isPhoto =
        !!photo && /^image\/(png|jpeg|webp|gif)$/.test(photo.blob.type);
      // Paste/drop/paperclip inside a «Статья» inserts the image into the
      // document flow instead of making it the post's top-level caption.
      if (postEditorOpen && postMode === "article" && isPhoto && photo) {
        if (photo.blob.size > 4 * 1024 * 1024) {
          notify("Максимальный размер изображения для статьи — 4 МБ");
          return;
        }
        articleEditorRef.current?.insertImage(
          await toData(photo.blob),
          "Фото",
        );
        articleEditorRef.current?.focus();
        return;
      }
      const photoImage = isImage(file);
      const isVideo =
        !isPhoto &&
        !photoImage &&
        (/^video\//i.test(file.type) ||
          /\.(mp4|m4v|mov|webm|mkv|ogv|avi)$/i.test(file.name));
      const blob = isPhoto ? photo.blob :
        isVideo || file.type.startsWith("audio/") ? await cleanMedia(file) : await cleanDocument(file);
      if (blob.size > MAX_UPLOAD_BYTES) throw new Error("Слишком большой файл");
      const mime = blob.type;
      const fileName = isPhoto ? "photo." + mime.split("/")[1] :
        mime === "text/plain" ? "document." + file.name.split(".").pop()?.toLowerCase() :
        (isVideo ? "video." : "audio.") + mime.split("/")[1];
      const preview =
        isPhoto || isVideo ? URL.createObjectURL(blob) : "";
      setAttachment({
        type: isPhoto ? "photo" : isVideo ? "video" : "file",
        media: preview,
        fileName,
        file: blob,
        size: blob.size,
        mime,
      });
      if (postEditorOpen && postMode === "article")
        articleEditorRef.current?.focus();
      else if (postEditorOpen) postEditorRichRef.current?.focus();
      else inputRef.current?.focus();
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
    linkMessage: (m) => {
      const raw = m.encrypted
        ? "Секретное сообщение"
        : preview(m, chat?.kind === "channel")
            .replace(/\s+/g, " ")
            .trim()
            .slice(0, 40);
      const label = (raw || "Сообщение").replace(/[\[\]]/g, "");
      const token = `[${label}](tract:message/${m.chatId}/${m.id})`;
      if (inputRef.current) {
        insertIntoComposer(
          (draft && !/\s$/.test(draft) ? " " : "") + token + " ",
        );
      } else {
        // Rich post editor has no plain caret to insert into; hand the
        // token over via the clipboard instead of silently doing nothing.
        void navigator.clipboard?.writeText(token).catch(() => {});
        notify("Ссылка на сообщение скопирована");
      }
    },
    reply: (m, text) => {
      setLink({ kind: "reply", m, text });
      if (chat?.kind === "channel" && chat.owner === data.me.id) {
        setPostEditorOpen(true);
      } else {
        inputRef.current?.focus();
      }
    },
    edit: (m, text) => {
      richSelection.current = null;
      postRichSelection.current = null;
      // Remember the unsent draft: editing replaces the composer text, and
      // cancelling must restore the draft instead of deleting it. A file
      // attached for a *new* message is dropped here so it can never
      // silently replace the edited message's media.
      if (link?.kind !== "edit") draftBeforeEditRef.current = draft;
      setAttachment(null);
      setLink({ kind: "edit", m, text });
      // Editing an existing «Статья» reopens it as a block document;
      // the synced plain draft feeds counters and the no-article paths.
      const parsedArticle =
        chat?.kind === "channel" ? parseRichJson(m.richJson) : null;
      if (parsedArticle) {
        setArticleDoc(parsedArticle);
        setPostMode("article");
        setDraft(richDocToText(parsedArticle));
      } else {
        setArticleDoc(null);
        setPostMode("text");
        setDraft(text);
      }
      if (chat?.kind === "channel" && chat.owner === data.me.id) {
        setAuthorSignatureMode(
          !m.authorSignature
            ? "none"
            : data.me.handle && m.authorSignature === "@" + data.me.handle
              ? "handle"
              : "name",
        );
        setPostEditorOpen(true);
      } else {
        inputRef.current?.focus();
      }
    },
    remove: (m) => {
      if (m.local) {
        removeLocalMessage(data.me.id, m.id);
        setData((current) => mergeSecret(current));
        if (peer)
          void deliverSecret({
            peer,
            kind: "delete",
            chatId: m.chatId,
            messageId: m.id,
          }).catch(() => {});
        notify("Сообщение удалено");
        return;
      }
      setDeleteTarget({ ids: [m.id] });
    },
    save: (m) => {
      void (async () => {
        try {
          await act("save-message", {
            id: m.id,
            ...(await refreshedMedia(m)),
          });
          notify("Сообщение в избранном");
        } catch (e) {
          notify((e as Error).message);
        }
      })();
    },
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
      if (m.local) {
        updateLocalMessage(data.me.id, m.id, { reactions });
        setData((d) => ({
          ...d,
          messages: d.messages.map((x) =>
            x.id === m.id ? { ...x, reactions } : x,
          ),
        }));
        return;
      }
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
    // Do not keep receiving notifications on a device the user just left.
    await disablePush().catch(() => {});
    await api("logout").catch(() => {});
    // Cached media is keyed only by message id and the service worker serves
    // it before checking the session. Leaving it behind would let the next
    // account on this device read the previous account's attachments.
    await clearMediaCache();
    removePasscode(data.me.id);
    for (let index = localStorage.length - 1; index >= 0; index--) {
      const key = localStorage.key(index);
      if (
        key &&
        (key === "tract-offline" ||
          key === "tract-signed-out" ||
          key.startsWith("tract-outbox:") ||
          key.startsWith("tract-draft:") ||
          // Decrypted secret chats and pinned peer keys are device-only and
          // must not survive a logout on a shared device.
          key.startsWith("tract-secret-store:") ||
          key.startsWith("tract-trust:"))
      )
        localStorage.removeItem(key);
    }
    window.location.replace(withBase("/"));
  };
  const clearSelection = () => {
    setSelecting(false);
    setSelected(new Set());
  };
  const toggleSelected = (id: string) =>
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  const deleteMessages = async (scope: "everyone" | "me") => {
    if (!chat || !deleteTarget) return;
    await act("delete-messages", {
      chatId: chat.id,
      scope,
      ...(deleteTarget.ids ? { ids: deleteTarget.ids } : {}),
    });
    setDeleteTarget(null);
    clearSelection();
    notify(scope === "me" ? "Сообщения удалены у вас" : "Сообщения удалены");
  };
  const deleteChat = () => {
    if (!chat) return;
    if (chat.kind === "secret") {
      ask({
        title: "Удалить секретный чат?",
        description:
          "Он исчезнет на этом устройстве и у собеседника. Копий на сервере нет.",
        label: "Удалить чат",
        run: async () => {
          // Shared with list/peek/bulk deletion: act() relays chat-delete
          // to the peer's devices, drops the local copy and handles the
          // never-messaged pending room (nothing to relay there).
          const wasPending = pendingSecret.current?.chat.id === chat.id;
          await act("chat-delete", { chatId: chat.id });
          setMobileChat(false);
          notify(wasPending ? "Секретный чат закрыт" : "Секретный чат удалён");
        },
      });
      return;
    }
    // A direct chat has no second participant to stay in, so it is always
    // removed for both sides.
    const removesEveryone = chat.kind === "direct" || chat.owner === data.me.id;
    ask({
      title: removesEveryone ? "Удалить чат?" : "Покинуть чат?",
      description: removesEveryone
        ? `«${chat.name}» и вся переписка будут удалены для всех участников.`
        : `Вы покинете «${chat.name}» и больше не будете получать сообщения.`,
      label: removesEveryone ? "Удалить чат" : "Покинуть чат",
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
      : chat?.kind === "channel"
        ? subscriberLabel(chat.subscriberCount ?? chat.memberIds.length)
        : chat?.kind === "saved"
          ? "На этом устройстве"
          : chat?.kind === "secret"
            ? "Секретный чат"
            : peer?.online
              ? "в сети"
              : "был(а) недавно";
  const editorSignatureLabel =
    authorSignatureMode === "handle"
      ? data.me.handle
        ? "@" + data.me.handle
        : data.me.name
      : authorSignatureMode === "name"
        ? data.me.name
        : null;
  if (passcodeLocked) {
    // Приложение заблокировано кодом: ничего кроме экрана ввода кода не показываем.
    return (
      <PasscodeLock
        userId={data.me.id}
        onUnlock={() => setPasscodeLocked(false)}
        onForgot={() => void logoutNow()}
      />
    );
  }
  return (
    <MotionConfig reducedMotion={data.me.preferences.animations === false ? "always" : "user"}>
    <main
      ref={messengerRef}
      className={`messenger ${mobileChat ? "mobile-conversation" : ""} ${
        data.me.preferences.animations === false ? "no-motion" : ""
      }`}
    >
      {(mobileViewport ? LIST_TABS : [section]).map((tab) => {
        const inactive = mobileViewport && tab !== activeTab;
        return (
          <Sidebar
            key={mobileViewport ? tab : "desktop"}
            data={data}
            section={tab === "chats" && section === "saved" ? "saved" : tab}
            active={activeId}
            inactive={inactive}
            covered={mobileSettings || (mobileViewport && mobileChat)}
            onSelect={selectChat}
            onNew={() => {
              if (tab === "calls") {
                setChooseVideo(false);
                setModal("new-call");
              } else {
                setNewKind("direct");
                setModal("new");
              }
            }}
            onCompose={(kind) => {
              setNewKind(kind);
              setModal("new");
            }}
            onPerson={setPerson}
            onContact={direct}
            onDataChanged={() => void sync().catch(() => {})}
            onCall={callFromLog}
            onNotify={(message) => notify(message)}
            onPinChat={(chatId) => void doAct("chat-pin", { chatId })}
            onDeleteChat={(chatId) => void doAct("chat-delete", { chatId })}
            onDeleteCalls={(ids) => void doAct("call-delete", { ids })}
            onClearCalls={() => void doAct("call-delete", { all: true })}
            onMuteChat={(chatId) => void doAct("chat-mute", { chatId })}
            onMarkUnread={(chatId) => void doAct("chat-unread", { chatId })}
            onRemoveContact={(p) => void toggleContact(p)}
            onReadAll={() => {
              data.chats
                .filter((c) => c.unread > 0)
                .forEach((c) => void doAct("read", { chatId: c.id }));
            }}
            nav={
              mobileViewport
                ? undefined
                : {
                    section,
                    setSection: navigate,
                    onSettings: openSettings,
                    onAdmin: () => {
                      setAdminTab("users");
                      setModal("admin");
                    },
                    isAdmin: (data.me.role ?? "user") === "admin",
                  }
            }
            connected={connected}
            search={inactive ? "" : search}
            setSearch={setSearch}
            searchRef={inactive ? undefined : searchRef}
          />
        );
      })}
      <TGNavigationStack
        surfaceRef={conversationRef}
        open={mobileChat}
        mobile={mobileViewport}
        allowSwipe={!overlayOpen}
        onClose={closeConversation}
      >
      <section
        className="conversation"
        aria-label="Переписка"
        ref={conversationRef}
        inert={mobileSettings}
      >
        {chat ? (
          <>
            <TGHeader className="conversation-header">
              <IconButton
                icon={ArrowLeft}
                label="К списку чатов"
                className={chat.kind === "saved" ? "saved-back" : "mobile-back"}
                onClick={closeConversation}
              />
              <button
                className="chat-identity"
                onClick={() => {
                  if (peer && (chat.kind === "direct" || chat.kind === "secret"))
                    setPerson(peer);
                  else setModal("info");
                }}
              >
                <Avatar src={chat.avatar} name={chat.name} size={43} />
                <span>
                  <strong>
                    {chat.kind === "secret" && <LockKeyhole size={15} />}
                    <span className="chat-name">{chat.name}</span>
                    {chat.kind === "group" && (
                      <ChevronDown className="name-chevron" size={15} />
                    )}
                  </strong>
                  <small>
                    {chat.typingIds?.length ? (
                      <span className="typing-label">
                        {persons.get(chat.typingIds[0])?.name.split(" ")[0] ||
                          "Участник чата"}{" "}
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
                {chat.kind !== "saved" && chat.kind !== "channel" && (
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
                        {chat.kind !== "secret" && (
                          <>
                            <button
                              onClick={() =>
                                doAct("chat-pin", { chatId: chat.id })
                              }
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
                          </>
                        )}
                        {chat.kind !== "secret" && (
                          <>
                            <button
                              onClick={() => {
                                setMenu(false);
                                setSelected(new Set());
                                setSelecting(true);
                              }}
                            >
                              <CheckCheck />
                              Выбрать сообщения
                            </button>
                            <button
                              className="danger"
                              onClick={() => {
                                setMenu(false);
                                setDeleteTarget({ ids: null });
                              }}
                            >
                              <Trash2 />
                              Очистить историю
                            </button>
                          </>
                        )}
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
                        {(chat.kind === "group" || chat.kind === "channel") &&
                          chat.owner === data.me.id && (
                            <button
                              onClick={() => {
                                setMenu(false);
                                setModal("edit-chat");
                              }}
                            >
                              <Pencil />
                              {chat.kind === "channel"
                                ? "Редактировать канал"
                                : "Редактировать группу"}
                            </button>
                          )}
                        {chat.kind !== "saved" && (
                          <button className="danger" onClick={deleteChat}>
                            <Trash2 />
                            {chat.owner === data.me.id
                              ? chat.kind === "channel"
                                ? "Удалить канал"
                                : "Удалить чат"
                              : chat.kind === "channel"
                                ? "Покинуть канал"
                                : "Покинуть чат"}
                          </button>
                        )}
                      </div>
                    </>
                  )}
                </div>
              </div>
              {chat.kind !== "saved" && (
                <button
                  className="header-avatar"
                  aria-label="Профиль"
                  onPointerDown={(event) => {
                    avatarLong.current = false;
                    avatarPress.current = Date.now();
                    avatarPressTimer.current = window.setTimeout(() => {
                      if (Date.now() - avatarPress.current > 500) {
                        avatarLong.current = true;
                        setMenu(true);
                      }
                    }, 500);
                  }}
                  onPointerUp={() => {
                    if (avatarPressTimer.current) {
                      clearTimeout(avatarPressTimer.current);
                      avatarPressTimer.current = null;
                    }
                  }}
                  onPointerCancel={() => {
                    if (avatarPressTimer.current) {
                      clearTimeout(avatarPressTimer.current);
                      avatarPressTimer.current = null;
                    }
                  }}
                  onClick={() => {
                    if (avatarLong.current) {
                      avatarLong.current = false;
                      setMenu(true);
                      return;
                    }
                    if (
                      peer &&
                      (chat.kind === "direct" || chat.kind === "secret")
                    )
                      setPerson(peer);
                    else setModal("info");
                  }}
                >
                  <Avatar
                    src={peer?.avatar || chat.avatar}
                    name={chat.name}
                    size={36}
                  />
                </button>
              )}
            </TGHeader>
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
            <div className="chat-canvas">
              <TGChatRoom
                threadRef={threadRef}
                chatKey={chat.id}
                messages={allMessages}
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
                {(newMessages) => visible.length > 0 ? (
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
                          {i > 0 &&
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
                            arrive={newMessages.has(m.id) && !chatSearch}
                            showTail={
                              !visible[i + 1] ||
                              visible[i + 1].senderId !== m.senderId ||
                              new Date(visible[i + 1].createdAt).toDateString() !== new Date(m.createdAt).toDateString()
                            }
                            person={
                              persons.get(m.senderId) ??
                              // Channel posts are attributed to the channel
                              // itself when the owner is not a contact.
                              (chat.kind === "channel"
                                ? {
                                    id: m.senderId,
                                    name: chat.name,
                                    avatar: chat.avatar,
                                    bio: "",
                                    online: false,
                                    publicKey: null,
                                    role: "user",
                                  }
                                : undefined)
                            }
                            people={persons}
                            meId={data.me.id}
                            group={chat.kind === "group"}
                            channelPost={chat.kind === "channel"}
                            channelName={chat.name}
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
                              chat.kind === "channel" ||
                              !chat.readAt ||
                              new Date(m.createdAt).getTime() <=
                                new Date(chat.readAt).getTime()
                            }
                            actions={actions}
                            chatsById={chatsById}
                            onOpenPerson={setPerson}
                            onOpenChat={openChatById}
                            onOpenMessage={openMessageById}
                            highlight={highlightId?.id === m.id}
                            richText={
                              chat.kind === "channel" || chat.kind === "saved"
                            }
                            callActive={Boolean(callTarget)}
                            selecting={selecting}
                            selected={selected.has(m.id)}
                            onSelect={() => toggleSelected(m.id)}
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
                              : chat.kind === "channel"
                                ? Megaphone
                                : MessageCircle
                      }
                      title={
                        chatSearch
                          ? "Сообщения не найдены"
                          : chat.kind === "secret"
                            ? "Секретный чат"
                            : chat.kind === "saved"
                              ? "Ваше избранное"
                              : chat.kind === "channel"
                                ? "Публикации канала"
                                : "Начните разговор"
                      }
                      text={
                        chatSearch
                          ? "Попробуйте другой поисковый запрос."
                          : chat.kind === "secret"
                            ? "Только текст. История хранится на устройствах участников. Если собеседник не подключится за 5 минут, сообщение может не дойти."
                            : chat.kind === "saved"
                              ? "Избранное зашифровано на этом устройстве. При очистке данных приложения история будет потеряна."
                              : chat.kind === "channel"
                                ? "Здесь публикуются сообщения канала. Писать может только его создатель."
                                : "История хранится на устройствах участников. Откройте Tract для получения сообщений."
                      }
                    />
                  )}
              </TGChatRoom>
              {showDown && (
                <button
                  className="scroll-down"
                  onClick={scrollDown}
                  title="К последнему сообщению"
                >
                  <ArrowDown size={18} />
                </button>
              )}
              {selecting && (
                <div className="selection-bar">
                  <button
                    type="button"
                    onClick={() =>
                      setSelected(
                        new Set(
                          visible
                            .filter((m) => !m.encrypted && !m.local)
                            .map((m) => m.id),
                        ),
                      )
                    }
                  >
                    Все
                  </button>
                  <span>
                    {selected.size
                      ? `Выбрано: ${selected.size}`
                      : "Выберите сообщения"}
                  </span>
                  <button
                    type="button"
                    onClick={() => setDeleteTarget({ ids: [...selected] })}
                    disabled={!selected.size}
                  >
                    Удалить
                  </button>
                  <button type="button" onClick={clearSelection}>
                    Отмена
                  </button>
                </div>
              )}
              <div className="composer-area">
                {mentionCandidates.length > 0 && (
                  <div
                    className="mention-picker"
                    role="listbox"
                    aria-label="Упоминание пользователя"
                  >
                    {mentionCandidates.map((p, i) => {
                      const active =
                        i ===
                        Math.min(mentionIx, mentionCandidates.length - 1);
                      return (
                        <button
                          type="button"
                          key={p.id}
                          role="option"
                          aria-selected={active}
                          className={`mention-option ${active ? "active" : ""}`}
                          onMouseDown={(e) => {
                            e.preventDefault();
                            pickMention(p);
                          }}
                          onMouseEnter={() => setMentionIx(i)}
                        >
                          <Avatar src={p.avatar} name={p.name} size={34} />
                          <span>
                            <strong>{p.name}</strong>
                            <small>@{p.handle}</small>
                          </span>
                        </button>
                      );
                    })}
                  </div>
                )}
                {(link || attachment) && (
                  <div className={"composition-preview" + (uploadProgress != null ? " uploading" : "")}>
                    {attachment ? (
                      attachment.type === "photo" ? (
                        <img src={attachment.media} alt="Вложение" />
                      ) : attachment.type === "video" ? (
                        <Video size={23} />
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
                          ? uploadProgress != null
                            ? `Загрузка · ${Math.round(uploadProgress * 100)}%`
                            : "Вложение"
                          : link?.kind === "edit"
                            ? "Редактирование"
                            : "Ответ · " +
                              (persons.get(link!.m.senderId)?.name ||
                                "Пользователь")}
                      </strong>
                      <small>
                        {attachment
                          ? `${attachment.fileName || "Файл"}${
                              attachment.size
                                ? " · " + formatBytes(attachment.size)
                                : ""
                            }${
                              uploadProgress != null
                                ? " · " + Math.round(uploadProgress * 100) + "%"
                                : ""
                            }`
                          : (chat.kind === "channel" ||
                            chat.kind === "saved"
                              ? stripRichText(link?.text || "")
                              : link?.text) ||
                            "Сообщение"}
                      </small>
                    </span>
                    {attachment && uploadProgress != null && (
                      <i className="composition-progress" aria-hidden="true">
                        <b style={{ width: `${Math.round(uploadProgress * 100)}%` }} />
                      </i>
                    )}
                    <IconButton
                      icon={X}
                      label="Отменить"
                      onClick={() => {
                        if (uploadProgress != null) uploadAbortRef.current?.abort();
                        if (link?.kind === "edit") {
                          setDraft(draftBeforeEditRef.current ?? "");
                          draftBeforeEditRef.current = null;
                        }
                        setLink(null);
                        setAttachment(null);
                      }}
                      size={16}
                    />
                  </div>
                )}
                {chat.kind === "channel" && chat.owner !== data.me.id ? (
                  <div className="channel-bar">
                    <span className="channel-bar-text">
                      <Megaphone size={16} />
                      Вы подписаны на этот канал
                    </span>
                    <button
                      type="button"
                      className="channel-bar-leave"
                      onClick={() => void leaveChannel(chat.id)}
                    >
                      Покинуть канал
                    </button>
                  </div>
                ) : (
                  <>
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
                      <div
                        className={
                          "composer-field" +
                          (chat.kind === "channel" &&
                          chat.owner === data.me.id &&
                          (draft.split("\n").length >= 4 ||
                            draft.length >= 240)
                            ? " has-expand"
                            : "")
                        }
                      >
                      {chat.kind === "channel" &&
                      chat.owner === data.me.id ? (
                        <RichEditor
                          ref={composerRichRef}
                          className="composer-rich"
                          ariaLabel="Написать сообщение"
                          placeholder="Публикация в канале…"
                          maxLength={10000}
                          value={draft}
                          onChange={(markup) => {
                            setDraft(markup);
                            if (
                              ready &&
                              connected &&
                              Date.now() - typingTime.current > 2600
                            ) {
                              typingTime.current = Date.now();
                              void api("typing", { chatId: chat.id }).catch(
                                () => {},
                              );
                            }
                          }}
                          onPasteFile={(file) => void fileSelected(file)}
                          onKeyDown={(e) => {
                            if (
                              (e.metaKey || e.ctrlKey) &&
                              e.key === "Enter"
                            ) {
                              e.preventDefault();
                              void send();
                              return;
                            }
                            if (e.metaKey || e.ctrlKey) {
                              const shortcuts: Record<string, RichFormat> = {
                                b: "bold",
                                i: "italic",
                                u: "underline",
                                k: "link",
                              };
                              const format = shortcuts[e.key.toLowerCase()];
                              if (format) {
                                e.preventDefault();
                                applyRichFormat(format);
                              }
                            }
                          }}
                        />
                      ) : (
                      <textarea
                        rows={1}
                        ref={inputRef}
                        dir="auto"
                        enterKeyHint={
                          chat.kind === "channel" && chat.owner === data.me.id
                            ? "enter"
                            : "send"
                        }
                        placeholder={
                          chat.kind === "secret"
                            ? "Секретное сообщение…"
                            : chat.kind === "channel"
                              ? "Публикация в канале…"
                              : "Сообщение"
                        }
                        value={draft}
                        maxLength={chat.kind === "channel" ? 10000 : 6000}
                        aria-label="Написать сообщение"
                        onChange={(e) => {
                          setDraft(e.target.value);
                          resizeComposer(e.currentTarget);
                          detectMention(
                            e.target.value,
                            e.target.selectionStart ?? e.target.value.length,
                          );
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
                        onSelect={(e) => {
                          richSelection.current = {
                            start: e.currentTarget.selectionStart ?? 0,
                            end: e.currentTarget.selectionEnd ?? 0,
                          };
                          detectMention(
                            e.currentTarget.value,
                            e.currentTarget.selectionStart ?? 0,
                          );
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
                            mentionCandidates.length &&
                            !e.nativeEvent.isComposing
                          ) {
                            const activeIx = Math.min(
                              mentionIx,
                              mentionCandidates.length - 1,
                            );
                            if (e.key === "ArrowDown") {
                              e.preventDefault();
                              setMentionIx(
                                (activeIx + 1) % mentionCandidates.length,
                              );
                              return;
                            }
                            if (e.key === "ArrowUp") {
                              e.preventDefault();
                              setMentionIx(
                                (activeIx - 1 + mentionCandidates.length) %
                                  mentionCandidates.length,
                              );
                              return;
                            }
                            if (
                              e.key === "Tab" ||
                              (e.key === "Enter" && !e.shiftKey)
                            ) {
                              e.preventDefault();
                              pickMention(mentionCandidates[activeIx]);
                              return;
                            }
                            if (e.key === "Escape" && mention) {
                              e.preventDefault();
                              setMentionDismissed(
                                `${mention.start}:${mention.query}`,
                              );
                              return;
                            }
                          }
                          if (
                            chat.kind === "channel" &&
                            chat.owner === data.me.id &&
                            (e.metaKey || e.ctrlKey)
                          ) {
                            const shortcuts: Record<string, RichFormat> = {
                              b: "bold",
                              i: "italic",
                              u: "underline",
                              k: "link",
                            };
                            const format = shortcuts[e.key.toLowerCase()];
                            if (format) {
                              e.preventDefault();
                              applyRichFormat(format);
                              return;
                            }
                          }
                          if (
                            chat.kind === "channel" &&
                            chat.owner === data.me.id
                          ) {
                            // Posts are multi-paragraph: Enter is a newline
                            // here, Ctrl/Cmd+Enter publishes. Long posts
                            // continue in the full-screen editor.
                            if (
                              (e.metaKey || e.ctrlKey) &&
                              e.key === "Enter"
                            ) {
                              e.preventDefault();
                              void send();
                            }
                            return;
                          }
                          if (
                            e.key === "Enter" &&
                            !e.shiftKey &&
                            !e.nativeEvent.isComposing
                          ) {
                            e.preventDefault();
                            void send();
                          }
                        }}
                      />
                      )}
                      {chat.kind === "channel" && chat.owner === data.me.id && (
                          <button
                            type="button"
                            className="composer-expand"
                            aria-label="Открыть редактор публикации"
                            title="Редактор публикации"
                            onClick={() => setPostEditorOpen(true)}
                          >
                            <Expand size={16} aria-hidden="true" />
                          </button>
                        )}
                        </div>
                      {draft.trim() || attachment ? (
                        <button
                          className="send-button"
                          type="submit"
                          title={
                            chat.kind === "channel" &&
                            chat.owner === data.me.id
                              ? "Опубликовать"
                              : "Отправить сообщение"
                          }
                          aria-label={
                            chat.kind === "channel" &&
                            chat.owner === data.me.id
                              ? "Опубликовать"
                              : "Отправить сообщение"
                          }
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
                        {chat.kind === "channel"
                          ? "Канал · публикуются только ваши сообщения"
                          : chat.kind === "group"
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
                  </>
                )}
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
      </TGNavigationStack>
      {postEditorOpen &&
        chat?.kind === "channel" &&
        chat.owner === data.me.id && (
          <div
            className="post-editor"
            role="dialog"
            aria-modal="true"
            aria-label={
              postMode === "article" ? "Статья" : "Текст публикации"
            }
          >
            {postPreview && (
              <div className="channel-preview" role="dialog" aria-label="Предпросмотр поста">
                <header><button type="button" autoFocus onClick={() => setPostPreview(false)}><ChevronLeft size={18}/>К правке</button><strong>Предпросмотр</strong></header>
                <article className="rich-text">
                  <strong>{chat.name}</strong>
                  {(() => {
                    const file = attachment || (link?.kind === "edit" ? link.m : null);
                    if (!file?.media) return null;
                    if (file.type === "photo") return <img src={file.media} alt="Фото публикации" />;
                    if (file.type === "video") return <video controls playsInline src={file.media} />;
                    return <p>{file.fileName || "Вложение"}</p>;
                  })()}
                  <RichBlocks json={postMode === "article" ? JSON.stringify(articleDoc) : null} fallbackText={draft} />
                  <small>{editorSignatureLabel} {link?.kind === "edit" ? " · изменено" : ""}</small>
                </article>
              </div>
            )}
            <span className="post-editor-grabber" aria-hidden="true" />
            <header className="post-editor-head">
              <button
                type="button"
                className="post-editor-close"
                aria-label="Закрыть редактор"
                onClick={closePostEditor}
              >
                <X size={20} />
              </button>
              <div className="post-editor-title">
                <h2>{link?.kind === "edit" ? "Правка поста" : postMode === "article" ? "Статья" : "Новый пост"}</h2>
                <small>{draft.length} / {postMode === "article" ? 32768 : 10000}</small>
              </div>
              <div
                className="post-editor-history"
                role="group"
                aria-label="Инструменты публикации"
              >
                <button type="button" aria-label="Предпросмотр поста" title="Предпросмотр поста"
                  onClick={() => setPostPreview(true)}><Eye size={18} /></button>
                <button
                  type="button"
                  aria-label="Отменить"
                  title="Отменить"
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() =>
                    postMode === "article"
                      ? articleEditorRef.current?.undo()
                      : postEditorRichRef.current?.undo()
                  }
                >
                  <Undo2 size={18} />
                </button>
                <button
                  type="button"
                  aria-label="Вернуть"
                  title="Вернуть"
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() =>
                    postMode === "article"
                      ? articleEditorRef.current?.redo()
                      : postEditorRichRef.current?.redo()
                  }
                >
                  <Redo2 size={18} />
                </button>
              </div>
            </header>
            {(link || attachment) && (
              <div className="post-editor-context">
                {attachment ? (
                  <>
                    {attachment.type === "photo" ? (
                      <img src={attachment.media} alt="Вложение" />
                    ) : attachment.type === "video" ? (
                      <Video size={20} />
                    ) : (
                      <FileText size={20} />
                    )}
                    <span>
                      <strong>Вложение</strong>
                      <small>
                        {attachment.fileName || "Файл"}
                        {attachment.size
                          ? " · " + formatBytes(attachment.size)
                          : ""}
                      </small>
                    </span>
                    <button
                      type="button"
                      aria-label="Убрать вложение"
                      onClick={() => setAttachment(null)}
                    >
                      <X size={16} />
                    </button>
                  </>
                ) : (
                  <>
                    {link?.kind === "edit" ? (
                      <Pencil size={18} />
                    ) : (
                      <Reply size={18} />
                    )}
                    <span>
                      <strong>
                        {link?.kind === "edit" ? "Редактирование" : "Ответ"}
                      </strong>
                      <small>
                        {stripRichText(link?.text || "") || "Сообщение"}
                      </small>
                    </span>
                    <button
                      type="button"
                      aria-label="Отменить"
                      onClick={() => {
                        if (link?.kind === "edit") {
                          setDraft(draftBeforeEditRef.current ?? "");
                          draftBeforeEditRef.current = null;
                        }
                        setLink(null);
                      }}
                    >
                      <X size={16} />
                    </button>
                  </>
                )}
              </div>
            )}
            <div className="post-editor-body">
              {postMode === "article" ? (
                <ArticleEditor
                  ref={articleEditorRef}
                  className="rich-text post-editor-text"
                  ariaLabel="Статья"
                  placeholder="Ваш текст…"
                  initialDoc={articleDoc}
                  onChange={(doc) => {
                    setArticleDoc(doc);
                    setDraft(richDocToText(doc));
                  }}
                  onPasteFile={(file) => void fileSelected(file)}
                  onSubmitShortcut={() =>
                    void (async () => {
                      if (await send()) setPostEditorOpen(false);
                    })()
                  }
                />
              ) : (
                <RichEditor
                  ref={postEditorRichRef}
                  className="rich-text post-editor-text"
                  ariaLabel="Текст публикации"
                  placeholder="Ваш текст…"
                  maxLength={10000}
                  value={draft}
                  onChange={setDraft}
                  onPasteFile={(file) => void fileSelected(file)}
                  onKeyDown={(e) => {
                    if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
                      e.preventDefault();
                      void (async () => {
                        if (await send()) setPostEditorOpen(false);
                      })();
                      return;
                    }
                    if (e.metaKey || e.ctrlKey) {
                      const shortcuts: Record<string, RichFormat> = {
                        b: "bold",
                        i: "italic",
                        u: "underline",
                        k: "link",
                      };
                      const format = shortcuts[e.key.toLowerCase()];
                      if (format) {
                        e.preventDefault();
                        applyRichFormat(format);
                      }
                    }
                  }}
                />
              )}
            </div>
            {postSignatureOpen && (
              <div className="post-editor-signature">
                <div className="post-editor-signature-copy">
                  <span>Подпись автора</span>
                  <small>
                    {editorSignatureLabel ||
                      "Сверху всегда название канала"}
                  </small>
                </div>
                <div
                  className="segmented-tabs wrap"
                  role="group"
                  aria-label="Подпись автора"
                >
                  {(
                    [
                      ["none", "Нет"],
                      ["name", "Имя"],
                      ["handle", "@ID"],
                    ] as const
                  ).map(([mode, label]) => (
                    <button
                      type="button"
                      key={mode}
                      className={authorSignatureMode === mode ? "selected" : ""}
                      aria-pressed={authorSignatureMode === mode}
                      onClick={() => setAuthorSignatureMode(mode)}
                    >
                      {label}
                    </button>
                  ))}
                </div>
                <small className="post-editor-count">
                  {draft.length}/{postMode === "article" ? 32768 : 10000}
                </small>
              </div>
            )}
            {postFormatOpen && (
              <div
                className="post-editor-panel"
                role="toolbar"
                aria-label="Форматирование публикации"
              >
                {richFormats.map(([format, Icon, label]) => (
                  <button
                    type="button"
                    key={format}
                    title={label}
                    aria-label={label}
                    onMouseDown={(event) => event.preventDefault()}
                    onClick={() => applyRichFormat(format)}
                  >
                    <Icon size={18} />
                    <span>{label}</span>
                  </button>
                ))}
                {postMode === "article" && (
                  <>
                    <button
                      type="button"
                      title="Таблица"
                      aria-label="Таблица"
                      onMouseDown={(event) => event.preventDefault()}
                      onClick={() =>
                        articleEditorRef.current?.applyFormat("table")
                      }
                    >
                      <Table2 size={18} />
                      <span>Таблица</span>
                    </button>
                    <button
                      type="button"
                      title="Чеклист"
                      aria-label="Чеклист"
                      onMouseDown={(event) => event.preventDefault()}
                      onClick={() =>
                        articleEditorRef.current?.applyFormat("taskList")
                      }
                    >
                      <ListChecks size={18} />
                      <span>Чеклист</span>
                    </button>
                    <button
                      type="button"
                      title="Разделитель"
                      aria-label="Разделитель"
                      onMouseDown={(event) => event.preventDefault()}
                      onClick={() =>
                        articleEditorRef.current?.applyFormat(
                          "horizontalRule",
                        )
                      }
                    >
                      <Minus size={18} />
                      <span>Разделитель</span>
                    </button>
                    <button
                      type="button"
                      title="Изображение в статью"
                      aria-label="Изображение в статью"
                      onMouseDown={(event) => event.preventDefault()}
                      onClick={() => uploadRef.current?.click()}
                    >
                      <ImageIcon size={18} />
                      <span>Изображение</span>
                    </button>
                  </>
                )}
              </div>
            )}
            {postEmojiOpen && (
              <div
                className="post-editor-panel post-editor-emoji-panel"
                aria-label="Эмодзи"
              >
                {[
                  "😊", "❤️", "👍", "😍", "🎉", "🔥", "🙌", "🚀",
                  "✨", "💯", "👌", "🤍", "😂", "🤔", "🥳", "🫶",
                  "🏔️", "🌿", "📸", "☕", "🎒", "🌄", "💙", "👋",
                ].map((e) => (
                  <button
                    type="button"
                    key={e}
                    aria-label={`Эмодзи ${e}`}
                    onMouseDown={(event) => event.preventDefault()}
                    onClick={() =>
                      postMode === "article"
                        ? articleEditorRef.current?.insertText(e)
                        : postEditorRichRef.current?.insertText(e)
                    }
                  >
                    {e}
                  </button>
                ))}
              </div>
            )}
            <footer className="post-editor-tools">
              <div className="post-editor-bar">
                <button
                  type="button"
                  aria-label="Инструменты публикации"
                  aria-expanded={
                    postTrayOpen &&
                    !postFormatOpen &&
                    !postEmojiOpen &&
                    !postSignatureOpen
                  }
                  title="Инструменты публикации"
                  onClick={() => {
                    // The auxiliary panels (format / emoji / signature)
                    // and the tray share one slot under the editor: only
                    // one row beyond the tools bar is ever visible.
                    if (
                      postFormatOpen ||
                      postEmojiOpen ||
                      postSignatureOpen
                    ) {
                      setPostFormatOpen(false);
                      setPostEmojiOpen(false);
                      setPostSignatureOpen(false);
                      setPostTrayOpen(true);
                    } else {
                      setPostTrayOpen((v) => !v);
                    }
                  }}
                >
                  <Plus size={22} />
                </button>
                <button
                  type="button"
                  aria-label="Форматирование"
                  aria-pressed={postFormatOpen}
                  title="Форматирование"
                  onClick={() => {
                    setPostFormatOpen((v) => !v);
                    setPostEmojiOpen(false);
                    setPostSignatureOpen(false);
                  }}
                >
                  <Sparkles size={20} />
                </button>
                <button
                  type="button"
                  aria-label="Прикрепить файл"
                  title="Прикрепить файл"
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => uploadRef.current?.click()}
                >
                  <Paperclip size={20} />
                </button>
                <button
                  type="button"
                  aria-label="Эмодзи"
                  aria-pressed={postEmojiOpen}
                  title="Эмодзи"
                  onClick={() => {
                    setPostEmojiOpen((v) => !v);
                    setPostFormatOpen(false);
                    setPostSignatureOpen(false);
                  }}
                >
                  <Smile size={21} />
                </button>
              </div>
              <button
                type="button"
                className="post-editor-send"
                aria-label={link?.kind === "edit" ? "Сохранить изменения" : "Опубликовать"}
                title={link?.kind === "edit" ? "Сохранить · Ctrl+Enter" : "Опубликовать · Ctrl+Enter"}
                disabled={(!draft.trim() && !attachment) || sending || !ready}
                onClick={() =>
                  void (async () => {
                    if (await send()) setPostEditorOpen(false);
                  })()
                }
              >
                {sending ? (
                  <LoaderCircle size={19} className="spin" />
                ) : (
                  link?.kind === "edit" ? <Check size={20} /> : <Send size={19} />
                )}
              </button>
            </footer>
            {postTrayOpen &&
              !postFormatOpen &&
              !postEmojiOpen &&
              !postSignatureOpen && (
              <div
                className="post-editor-tray"
                role="toolbar"
                aria-label="Инструменты статьи"
              >
                <button
                  type="button"
                  className={postMode === "article" ? "active" : ""}
                  aria-current={postMode === "article" ? "true" : undefined}
                  onClick={enterArticleMode}
                >
                  <span className="post-editor-tray-icon">
                    <Newspaper size={21} />
                  </span>
                  Статья
                </button>
                {postMode === "article" && (
                  <button
                    type="button"
                    aria-label="Обычный текст"
                    title="Обычный текст"
                    onClick={exitArticleMode}
                  >
                    <span className="post-editor-tray-icon">
                      <AlignLeft size={21} />
                    </span>
                    Текст
                  </button>
                )}
                <button
                  type="button"
                  aria-label="Прикрепить файл"
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => uploadRef.current?.click()}
                >
                  <span className="post-editor-tray-icon">
                    <Paperclip size={21} />
                  </span>
                  Файл
                </button>
                <button
                  type="button"
                  aria-pressed={postSignatureOpen}
                  aria-label="Подпись автора"
                  onClick={() => {
                    setPostSignatureOpen((v) => !v);
                    setPostFormatOpen(false);
                    setPostEmojiOpen(false);
                  }}
                >
                  <span className="post-editor-tray-icon">
                    <PenLine size={21} />
                  </span>
                  Подпись
                </button>
              </div>
            )}
          </div>
        )}
      {modal === "new" || (modal === "edit-chat" && chat) ? (
        <ChatForm
          data={data}
          edit={modal === "edit-chat" ? chat : undefined}
          initialKind={modal === "edit-chat" ? undefined : newKind}
          onSecretPick={
            modal === "edit-chat"
              ? undefined
              : (person) => {
                  setModal(null);
                  direct(person, true);
                }
          }
          onClose={() => setModal(null)}
          action={act}
          onDone={(id) => {
            setData((current) => mergeSecret(current));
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
          onLeaveChannel={() => {
            setModal(null);
            void leaveChannel(chat.id);
          }}
        />
      )}
      {modal === "admin" &&
        (data.me.role === "admin" || data.me.role === "moderator") && (
          <Admin
            data={data}
            action={act}
            onClose={() => setModal(null)}
            notify={notify}
            initialTab={data.me.role === "moderator" ? "security" : adminTab}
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
                  // A from-scratch call picker is directory surface:
                  // contacts only (admins keep the whole workspace).
                  // Picking a member inside an existing chat may use that
                  // chat's participants, including group co-members.
                  (modal === "new-call"
                    ? data.me.role === "admin" ||
                      data.contactIds.includes(p.id)
                    : chat?.memberIds.includes(p.id)),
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
              {chat.kind === "channel" || chat.kind === "saved" ? (
                <div className="pinned-rich">
                  <RichText
                    text={
                      data.messages.find((m) => m.id === chat.pinId)?.text ||
                      chat.pinText
                    }
                  />
                </div>
              ) : (
                <p>
                  {data.messages.find((m) => m.id === chat.pinId)?.encrypted
                    ? "Секретное сообщение. Откройте его в переписке."
                    : data.messages.find((m) => m.id === chat.pinId)?.text ||
                      chat.pinText}
                </p>
              )}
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
      {person && mobileViewport && (
        <PersonProfile
          person={person}
          data={data}
          onClose={() => setPerson(null)}
          onWrite={() => direct(person)}
          onSecret={() => direct(person, true)}
          onCall={(video) => void callPerson(person, video)}
          onOpenChat={(id) => selectChat(id)}
          isContact={data.contactIds.includes(person.id)}
          onToggleContact={() => void toggleContact(person)}
        />
      )}
      {person && !mobileViewport && (
        <Dialog
          title="Профиль контакта"
          kicker="КОНТАКТЫ"
          onClose={() => setPerson(null)}
        >
          <div className="dialog-body tg-profile">
            <div className="tg-profile-head">
              <Avatar
                name={person.name}
                src={person.avatar}
                size={112}
                online={person.online}
              />
              <h2>{person.name}</h2>
              <p>{person.online ? "в сети" : "был(а) недавно"}</p>
            </div>
            <div className="tg-profile-actions">
              <button
                onClick={() => {
                  setPerson(null);
                  void callPerson(person, false);
                }}
              >
                <span>
                  <Phone size={19} />
                </span>
                Звонок
              </button>
              <button
                onClick={() => {
                  setPerson(null);
                  void callPerson(person, true);
                }}
              >
                <span>
                  <Video size={19} />
                </span>
                Видео
              </button>
              <button onClick={() => direct(person)}>
                <span>
                  <MessageCircle size={19} />
                </span>
                Написать
              </button>
              <button onClick={() => direct(person, true)}>
                <span>
                  <LockKeyhole size={19} />
                </span>
                Секретно
              </button>
              <button
                className="tg-profile-danger"
                onClick={() => {
                  setPerson(null);
                  void toggleContact(person);
                }}
              >
                <span>
                  {data.contactIds.includes(person.id) ? (
                    <UserX size={19} />
                  ) : (
                    <UserPlus size={19} />
                  )}
                </span>
                {data.contactIds.includes(person.id)
                  ? "Удалить из контактов"
                  : "Добавить в контакты"}
              </button>
            </div>
            <div className="tg-profile-card">
              {person.handle && (
                <div className="tg-profile-row">
                  <small>имя пользователя</small>
                  <strong>@{person.handle}</strong>
                </div>
              )}
              <div className="tg-profile-row">
                <small>о себе</small>
                <p>{person.bio || "Пользователь Tract"}</p>
              </div>
            </div>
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
                        ...(await refreshedMedia(forward)),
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
                          ? "На этом устройстве"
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
        <TGPhotoViewer
          open
          src={photo.media || undefined}
          name={photo.fileName || (photo.type === "video" ? "Видео" : "Фотография")}
          title={persons.get(photo.senderId)?.name || (photo.type === "video" ? "Видео" : "Фото")}
          subtitle={time(photo.createdAt)}
          video={photo.type === "video"}
          actions={
            <a
              className="tg-photo-download"
              href={photo.media || "#"}
              download={photo.fileName || (photo.type === "video" ? "video.mp4" : "photo.jpg")}
            >
              <Download size={18} />
              Скачать
            </a>
          }
          onClose={() => setPhoto(null)}
        />
      )}
      {deleteTarget && (
        <Dialog
          title={deleteTarget.ids ? "Удалить сообщения" : "Очистить историю"}
          kicker="УДАЛЕНИЕ"
          onClose={() => setDeleteTarget(null)}
        >
          <div className="dialog-body">
            <p className="confirm-description">
              {deleteTarget.ids
                ? `Выбрано сообщений: ${deleteTarget.ids.length}. Удалить их у всех участников или только у себя?`
                : "Вся переписка в этом чате будет удалена. Удалить её у всех участников или только у себя?"}
            </p>
            <div className="dialog-actions">
              <button
                className="secondary-btn"
                onClick={() => setDeleteTarget(null)}
              >
                Отмена
              </button>
              <button
                className="secondary-btn"
                onClick={() => {
                  tapHaptic();
                  void deleteMessages("me").catch((e) =>
                    notify((e as Error).message),
                  );
                }}
              >
                Только у меня
              </button>
              <button
                className="danger-btn"
                onClick={() => {
                  tapHaptic();
                  void deleteMessages("everyone").catch((e) =>
                    notify((e as Error).message),
                  );
                }}
              >
                Удалить у всех
              </button>
            </div>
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
                  tapHaptic();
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
      {(mobileViewport || mobileSettings) && (
        <MobileSettings
          key={settings.session}
          data={data}
          action={act}
          active={mobileSettings}
          mobile={mobileViewport}
          gestures={mobileViewport && !overlayOpen}
          onClose={closeSettings}
          onAdmin={(tab) => {
            setAdminTab(tab ?? "users");
            setModal("admin");
          }}
          notify={notify}
          install={install}
          build={build}
          version={version}
          onLogout={() => void logoutNow()}
        />
      )}
      {!mobileChat && (
        <MobileTabs
          active={activeTab}
          unread={unreadTotal}
          onSelect={switchTab}
        />
      )}
      {inboxToasts.length > 0 && (
        <div className="inbox-toasts" aria-live="polite">
          {inboxToasts.map((t) => (
            <div
              key={t.key}
              className="inbox-toast"
              onClick={() => openChatById(t.chatId)}
            >
              <Avatar src={t.avatar || ""} name={t.title} size={40} />
              <span className="inbox-toast-text">
                <strong>{t.title}</strong>
                <small>{t.body}</small>
              </span>
              <button
                type="button"
                aria-label="Скрыть уведомление"
                onClick={(e) => {
                  e.stopPropagation();
                  dismissInboxToast(t.chatId);
                }}
              >
                <X size={14} />
              </button>
            </div>
          ))}
        </div>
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
    </MotionConfig>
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
