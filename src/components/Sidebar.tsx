"use client";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type WheelEvent,
} from "react";
import {
  MessagesSquare,
  Phone,
  UsersRound,
  UserMinus,
  Bookmark,
  Settings2,
  Settings,
  ShieldCheck,
  SquarePen,
  Search,
  Pin,
  ChevronDown,
  ChevronRight,
  SlidersHorizontal,
  LockKeyhole,
  Mic,
  BellOff,
  Bell,
  Mail,
  Radio,
  Video,
  ArrowDownLeft,
  ArrowUpRight,
  UserRoundPlus,
  Plus,
  Check,
  Menu,
  Megaphone,
  X,
  MessageCircle,
  WifiOff,
  Signal,
  Trash2,
  CheckCheck,
} from "lucide-react";
import {
  Avatar,
  Brand,
  IconButton,
  SearchBox,
  Empty,
  formatDuration,
} from "./ui";
import type { Snapshot, Chat, Person, Call, Story } from "@/lib/types";
import { withBase } from "@/lib/base";
import { isDraftChatId } from "@/lib/secret-store";
import { stripRichText } from "@/lib/rich-text";
import { api, preview, subscriberLabel, time } from "@/lib/types";
import { animate, type Timeline } from "framer-motion";
import {
  TGHeader,
  TG_SPRING,
  TGPillTabs,
  TGSwipeableRow,
  useTGMobileViewport,
} from "./tg-ios-kit";
import { tapHaptic } from "@/lib/haptics";
import { StoryCamera } from "./StoryCamera";
export type Section = "chats" | "calls" | "contacts" | "saved";
export function Rail({
  section,
  setSection,
  me,
  onSettings,
  onAdmin,
}: {
  section: Section;
  setSection: (s: Section) => void;
  me: Person;
  onSettings: () => void;
  onAdmin: () => void;
}) {
  return (
    <nav className="rail" aria-label="Основная навигация">
      <button
        className="brand-link"
        title="Tract — сообщения"
        onClick={() => setSection("chats")}
      >
        <Brand />
        <span>Tract</span>
      </button>
      <div className="rail-divider" />
      <div className="rail-links">
        {(
          [
            ["chats", "Чаты", MessageCircle],
            ["calls", "Звонки", Phone],
            ["contacts", "Контакты", UsersRound],
            ["saved", "Избранное", Bookmark],
          ] as const
        ).map(([v, l, Icon]) => (
          <button
            className={"rail-link " + (section === v ? "active" : "")}
            key={v}
            onClick={() => setSection(v)}
            title={l}
            aria-current={section === v ? "page" : undefined}
          >
            <Icon size={21} strokeWidth={1.75} />
            <span>{l}</span>
            {section === v && <i className="active-rail-line" aria-hidden="true" />}
          </button>
        ))}
      </div>
      <div className="rail-bottom">
        {(me.role ?? "user") === "admin" && (
          <IconButton
            icon={ShieldCheck}
            label="Управление пространством"
            onClick={onAdmin}
            size={20}
          />
        )}
        <IconButton
          icon={Settings}
          label="Настройки"
          onClick={onSettings}
          size={21}
        />
        <div className="rail-divider" />
        <button
          className="profile-button"
          onClick={onSettings}
          title="Мой профиль"
        >
          <Avatar src={me.avatar} name={me.name} size={37} online />
        </button>
      </div>
    </nav>
  );
}
function storyTimeAgo(iso: string) {
  const mins = Math.max(
    0,
    Math.floor((Date.now() - new Date(iso).getTime()) / 60000),
  );
  if (mins < 1) return "только что";
  if (mins < 60) return `${mins} мин назад`;
  return `${Math.floor(mins / 60)} ч назад`;
}
// Telegram story parameters: publication terms of 6/12/24 hours (24 by
// default), a photo segment shows for about 5 seconds, captions are capped
// at 200 characters, and video segments run up to 60 seconds. Text stories
// get reading time scaled by length.
function storyDurationMs(story: Story) {
  if (story.kind === "photo") return 5000;
  if (story.kind === "video")
    return Math.min(60000, Math.max(1000, (story.duration || 15) * 1000));
  return Math.min(15000, Math.max(5000, 5000 + story.text.length * 25));
}
type RemoteChannel = {
  id: string;
  name: string;
  avatar: string;
  description: string;
  memberCount: number;
  joined: boolean;
};
export function Sidebar({
  data,
  section,
  active,
  onSelect,
  onNew,
  onCompose,
  onPerson,
  onContact,
  onDataChanged,
  onCall,
  onNotify,
  onPinChat,
  onDeleteChat,
  onDeleteCalls,
  onClearCalls,
  onMuteChat,
  onMarkUnread,
  onReadAll,
  onRemoveContact,
  connected,
  search,
  setSearch,
  searchRef,
  inactive,
  covered,
  nav,
}: {
  data: Snapshot;
  nav?: {
    section: Section;
    setSection: (s: Section) => void;
    onSettings: () => void;
    onAdmin: () => void;
    isAdmin: boolean;
  };
  section: Section;
  active: string;
  onSelect: (id: string) => void;
  onNew: () => void;
  onCompose?: (kind: "direct" | "group" | "secret" | "channel") => void;
  onPerson: (p: Person) => void;
  onContact: (p: Person) => void;
  onDataChanged?: () => void;
  onCall: (c: Call) => void;
  onNotify?: (message: string) => void;
  onPinChat: (id: string) => void;
  onDeleteChat: (id: string) => void;
  onDeleteCalls?: (ids: string[]) => void;
  onClearCalls?: () => void;
  onMuteChat: (id: string) => void;
  onMarkUnread: (id: string) => void;
  onReadAll: () => void;
  onRemoveContact?: (p: Person) => void;
  connected: boolean;
  search: string;
  setSearch: (s: string) => void;
  searchRef?: React.RefObject<HTMLInputElement | null>;
  inactive: boolean;
  covered: boolean;
}) {
  const [filter, setFilter] = useState("all"),
    [more, setMore] = useState(false),
    [pinnedOpen, setPinnedOpen] = useState(true),
    [editing, setEditing] = useState(false),
    [confirmDelete, setConfirmDelete] = useState<{
      kind: "chat" | "call" | "call-clear";
      title: string;
      text: string;
      ids: string[];
    } | null>(null),
    [selected, setSelected] = useState<Set<string>>(new Set()),
    [peek, setPeek] = useState<Chat | null>(null),
    [callFilter, setCallFilter] = useState<"all" | "missed">("all"),
    [navMenu, setNavMenu] = useState(false),
    [composeOpen, setComposeOpen] = useState(false),
    [composeSearch, setComposeSearch] = useState(""),
    [revealed, setRevealed] = useState<string | null>(null),
    [storyComposer, setStoryComposer] = useState(false),
    [storyViewerUser, setStoryViewerUser] = useState<string | null>(null),
    [storyIndex, setStoryIndex] = useState(0),
    [storiesOpen, setStoriesOpen] = useState(false);
  const mobile = useTGMobileViewport(),
    composeListRef = useRef<HTMLDivElement | null>(null);
  const closeCompose = () => {
    setComposeOpen(false);
    setComposeSearch("");
  };
  const pickCompose = (kind: "direct" | "group" | "secret" | "channel") => {
    closeCompose();
    if (onCompose) onCompose(kind);
    else onNew();
  };
  // The compose screen is a full-screen iOS-style modal: hide the floating
  // tab bar beneath it and let Escape dismiss it, like a native sheet.
  useEffect(() => {
    const root = document.documentElement;
    if (composeOpen && mobile) root.dataset.tgCompose = "1";
    else delete root.dataset.tgCompose;
    if (!composeOpen || !mobile) {
      return () => {
        delete root.dataset.tgCompose;
      };
    }
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") closeCompose();
    };
    window.addEventListener("keydown", onKey);
    return () => {
      delete root.dataset.tgCompose;
      window.removeEventListener("keydown", onKey);
    };
  }, [composeOpen, mobile]);
  const composeContacts = useMemo(() => {
    const q = composeSearch.trim().toLowerCase().replace(/^@/, "");
    return data.people
      .filter(
        (p) =>
          p.id !== data.me.id &&
          (data.me.role === "admin" || data.contactIds.includes(p.id)),
      )
      .filter(
        (p) =>
          !q ||
          p.name.toLowerCase().includes(q) ||
          (p.handle || "").toLowerCase().includes(q),
      )
      .sort((a, b) => a.name.localeCompare(b.name, "ru"));
  }, [data.people, data.me.id, data.me.role, data.contactIds, composeSearch]);
  const composeGroups = useMemo(() => {
    const groups: [string, Person[]][] = [];
    for (const p of composeContacts) {
      const first = (p.name.trim()[0] || "#").toUpperCase();
      const key = /[\p{L}0-9]/u.test(first) && first !== "Ё" ? first : first === "Ё" ? "Е" : "#";
      const last = groups[groups.length - 1];
      if (last && last[0] === key) last[1].push(p);
      else groups.push([key, [p]]);
    }
    return groups;
  }, [composeContacts]);
  const scrollToLetter = (letter: string) => {
    composeListRef.current
      ?.querySelector(`[data-letter="${CSS.escape(letter)}"]`)
      ?.scrollIntoView({ block: "start" });
  };
  const pressTimer = useRef<number | null>(null);
  const clearPress = () => {
    if (pressTimer.current !== null) {
      window.clearTimeout(pressTimer.current);
      pressTimer.current = null;
    }
  };
  const startPress = (c: Chat) => {
    clearPress();
    pressTimer.current = window.setTimeout(() => {
      pressTimer.current = null;
      tapHaptic();
      setPeek(c);
    }, 450);
  };
  const toggleSelected = (id: string) =>
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  const mode = section === "saved" ? "chats" : section;
  // Selection belongs to one panel: switching tabs starts clean, so a
  // bulk delete can never mix chats with calls. Render-phase adjustment
  // (React's recommended pattern) instead of an effect.
  const [prevMode, setPrevMode] = useState(mode);
  if (mode !== prevMode) {
    setPrevMode(mode);
    setEditing(false);
    setSelected(new Set());
  }
  const last = useMemo(() => {
    const map = new Map<string, Snapshot["messages"][0]>();
    if (mode === "chats") {
      for (const m of data.messages) map.set(m.chatId, m);
    }
    return map;
  }, [data.messages, mode]);
  const persons = useMemo(
    () => new Map(data.people.map((p) => [p.id, p])),
    [data.people],
  );
  // Stories grouped by author (oldest first for viewing); the header tray
  // shows the three authors whose latest story is newest.
  const storiesByUser = useMemo(() => {
    const map = new Map<string, Story[]>();
    for (const story of data.stories ?? []) {
      const list = map.get(story.userId);
      if (list) list.push(story);
      else map.set(story.userId, [story]);
    }
    for (const list of map.values())
      list.sort(
        (a, b) =>
          new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime(),
      );
    return map;
  }, [data.stories]);
  const storyAuthors = useMemo(
    () =>
      [...storiesByUser.entries()]
        .filter(([userId]) => userId !== data.me.id)
        .sort(
          (a, b) =>
            new Date(b[1].at(-1)!.createdAt).getTime() -
            new Date(a[1].at(-1)!.createdAt).getTime(),
        ),
    [storiesByUser, data.me.id],
  );
  const myStories = storiesByUser.get(data.me.id) ?? [];
  // Telegram paints the author's latest story as the circle itself; video
  // stories use the poster frame the backend extracts while encoding.
  const storyThumb = (story: Story | undefined) => {
    if (!story) return null;
    if (story.kind === "photo") return withBase(`/api/story/${story.id}`);
    if (story.kind === "video" && story.hasPoster)
      return withBase(`/api/story/${story.id}?poster=1`);
    return null;
  };
  // `people` excludes me, so my own stories resolve through `me` instead.
  const storyAuthor = (userId: string) =>
    userId === data.me.id ? data.me : persons.get(userId);
  const viewerStories = storyViewerUser
    ? (storiesByUser.get(storyViewerUser) ?? [])
    : [];
  const safeStoryIndex = Math.min(
    storyIndex,
    Math.max(0, viewerStories.length - 1),
  );
  const currentStory = viewerStories[safeStoryIndex];
  const openStory = (userId: string) => {
    setStoryViewerUser(userId);
    setStoryIndex(0);
  };
  const stepStory = (dir: 1 | -1) => {
    const next = safeStoryIndex + dir;
    if (next < 0) return;
    if (next >= viewerStories.length) {
      setStoryViewerUser(null);
      return;
    }
    setStoryIndex(next);
  };
  // Auto-advance through an author's stories, then close.
  useEffect(() => {
    if (!currentStory || currentStory.kind === "video") return;
    const timer = window.setTimeout(
      () => stepStory(1),
      storyDurationMs(currentStory),
    );
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentStory?.id, safeStoryIndex, viewerStories.length]);
  const deleteCurrentStory = async () => {
    if (!currentStory) return;
    try {
      await api("story-delete", { id: currentStory.id });
      onDataChanged?.();
      onNotify?.("Сторис удалена");
    } catch (e) {
      onNotify?.((e as Error).message);
    }
  };
  const q = search.toLowerCase().trim();
  // Live discovery on nearly every keystroke: people matched by handle or
  // name and channels matched by name are fetched from the server (briefly
  // debounced, stale answers dropped) on top of the instant local filtering
  // of chats and contacts below. Results are bound to the exact query that
  // produced them, so a stale answer can never show for text that is no
  // longer in the box.
  const remoteQuery = q.replace(/^@+/, "");
  const [remoteFound, setRemoteFound] = useState<{
    query: string;
    people: Person[];
    channels: RemoteChannel[];
  } | null>(null);
  useEffect(() => {
    if (!remoteQuery || inactive || mode === "calls") return;
    let cancelled = false;
    const timer = window.setTimeout(() => {
      api<{ people: Person[]; channels: RemoteChannel[] }>("search", {
        query: remoteQuery,
      })
        .then((r) => {
          if (!cancelled)
            setRemoteFound({
              query: remoteQuery,
              people: r.people,
              channels: r.channels,
            });
        })
        .catch(() => {
          if (!cancelled) setRemoteFound(null);
        });
    }, 120);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [remoteQuery, inactive, mode]);
  const remote =
    remoteFound && remoteFound.query === remoteQuery ? remoteFound : null;
  // People already known on this device resolve instantly, no round-trip.
  const knownPeople = useMemo(() => {
    if (!q) return [];
    const needle = q.replace(/^@/, "");
    return data.people
      .filter(
        (p) =>
          p.id !== data.me.id &&
          (p.name.toLowerCase().includes(q) ||
            (p.handle || "").toLowerCase().includes(needle)),
      )
      .slice(0, 8);
  }, [data.people, data.me.id, q]);
  const peopleResults = useMemo(() => {
    const knownIds = new Set(knownPeople.map((p) => p.id));
    return [
      ...knownPeople,
      ...(remote?.people || []).filter((p) => !knownIds.has(p.id)),
    ].slice(0, 8);
  }, [knownPeople, remote]);
  // Joined channels already appear as chat rows in the chats tab; the
  // discovery section is for finding new ones (and for the other tabs).
  const channelResults = (remote?.channels || []).filter(
    (ch) => !(ch.joined && mode === "chats"),
  );
  const [joiningChannel, setJoiningChannel] = useState<string | null>(null);
  const openChannelResult = (ch: RemoteChannel) => {
    if (ch.joined) {
      onSelect(ch.id);
      setSearch("");
      return;
    }
    if (joiningChannel) return;
    setJoiningChannel(ch.id);
    api("channel-join", { chatId: ch.id })
      .then(() => {
        onDataChanged?.();
        onSelect(ch.id);
        setSearch("");
      })
      .catch(() => {})
      .finally(() => setJoiningChannel(null));
  };
  const { contactGroups, contactLetters } = useMemo(() => {
    const contactGroups = new Map<string, Person[]>();
    if (mode === "contacts") {
      // The contacts tab is the explicit contact list only — never the whole
      // directory. Administrators receive every workspace user in
      // data.people for the admin panel, but that must not turn every new
      // registration into a "contact". A person becomes a contact only via
      // «Добавить в контакты», a started direct chat, or a secret invite.
      const people = data.people
        .filter(
          (p) =>
            p.id !== data.me.id &&
            data.contactIds.includes(p.id) &&
            (p.name.toLowerCase().includes(q) ||
              (p.handle || "").toLowerCase().includes(q.replace(/^@/, ""))),
        )
        .sort((a, b) => a.name.localeCompare(b.name, "ru"));
      for (const person of people) {
        const first = person.name.trim().charAt(0).toUpperCase();
        const letter = /[A-ZА-ЯЁ]/.test(first) ? first : "#";
        const group = contactGroups.get(letter);
        if (group) group.push(person);
        else contactGroups.set(letter, [person]);
      }
    }
    const contactLetters = [...contactGroups.keys()].sort((a, b) => a.localeCompare(b, "ru"));
    return { contactGroups, contactLetters };
  }, [data.people, data.me.id, data.contactIds, mode, q]);
  const listRef = useRef<HTMLDivElement>(null);
  // Telegram's resting state is the compact circles in the title row, left
  // of "Чаты". The full row — my own tile first, then everyone else —
  // only rolls out when the chat list is pulled down at the very top, and
  // folds back away as soon as the list is scrolled up again. My avatar is
  // deliberately not part of the compact tray. The row height is driven
  // through --stories-reveal; the boolean only switches the compact title
  // circles and pointer events once the row is (almost) fully closed/open.
  const storiesOpenRef = useRef(false);
  const storiesLatchedRef = useRef(false);
  const storiesPullingRef = useRef(false);
  const storiesRevealRef = useRef(0);
  const storiesSpringRef = useRef<Timeline | null>(null);
  const storiesWheelRef = useRef(0);
  const storiesWheelTimerRef = useRef<ReturnType<typeof setTimeout> | null>(
    null,
  );
  const applyStoriesReveal = useCallback((value: number) => {
    // A little travel past both ends is the spring's visible overshoot:
    // a flick stretches the row slightly past full height, then settles.
    const reveal = Math.max(-0.08, Math.min(1.18, value));
    storiesRevealRef.current = reveal;
    listRef.current
      ?.closest<HTMLElement>(".sidebar")
      ?.style.setProperty("--stories-reveal", reveal.toFixed(3));
    const next = reveal > 0.01;
    if (next !== storiesOpenRef.current) {
      storiesOpenRef.current = next;
      setStoriesOpen(next);
    }
    return reveal;
  }, []);
  const stopStoriesSpring = useCallback(() => {
    storiesSpringRef.current?.stop();
    storiesSpringRef.current = null;
  }, []);
  const animateStoriesReveal = useCallback(
    (target: number, velocity = 0) => {
      stopStoriesSpring();
      const from = storiesRevealRef.current;
      if (from === target) return;
      if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
        applyStoriesReveal(target);
        return;
      }
      // The shared TG_SPRING token (same spring as the profile morph),
      // seeded with the finger's release velocity in progress/second so
      // a flick carries through instead of restarting from rest.
      const controls = animate(from, target, {
        ...TG_SPRING,
        velocity: Math.max(-8, Math.min(8, velocity)),
        onUpdate: (value) => applyStoriesReveal(value),
        onComplete: () => {
          if (storiesSpringRef.current === controls)
            storiesSpringRef.current = null;
        },
      });
      storiesSpringRef.current = controls;
    },
    [applyStoriesReveal, stopStoriesSpring],
  );
  const syncStoriesOpen = useCallback(() => {
    const container = listRef.current;
    if (!container || storiesPullingRef.current) return;
    if (storiesLatchedRef.current) {
      // A real scroll owns the row now: stop any settle spring and fold
      // the row away in step with scrollTop, exactly like the finger pull.
      stopStoriesSpring();
      const reveal = applyStoriesReveal(1 - container.scrollTop / 120);
      if (reveal <= 0.01) storiesLatchedRef.current = false;
      return;
    }
    // Not latched: reaching the top alone does not reopen the row, and a
    // settle spring already heading to closed is left to finish instead
    // of being restarted (or snapped) by every scroll event.
    if (!storiesSpringRef.current && storiesRevealRef.current !== 0)
      animateStoriesReveal(0);
  }, [applyStoriesReveal, animateStoriesReveal, stopStoriesSpring]);
  useEffect(() => {
    stopStoriesSpring();
    storiesPullingRef.current = false;
    if (mode === "chats") syncStoriesOpen();
    return () => stopStoriesSpring();
  }, [mode, syncStoriesOpen, stopStoriesSpring]);
  // Pull down at the top of the chat list to roll the story row out. Once
  // latched open the row stays until the list scrolls up (see
  // syncStoriesOpen); a short pull snaps back to the compact tray.
  useEffect(() => {
    const el = listRef.current;
    if (!el || mode !== "chats" || q || editing) return;
    let startY = 0;
    let lastDy = 0;
    let lastAt = 0;
    // Finger velocity in reveal-progress per second, smoothed over moves.
    let velocity = 0;
    const onStart = (e: TouchEvent) => {
      // Arming a pull does not cancel a running settle spring: a plain
      // tap must let it finish (a cancelled spring strands the row at a
      // partial reveal). The spring is only taken over once the finger
      // actually travels (onMove) or the list really scrolls (sync).
      storiesPullingRef.current = false;
      if (e.touches.length !== 1 || storiesLatchedRef.current) return;
      if (el.scrollTop > 0.5) return;
      startY = e.touches[0].clientY;
      lastDy = 0;
      lastAt = 0;
      velocity = 0;
      storiesPullingRef.current = true;
    };
    const onMove = (e: TouchEvent) => {
      if (!storiesPullingRef.current || e.touches.length !== 1) return;
      const dy = e.touches[0].clientY - startY;
      const now = performance.now();
      if (!lastAt) {
        lastDy = dy;
        lastAt = now;
      } else if (now - lastAt >= 8) {
        const instant =
          (((dy - lastDy) / Math.max(8, now - lastAt)) * 1000) / 110;
        velocity = velocity * 0.65 + instant * 0.35;
        lastDy = dy;
        lastAt = now;
      }
      if (dy <= 6) {
        if (dy < 0) {
          // Scrolling back up takes over from a closing spring; stopping
          // it here keeps its next frame from resurrecting the row.
          stopStoriesSpring();
          applyStoriesReveal(0);
        }
        return;
      }
      // We own this gesture: stop the native rubber-band so the row grows
      // with the finger instead of fighting the overscroll. Past the
      // full 110 px the row resists: extra finger travel only stretches
      // it asymptotically, and the spring eats the stretch on release.
      e.preventDefault();
      stopStoriesSpring();
      applyStoriesReveal(dy <= 110 ? dy / 110 : 1 + 0.14 * (1 - 110 / dy));
    };
    const onEnd = () => {
      if (!storiesPullingRef.current) return;
      storiesPullingRef.current = false;
      // A finger held still stops reporting moves; drop its stale speed.
      if (performance.now() - lastAt > 90) velocity = 0;
      const reveal = storiesRevealRef.current;
      // iOS-style projection: where the flick is heading decides, not
      // just where the finger let go.
      if (reveal + velocity * 0.16 > 0.5 || reveal > 0.45) {
        storiesLatchedRef.current = true;
        animateStoriesReveal(1, velocity);
      } else {
        storiesLatchedRef.current = false;
        animateStoriesReveal(0, velocity);
      }
    };
    el.addEventListener("touchstart", onStart, { passive: true });
    el.addEventListener("touchmove", onMove, { passive: false });
    el.addEventListener("touchend", onEnd);
    el.addEventListener("touchcancel", onEnd);
    return () => {
      el.removeEventListener("touchstart", onStart);
      el.removeEventListener("touchmove", onMove);
      el.removeEventListener("touchend", onEnd);
      el.removeEventListener("touchcancel", onEnd);
    };
  }, [
    mode,
    q,
    editing,
    applyStoriesReveal,
    animateStoriesReveal,
    stopStoriesSpring,
  ]);
  // Desktop equivalent of the pull: wheeling up while pinned at the top
  // accumulates into the same reveal and latches open; wheeling the list
  // down (a real scroll) then folds it away again via syncStoriesOpen.
  const onStoriesWheel = (e: WheelEvent<HTMLDivElement>) => {
    if (mode !== "chats" || q || editing) return;
    const el = listRef.current;
    if (!el || storiesLatchedRef.current || storiesPullingRef.current) return;
    if (el.scrollTop > 0.5) return;
    const delta = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY;
    if (delta < 0) {
      stopStoriesSpring();
      storiesWheelRef.current = Math.min(
        1,
        storiesWheelRef.current - delta / 120,
      );
      applyStoriesReveal(storiesWheelRef.current);
      if (storiesWheelRef.current >= 1) {
        storiesLatchedRef.current = true;
        storiesWheelRef.current = 0;
      }
      // A wheel gesture that stops halfway must settle on the spring,
      // not strand the row at a partial reveal.
      if (storiesWheelTimerRef.current)
        clearTimeout(storiesWheelTimerRef.current);
      storiesWheelTimerRef.current = setTimeout(() => {
        storiesWheelTimerRef.current = null;
        if (storiesLatchedRef.current) return;
        const reveal = storiesRevealRef.current;
        if (reveal <= 0 || reveal >= 1) return;
        if (reveal > 0.45) {
          storiesLatchedRef.current = true;
          animateStoriesReveal(1);
        } else {
          animateStoriesReveal(0);
        }
      }, 160);
    } else if (delta > 0) {
      if (storiesWheelTimerRef.current) {
        clearTimeout(storiesWheelTimerRef.current);
        storiesWheelTimerRef.current = null;
      }
      storiesWheelRef.current = 0;
      animateStoriesReveal(0);
    }
  };
  // Chats that actually render as rows: everything except the saved cloud
  // and the Messenger-style invisible never-written conversations
  // (device-local drafts, empty direct rooms incl. legacy ones, untouched
  // local secret chats). The «Все» badge counts exactly these, so the
  // number never exceeds the visible rows.
  const visibleChats = useMemo(() => {
    if (mode !== "chats") return [];
    return data.chats.filter(
      (c) =>
        c.kind !== "saved" &&
        !isDraftChatId(c.id) &&
        !(c.kind === "direct" &&
          c.hasMessages === false &&
          !data.messages.some((m) => m.chatId === c.id)) &&
        !(c.kind === "secret" &&
          !data.messages.some((m) => m.chatId === c.id)),
    );
  }, [data.chats, data.messages, mode]);
  const filtered = useMemo(() => {
    if (mode !== "chats") return [];
    return visibleChats
      .filter(
        (c) =>
          (!q ||
            c.name.toLowerCase().includes(q) ||
            data.messages.some(
              (m) =>
                m.chatId === c.id &&
                !m.encrypted &&
                (c.kind === "channel" || c.kind === "saved"
                  ? stripRichText(m.text)
                  : m.text
                )
                  .toLowerCase()
                  .includes(q),
            )) &&
          (filter === "all" ||
            (filter === "direct" && (c.kind === "direct" || c.kind === "secret")) ||
            (filter === "group" && c.kind === "group") ||
            (filter === "unread" && c.unread > 0) ||
            (filter === "secret" && c.kind === "secret")),
      )
      .sort(
        (a, b) =>
          new Date(last.get(b.id)?.createdAt || b.createdAt).getTime() -
          new Date(last.get(a.id)?.createdAt || a.createdAt).getTime(),
      );
  }, [visibleChats, data.messages, mode, q, filter, last]);
  // Calls list: search matches the visible peer name (including the
  // fallback for a peer that is no longer in the directory). The empty
  // state is driven by the filtered result, not the raw server list, so a
  // filter or query can never leave a blank screen.
  const visibleCalls = useMemo(() => {
    if (mode !== "calls") return [];
    return data.calls
      .filter((c) => callFilter === "all" || c.status === "missed")
      .filter((c) => {
        const peer = persons.get(
          c.caller === data.me.id ? c.callee : c.caller,
        );
        const name = (peer?.name || "Пользователь").toLowerCase();
        return !q || name.includes(q);
      });
  }, [mode, data.calls, callFilter, persons, data.me.id, q]);
  const headerTitle =
    mode === "chats"
      ? section === "saved"
        ? "Избранное"
        : "Чаты"
      : mode === "contacts"
        ? "Контакты"
        : "Звонки";
  const askDeleteChat = (c: Chat) =>
    setConfirmDelete({
      kind: "chat",
      title: "Удалить чат",
      text:
        c.kind === "secret"
          ? `Секретный чат с ${c.name} исчезнет на этом устройстве и у собеседника без возможности восстановления?`
          : `Удалить чат с ${c.name} без возможности восстановления?`,
      ids: [c.id],
    });
  const swipeRow = (
    id: string,
    label: string,
    onAction: () => void,
    children: React.ReactNode,
    actions?: {
      label: string;
      tone?: "warn" | "danger";
      icon?: React.ReactNode;
      onAction: () => void;
    }[],
  ) => (
    <TGSwipeableRow
      key={id}
      label={label}
      onAction={onAction}
      actions={actions}
      open={revealed === id && !inactive && !covered}
      onOpenChange={(open) => setRevealed(open ? id : null)}
    >
      {children}
    </TGSwipeableRow>
  );
  const renderChat = (c: Chat) => {
    const m = last.get(c.id),
      p = c.memberIds
        .map((x) => persons.get(x))
        .find((x) => x?.id !== data.me.id),
      sender = m ? persons.get(m.senderId) : null;
    const outgoing = m?.senderId === data.me.id;
    const pre = outgoing && c.kind !== "channel"
      ? "Вы: "
      : c.kind === "group" && sender
        ? sender.name.split(" ")[0] + ": "
        : "";
    const d = m ? new Date(m.createdAt) : null;
    const stamp = d
      ? d.toDateString() === new Date().toDateString()
        ? time(m!.createdAt)
        : d.toLocaleDateString("ru-RU", { day: "numeric", month: "short" })
      : "";
    const rowBody = (
      <>
        {editing && (
          <span
            className={`tg-check ${selected.has(c.id) ? "on" : ""}`}
            aria-hidden="true"
          >
            {selected.has(c.id) && <Check size={14} />}
          </span>
        )}
        <Avatar
          name={c.name}
          src={c.avatar}
          size={54}
          online={c.kind !== "group" && c.kind !== "channel" && p?.online}
        />
        <span className="chat-row-content">
          <span className="chat-row-head">
            <strong>
              {c.kind === "secret" && <LockKeyhole size={12} />} {c.name}
            </strong>
            <span className="row-time">
              {outgoing && c.kind !== "saved" && c.kind !== "channel" && (
                <CheckCheck size={14} className="row-checks" />
              )}
              {stamp}
            </span>
          </span>
          <span className="chat-row-preview">
            <span className="preview-text">
              {c.typingIds?.length ? (
                <span className="typing-label">Печатает…</span>
              ) : c.kind === "secret" ? (
                <>
                  <LockKeyhole size={12} />
                  Секретный чат
                </>
              ) : (
                <>
                  {m?.type === "voice" && <Mic size={12} />}
                  <span className={outgoing ? "you-prefix" : "sender-prefix"}>
                    {pre}
                  </span>
                  {preview(m, c.kind === "channel" || c.kind === "saved")}
                </>
              )}
            </span>
            {c.unread > 0 ? (
              <span className={"unread-badge " + (c.muted ? "muted" : "")}>
                {c.unread}
              </span>
            ) : c.pinned ? (
              <Pin size={12} className="row-pin" />
            ) : null}
          </span>
        </span>
      </>
    );
    if (editing) {
      return (
        <div
          key={c.id}
          className="chat-row editing"
          role="button"
          tabIndex={0}
          onClick={() => toggleSelected(c.id)}
          onKeyDown={(event) => {
            if (event.key === "Enter" || event.key === " ") {
              event.preventDefault();
              toggleSelected(c.id);
            }
          }}
        >
          {rowBody}
        </div>
      );
    }
    const row = (
      <button
        key={c.id}
        onClick={() => onSelect(c.id)}
        onPointerDown={() => startPress(c)}
        onPointerUp={clearPress}
        onPointerMove={clearPress}
        onPointerLeave={clearPress}
        onPointerCancel={clearPress}
        onContextMenu={(event) => {
          event.preventDefault();
          clearPress();
          setPeek(c);
        }}
        className={`chat-row ${active === c.id ? "selected" : ""}`}
        aria-current={active === c.id ? "page" : undefined}
      >
        {rowBody}
      </button>
    );
    // Secret chats get the same swipe delete as every other row (mute is a
    // server action and makes no sense without a server row, so it is the
    // only action omitted); deleting goes through the relay in act().
    if (c.kind === "secret") {
      return swipeRow(c.id, "Удалить", () => askDeleteChat(c), row, [
        {
          label: "Удалить",
          tone: "danger",
          icon: <Trash2 size={18} />,
          onAction: () => askDeleteChat(c),
        },
      ]);
    }
    return swipeRow(
      c.id,
      c.muted ? "Включить звук" : "Убрать звук",
      () => onMuteChat(c.id),
      row,
      [
        {
          label: c.muted ? "Включить звук" : "Убрать звук",
          tone: "warn",
          icon: c.muted ? <Bell size={18} /> : <BellOff size={18} />,
          onAction: () => onMuteChat(c.id),
        },
        {
          label: "Удалить",
          tone: "danger",
          icon: <Trash2 size={18} />,
          onAction: () => askDeleteChat(c),
        },
      ],
    );
  };
  const peekMessages = peek
    ? data.messages.filter((m) => m.chatId === peek.id).slice(-4)
    : [];
  return (
    <aside
      className="sidebar"
      data-tab-panel={mode}
      data-tab-inactive={inactive || undefined}
      inert={inactive || covered}
    >
      {nav && (
        <div className="desk-nav">
          <div className="desk-nav-wrap">
            <button
              type="button"
              className="desk-nav-menu"
              aria-label="Меню"
              aria-expanded={navMenu}
              onClick={() => setNavMenu((v) => !v)}
            >
              <Menu size={20} />
            </button>
            {navMenu && (
              <>
                <button
                  className="click-away"
                  aria-label="Закрыть меню"
                  onClick={() => setNavMenu(false)}
                />
                <div className="context-menu desk-menu">
                  <button
                    onClick={() => {
                      setNavMenu(false);
                      nav.onSettings();
                    }}
                  >
                    <Settings size={15} />
                    Настройки
                  </button>
                  {nav.isAdmin && (
                    <button
                      onClick={() => {
                        setNavMenu(false);
                        nav.onAdmin();
                      }}
                    >
                      <ShieldCheck size={15} />
                      Управление
                    </button>
                  )}
                </div>
              </>
            )}
          </div>
          <div className="desk-tabs" role="tablist" aria-label="Разделы">
            {(
              [
                ["chats", "Чаты"],
                ["calls", "Звонки"],
                ["contacts", "Контакты"],
                ["saved", "Избранное"],
              ] as const
            ).map(([value, label]) => (
              <button
                key={value}
                type="button"
                role="tab"
                aria-selected={nav.section === value}
                className={
                  "desk-tab" + (nav.section === value ? " active" : "")
                }
                onClick={() => nav.setSection(value)}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
      )}
      <TGHeader
        className="sidebar-top"
        title={headerTitle}
        scrollRef={listRef}
        largeTitle={false}
        leading={
          mode === "contacts" && !contactLetters.length ? undefined : (
            <button
              type="button"
              className="tg-edit-toggle"
              onClick={() => {
                setEditing((v) => !v);
                setSelected(new Set());
              }}
            >
              {editing ? "Готово" : "Изм."}
            </button>
          )
        }
        compactTitle={
          <span className="tg-chats-title">
            {mode === "chats" && !storiesOpen && !q && storyAuthors.length > 0 && (
              <span className="tg-story-tray" aria-label="Сторис">
                {storyAuthors.slice(0, 3).map(([userId]) => {
                  const person = storyAuthor(userId);
                  return person ? (
                    <button
                      key={userId}
                      type="button"
                      className="tg-story-ring"
                      aria-label={`Сторис: ${person.name}`}
                      onClick={() => openStory(userId)}
                    >
                      <Avatar name={person.name} src={person.avatar} size={32} />
                    </button>
                  ) : null;
                })}
              </span>
            )}
            {headerTitle}
          </span>
        }
        rightAction={
          mode === "chats" ? (
            <>
              <button
                type="button"
                className="tg-circle-btn"
                aria-label="Избранное"
                title="Избранное"
                onClick={() => {
                  const saved = data.chats.find(c => c.kind === "saved");
                  if (saved) onSelect(saved.id);
                }}
              >
                <Bookmark size={19} />
              </button>
              <button
                type="button"
                className="tg-circle-btn"
                aria-label="Выложить сторис"
                aria-haspopup="dialog"
                title="Выложить сторис"
                onClick={() => setStoryComposer(true)}
              >
                <Plus size={18} />
              </button>
              <span className="tg-compose-wrap">
                <IconButton
                  icon={SquarePen}
                  label="Новый чат"
                  onClick={() => (onCompose ? setComposeOpen(true) : onNew())}
                  className="compose-new"
                  size={18}
                />
                {composeOpen && !mobile && (
                  <>
                    <button
                      type="button"
                      className="tg-compose-backdrop"
                      aria-label="Закрыть меню"
                      onClick={closeCompose}
                    />
                    <div
                      className="tg-compose-menu"
                      role="menu"
                      aria-label="Новый чат"
                    >
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => pickCompose("group")}
                      >
                        <UsersRound size={20} />
                        Создать группу
                      </button>
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => pickCompose("secret")}
                      >
                        <LockKeyhole size={20} />
                        Создать секретный чат
                      </button>
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => pickCompose("channel")}
                      >
                        <Megaphone size={20} />
                        Создать канал
                      </button>
                    </div>
                  </>
                )}
              </span>
            </>
          ) : (
            <IconButton
              icon={
                mode === "contacts"
                  ? UserRoundPlus
                  : mode === "calls"
                    ? Phone
                    : SquarePen
              }
              label={
                mode === "contacts"
                  ? "Добавить контакт"
                  : mode === "calls"
                    ? "Новый звонок"
                    : "Новый чат"
              }
              onClick={onNew}
              className="compose-new"
              size={18}
            />
          )
        }
      >
        {mode === "chats" && !editing && !q && (
          <div
            className={`tg-stories${storiesOpen ? " open" : ""}`}
            aria-label="Истории"
            aria-hidden={!storiesOpen}
          >
            <div className="tg-stories-row">
              <div className="tg-story-item me">
                <button
                  type="button"
                  className="tg-story-hit"
                  aria-label={
                    myStories.length ? "Моя история" : "Выложить сторис"
                  }
                  tabIndex={storiesOpen ? undefined : -1}
                  onClick={() =>
                    myStories.length
                      ? openStory(data.me.id)
                      : setStoryComposer(true)
                  }
                >
                  <span
                    className={`tg-story-circle${myStories.length ? "" : " empty"}`}
                  >
                    <span className="tg-story-face">
                      <Avatar
                        name={data.me.name}
                        src={data.me.avatar}
                        size={54}
                      />
                    </span>
                  </span>
                  <span className="tg-story-label">Моя история</span>
                </button>
                <button
                  type="button"
                  className="tg-story-add"
                  aria-label="Выложить сторис"
                  tabIndex={storiesOpen ? undefined : -1}
                  onClick={() => setStoryComposer(true)}
                >
                  <Plus size={12} aria-hidden="true" />
                </button>
              </div>
              {storyAuthors.slice(0, 20).map(([userId, list]) => {
                const person = storyAuthor(userId);
                if (!person) return null;
                const thumb = storyThumb(list.at(-1));
                return (
                  <div key={userId} className="tg-story-item">
                    <button
                      type="button"
                      className="tg-story-hit"
                      aria-label={`Сторис: ${person.name}`}
                      tabIndex={storiesOpen ? undefined : -1}
                      onClick={() => openStory(userId)}
                    >
                      <span className="tg-story-circle">
                        <span className="tg-story-face">
                          {thumb ? (
                            // eslint-disable-next-line @next/next/no-img-element
                            <img
                              src={thumb}
                              alt=""
                              loading="lazy"
                              draggable={false}
                            />
                          ) : (
                            <Avatar
                              name={person.name}
                              src={person.avatar}
                              size={54}
                            />
                          )}
                        </span>
                      </span>
                      <span className="tg-story-label">{person.name}</span>
                    </button>
                  </div>
                );
              })}
            </div>
          </div>
        )}
        <SearchBox
          value={search}
          onChange={setSearch}
          placeholder="Поиск"
          shortcut
          inputRef={searchRef}
        />
        {mode === "chats" ? (
          <TGPillTabs
            label="Фильтры чатов"
            options={[
              { id: "all", label: "Все", count: visibleChats.length || undefined },
              {
                id: "direct",
                label: "Личные",
                count:
                  data.chats
                    .filter(
                      (c) =>
                        (c.kind === "direct" || c.kind === "secret") &&
                        c.unread > 0,
                    )
                    .reduce((sum, c) => sum + c.unread, 0) || undefined,
              },
              { id: "group", label: "Группы" },
            ]}
            activeId={filter}
            onSelect={setFilter}
          >
            <div className="filter-menu-wrap">
              <button
                className={
                  "filter-options " +
                  (["unread", "secret"].includes(filter) ? "active" : "")
                }
                title="Фильтры чатов"
                aria-label="Фильтры чатов"
                onClick={() => setMore(!more)}
              >
                <SlidersHorizontal size={15} />
              </button>
              {more && (
                <>
                  <button
                    className="click-away"
                    aria-label="Закрыть фильтры"
                    onClick={() => setMore(false)}
                  />
                  <div className="context-menu filter-menu">
                    {[
                      ["all", "Все чаты"],
                      ["unread", "Непрочитанные"],
                      ["secret", "Секретные чаты"],
                    ].map(([v, l]) => (
                      <button
                        key={v}
                        onClick={() => {
                          setFilter(v);
                          setMore(false);
                        }}
                      >
                        {v === filter ? (
                          <Check size={15} />
                        ) : (
                          <span className="icon-spacer" />
                        )}
                        {l}
                      </button>
                    ))}
                  </div>
                </>
              )}
            </div>
          </TGPillTabs>
        ) : mode === "calls" ? (
          <TGPillTabs
            label="Фильтры звонков"
            options={[{ id: "all", label: "Все звонки" }, { id: "missed", label: "Пропущенные" }] as const}
            activeId={callFilter}
            onSelect={setCallFilter}
          />
        ) : (
          <div className="contacts-total">
            {
              data.people.filter(
                (p) => p.id !== data.me.id && data.contactIds.includes(p.id),
              ).length
            }{" "}
            контактов
          </div>
        )}
      </TGHeader>
      <div
        className="sidebar-scroll"
        ref={listRef}
        onScroll={syncStoriesOpen}
        onWheel={onStoriesWheel}
      >
        {q &&
          mode !== "calls" &&
          (peopleResults.length > 0 || channelResults.length > 0) && (
            <div className="search-discover">
              {peopleResults.length > 0 && (
                <>
                  <div className="search-discover-title">Люди</div>
                  {peopleResults.map((p) => (
                    <button
                      key={p.id}
                      className="person-row contact found-by-id"
                      onClick={() => onPerson(p)}
                    >
                      <Avatar
                        name={p.name}
                        src={p.avatar}
                        online={p.online}
                        size={54}
                      />
                      <span className="row-copy">
                        <strong>{p.name}</strong>
                        <small>
                          {p.handle
                            ? "@" + p.handle
                            : "Пользователь Tract"}
                          {!data.people.some((x) => x.id === p.id)
                            ? " · найден по ID"
                            : ""}
                        </small>
                      </span>
                      <MessageCircle size={18} />
                    </button>
                  ))}
                </>
              )}
              {channelResults.length > 0 && (
                <>
                  <div className="search-discover-title">Каналы</div>
                  {channelResults.map((ch) => (
                    <button
                      key={ch.id}
                      className="person-row contact found-by-id"
                      onClick={() => openChannelResult(ch)}
                    >
                      <Avatar name={ch.name} src={ch.avatar} size={54} />
                      <span className="row-copy">
                        <strong>{ch.name}</strong>
                        <small>
                          {subscriberLabel(ch.memberCount)} · Канал
                          {ch.description ? " · " + ch.description : ""}
                        </small>
                      </span>
                      <span className="channel-join-hint">
                        {ch.joined
                          ? "Открыть"
                          : joiningChannel === ch.id
                            ? "…"
                            : "Подписаться"}
                      </span>
                    </button>
                  ))}
                </>
              )}
            </div>
          )}
        {mode === "chats" ? (
          <>
            {filtered.some((c) => c.pinned) && (
              <>
                <button
                  className="pinned-label"
                  onClick={() => setPinnedOpen(!pinnedOpen)}
                >
                  <Pin size={11} />
                  <span>Закреплённые</span>
                  {pinnedOpen ? (
                    <ChevronDown size={12} />
                  ) : (
                    <ChevronRight size={12} />
                  )}
                </button>
                {pinnedOpen && (
                  <div className="pinned-card">
                    {filtered.filter((c) => c.pinned).map(renderChat)}
                  </div>
                )}
              </>
            )}
            {filtered.filter((c) => !c.pinned).map(renderChat)}
            {!filtered.length && (
              <Empty
                icon={Search}
                title="Чаты не найдены"
                text="Измените запрос или создайте новый чат."
              >
                <button className="text-button" onClick={onNew}>
                  Создать чат
                </button>
              </Empty>
            )}
          </>
        ) : mode === "contacts" ? (
          <div className="contacts-view">
            <button className="invite-row" onClick={onNew}>
              <span className="invite-icon">
                <UserRoundPlus size={21} />
              </span>
              <span>Пригласить</span>
            </button>
            {contactLetters.map((letter) => (
              <div key={letter} data-letter={letter}>
                <div className="contact-letter">{letter}</div>
                {contactGroups.get(letter)!.map((p) =>
                  editing ? (
                    <div
                      key={p.id}
                      className="person-row contact editing"
                      role="button"
                      tabIndex={0}
                      onClick={() => toggleSelected(p.id)}
                      onKeyDown={(event) => {
                        if (event.key === "Enter" || event.key === " ") {
                          event.preventDefault();
                          toggleSelected(p.id);
                        }
                      }}
                    >
                      <span
                        className={`tg-check ${selected.has(p.id) ? "on" : ""}`}
                        aria-hidden="true"
                      >
                        {selected.has(p.id) && <Check size={14} />}
                      </span>
                      <Avatar
                        name={p.name}
                        src={p.avatar}
                        online={p.online}
                        size={54}
                      />
                      <span className="row-copy">
                        <strong>{p.name}</strong>
                        <small className={p.online ? "online-text" : ""}>
                          {p.online ? "в сети" : "был(а) недавно"}
                        </small>
                      </span>
                    </div>
                  ) : (
                    swipeRow(
                      p.id,
                      "Профиль",
                      () => onPerson(p),
                      <button
                        className="person-row contact"
                        onClick={() => onContact(p)}
                      >
                        <Avatar
                          name={p.name}
                          src={p.avatar}
                          online={p.online}
                          size={54}
                        />
                        <span className="row-copy">
                          <strong>{p.name}</strong>
                          <small className={p.online ? "online-text" : ""}>
                            {p.online ? "в сети" : "был(а) недавно"}
                          </small>
                        </span>
                      </button>,
                      data.contactIds.includes(p.id) && onRemoveContact
                        ? [
                            {
                              label: "Удалить",
                              tone: "danger" as const,
                              icon: <UserMinus size={18} />,
                              onAction: () => onRemoveContact(p),
                            },
                          ]
                        : undefined,
                    )
                  ),
                )}
              </div>
            ))}
            {!contactLetters.length && (
              <Empty
                icon={q ? Search : UsersRound}
                title={q ? "Контакты не найдены" : "Нет контактов"}
                text={
                  q
                    ? "Проверьте запрос или очистите поиск."
                    : "Добавьте человека по его @ID в «Новом чате». Найти по ID можно только того, кто открыл свой ID для поиска в настройках."
                }
              />
            )}
          </div>
        ) : (
          <>
            {visibleCalls.map((c) => {
                const p = persons.get(
                  c.caller === data.me.id ? c.callee : c.caller,
                );
                const rowBody = (
                  <>
                    {editing && (
                      <span
                        className={`tg-check ${selected.has(c.id) ? "on" : ""}`}
                        aria-hidden="true"
                      >
                        {selected.has(c.id) && <Check size={14} />}
                      </span>
                    )}
                    <Avatar
                      name={p?.name || "Пользователь"}
                      src={p?.avatar}
                      size={50}
                    />
                    <span className="row-copy">
                      <strong className={c.status === "missed" ? "missed" : ""}>
                        {p?.name || "Пользователь"}
                      </strong>
                      <small className={c.status === "missed" ? "missed" : ""}>
                        {c.caller === data.me.id ? (
                          <ArrowUpRight size={12} />
                        ) : (
                          <ArrowDownLeft size={12} />
                        )}{" "}
                        {c.status === "missed"
                          ? "Пропущенный"
                          : c.status === "declined"
                            ? "Отклонён"
                            : c.status === "cancelled"
                              ? "Отменён"
                              : c.duration
                              ? `${c.caller === data.me.id ? "Исходящий" : "Входящий"} (${formatDuration(c.duration)})`
                              : c.caller === data.me.id
                                ? "Исходящий"
                                : "Входящий"}
                      </small>
                    </span>
                    <span className="call-side">
                      <span className="call-date">
                        {new Date(c.createdAt).toDateString() ===
                        new Date().toDateString()
                          ? time(c.createdAt)
                          : new Date(c.createdAt).toLocaleDateString("ru-RU", {
                              day: "2-digit",
                              month: "2-digit",
                            })}
                      </span>
                    </span>
                    {c.video && <Video size={14} className="call-video" />}
                  </>
                );
                if (editing) {
                  return (
                    <div
                      key={c.id}
                      className="person-row call-row editing"
                      role="button"
                      tabIndex={0}
                      onClick={() => toggleSelected(c.id)}
                      onKeyDown={(event) => {
                        if (event.key === "Enter" || event.key === " ") {
                          event.preventDefault();
                          toggleSelected(c.id);
                        }
                      }}
                    >
                      {rowBody}
                    </div>
                  );
                }
                return swipeRow(
                  c.id,
                  "Перезвонить",
                  () => onCall(c),
                  <button
                    className="person-row call-row"
                    onClick={() => onCall(c)}
                  >
                    {rowBody}
                  </button>,
                );
              })}
            {!visibleCalls.length && (
              <Empty
                icon={q ? Search : Phone}
                title={
                  q
                    ? "Ничего не найдено"
                    : callFilter === "missed"
                      ? "Нет пропущенных звонков"
                      : "Пока нет звонков"
                }
                text={
                  q
                    ? "Проверьте запрос или очистите поиск."
                    : callFilter === "missed"
                      ? "Пропущенные вызовы появятся в этом списке."
                      : "Позвоните контакту — история появится здесь."
                }
              />
            )}
          </>
        )}
      </div>
      {mode === "contacts" && contactLetters.length > 1 && (
        <nav className="contacts-index" aria-label="Быстрый переход к букве">
          {contactLetters.map((letter) => (
            <button
              type="button"
              key={letter}
              onClick={() => {
                const container = listRef.current;
                if (!container) return;
                const target = container.querySelector<HTMLElement>(
                  `[data-letter="${CSS.escape(letter)}"]`,
                );
                if (!target) return;
                const top =
                  target.getBoundingClientRect().top -
                  container.getBoundingClientRect().top +
                  container.scrollTop -
                  6;
                container.scrollTo({ top, behavior: "smooth" });
              }}
            >
              {letter}
            </button>
          ))}
        </nav>
      )}
      <div className="sidebar-footer">
        <span
          className={
            connected ? "connection-status" : "connection-status offline"
          }
        >
          <i />
          {connected ? "Подключено" : "Без сети"}
        </span>
        <span className="web-version">
          Tract Web <b>1.0</b>
        </span>
      </div>
      {editing && (
        <div className="tg-edit-bar">
          {mode === "chats" && (
            <button
              type="button"
              className="tg-edit-bar-btn"
              onClick={() => {
                onReadAll();
                setEditing(false);
                setSelected(new Set());
              }}
            >
              Прочитать все
            </button>
          )}
          {mode === "calls" && (
            <button
              type="button"
              className="tg-edit-bar-btn danger"
              disabled={!data.calls.length}
              onClick={() =>
                setConfirmDelete({
                  kind: "call-clear",
                  title: "Очистить историю звонков",
                  text: "Все звонки из истории будут удалены без возможности восстановления?",
                  ids: data.calls.map((c) => c.id),
                })
              }
            >
              Очистить всё
            </button>
          )}
          {mode === "contacts" && (
            <button
              type="button"
              className="tg-edit-bar-btn danger"
              disabled={!selected.size}
              onClick={() => {
                selected.forEach((id) => {
                  const person = persons.get(id);
                  if (person) onRemoveContact?.(person);
                });
                setEditing(false);
                setSelected(new Set());
              }}
            >
              Удалить
            </button>
          )}
          {mode !== "contacts" && (
          <button
            type="button"
            className="tg-edit-bar-btn danger"
            disabled={!selected.size}
            onClick={() =>
              setConfirmDelete(
                mode === "calls"
                  ? {
                      kind: "call",
                      title:
                        selected.size > 1 ? "Удалить звонки" : "Удалить звонок",
                      text:
                        selected.size > 1
                          ? `Удалить ${selected.size} звонков из истории без возможности восстановления?`
                          : "Удалить звонок из истории без возможности восстановления?",
                      ids: [...selected],
                    }
                  : {
                      kind: "chat",
                      title: selected.size > 1 ? "Удалить чаты" : "Удалить чат",
                      text:
                        selected.size > 1
                          ? `Удалить ${selected.size} чатов без возможности восстановления?`
                          : "Удалить чат без возможности восстановления?",
                      ids: [...selected],
                    },
              )
            }
          >
            Удалить
          </button>
          )}
        </div>
      )}
      {peek && (
        <div className="tg-peek-backdrop" onClick={() => setPeek(null)}>
          <div className="tg-peek-card" onClick={(event) => event.stopPropagation()}>
            <div className="tg-peek-head">
              <strong>{peek.name}</strong>
              <span>
                {persons.get(peek.id)?.online ? "в сети" : "был(а) недавно"}
              </span>
            </div>
            <div className="tg-peek-thread">
              {peekMessages.map((m) => (
                <div
                  key={m.id}
                  className={`tg-peek-bubble ${
                    m.senderId === data.me.id ? "out" : "in"
                  }`}
                >
                  {m.text ||
                    (m.type === "voice"
                      ? "Голосовое сообщение"
                      : m.type === "photo"
                        ? "Фотография"
                        : "Файл")}
                </div>
              ))}
              {!peekMessages.length && (
                <div className="tg-peek-empty">Нет сообщений</div>
              )}
            </div>
          </div>
          <div className="tg-peek-menu" onClick={(event) => event.stopPropagation()}>
            <button
              type="button"
              onClick={() => {
                onPinChat(peek.id);
                setPeek(null);
              }}
            >
              <Pin size={18} />
              {peek.pinned ? "Открепить" : "Закрепить"}
            </button>
            <button
              type="button"
              onClick={() => {
                onMarkUnread(peek.id);
                setPeek(null);
              }}
            >
              <Mail size={18} />
              Пометить как новое
            </button>
            <button
              type="button"
              onClick={() => {
                onMuteChat(peek.id);
                setPeek(null);
              }}
            >
              <BellOff size={18} />
              {peek.muted ? "Включить уведомления" : "Выключить уведомления"}
            </button>
            <button
              type="button"
              className="danger"
              onClick={() => {
                setConfirmDelete({
                  kind: "chat",
                  title: "Удалить чат",
                  text:
                    peek.kind === "secret"
                      ? `Секретный чат с ${peek.name} исчезнет на этом устройстве и у собеседника без возможности восстановления?`
                      : `Удалить чат с ${peek.name} без возможности восстановления?`,
                  ids: [peek.id],
                });
                setPeek(null);
              }}
            >
              <Trash2 size={18} />
              Удалить
            </button>
          </div>
        </div>
      )}
      {confirmDelete && (
        <div
          className="tg-confirm-backdrop"
          onClick={() => setConfirmDelete(null)}
        >
          <div
            className="tg-confirm"
            role="dialog"
            aria-modal="true"
            aria-label={confirmDelete.title}
            onClick={(event) => event.stopPropagation()}
          >
            {confirmDelete.ids.length === 1 &&
              (() => {
                const chat = data.chats.find(
                  (c) => c.id === confirmDelete.ids[0],
                );
                return chat ? (
                  <Avatar name={chat.name} src={chat.avatar} size={56} />
                ) : null;
              })()}
            <strong>{confirmDelete.title}</strong>
            <p>{confirmDelete.text}</p>
            <button
              type="button"
              className="tg-confirm-danger"
              onClick={() => {
                const { ids, kind } = confirmDelete;
                setConfirmDelete(null);
                setEditing(false);
                setSelected(new Set());
                if (kind === "call-clear")
                  onClearCalls ? onClearCalls() : onDeleteCalls?.(ids);
                else if (kind === "call") onDeleteCalls?.(ids);
                else ids.forEach((id) => onDeleteChat(id));
              }}
            >
              Удалить
            </button>
            <button
              type="button"
              className="tg-confirm-cancel"
              onClick={() => setConfirmDelete(null)}
            >
              Отмена
            </button>
          </div>
        </div>
      )}
      {storyComposer && (
        <StoryCamera
          me={data.me}
          onClose={() => setStoryComposer(false)}
          onPublished={() => {
            setStoryComposer(false);
            onDataChanged?.();
            onNotify?.("Сторис опубликована");
          }}
        />
      )}
      {currentStory && (
        <div
          className="tg-story-viewer-backdrop"
          onClick={() => setStoryViewerUser(null)}
        >
          <div
            className="tg-story-viewer"
            role="dialog"
            aria-modal="true"
            aria-label={`Сторис: ${storyAuthor(currentStory.userId)?.name || ""}`}
            onClick={(event) => event.stopPropagation()}
          >
            <div className="tg-story-progress" aria-hidden="true">
              {viewerStories.map((story, index) => (
                <i
                  key={story.id}
                  className={
                    index < safeStoryIndex
                      ? "done"
                      : index === safeStoryIndex
                        ? "current"
                        : ""
                  }
                >
                  {index === safeStoryIndex && (
                    <b
                      key={story.id}
                      style={{ animationDuration: `${storyDurationMs(story)}ms` }}
                    />
                  )}
                </i>
              ))}
            </div>
            <div className="tg-story-head">
              <Avatar
                name={storyAuthor(currentStory.userId)?.name || "Пользователь"}
                src={storyAuthor(currentStory.userId)?.avatar}
                size={38}
              />
              <span className="tg-story-head-copy">
                <strong>{storyAuthor(currentStory.userId)?.name || "Пользователь"}</strong>
                <small>{storyTimeAgo(currentStory.createdAt)}</small>
              </span>
              <span className="tg-story-head-spacer" />
              {currentStory.userId === data.me.id && (
                <button
                  type="button"
                  className="tg-story-icon-btn"
                  aria-label="Удалить сторис"
                  onClick={() => void deleteCurrentStory()}
                >
                  <Trash2 size={17} />
                </button>
              )}
              <button
                type="button"
                className="tg-story-icon-btn"
                aria-label="Закрыть сторис"
                onClick={() => setStoryViewerUser(null)}
              >
                <X size={18} />
              </button>
            </div>
            <button
              type="button"
              className="tg-story-tap left"
              aria-label="Предыдущая сторис"
              onClick={() => stepStory(-1)}
            />
            <button
              type="button"
              className="tg-story-tap right"
              aria-label="Следующая сторис"
              onClick={() => stepStory(1)}
            />
            <div className="tg-story-media">
              {currentStory.kind === "text" ? (
                <div className="tg-story-textbody">{currentStory.text}</div>
              ) : currentStory.status === "processing" ? (
                currentStory.hasPoster ? (
                  <>
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={withBase(
                        `/api/story/${currentStory.id}?poster=1`,
                      )}
                      alt="Сторис обрабатывается"
                    />
                    {currentStory.text && (
                      <p className="tg-story-caption">{currentStory.text}</p>
                    )}
                  </>
                ) : (
                  <div className="tg-story-textbody">Обработка…</div>
                )
              ) : currentStory.kind === "photo" ? (
                <>
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={withBase(`/api/story/${currentStory.id}`)}
                    alt="Сторис"
                  />
                  {currentStory.text && (
                    <p className="tg-story-caption">{currentStory.text}</p>
                  )}
                </>
              ) : (
                <>
                  <video
                    key={currentStory.id}
                    src={withBase(`/api/story/${currentStory.id}`)}
                    autoPlay
                    playsInline
                    muted
                    controls
                    onError={() => onNotify?.("Не удалось воспроизвести видео")}
                    onEnded={() => stepStory(1)}
                    className="tg-story-video"
                  />
                  {currentStory.text && (
                    <p className="tg-story-caption">{currentStory.text}</p>
                  )}
                </>
              )}
            </div>
          </div>
        </div>
      )}
      {composeOpen && mobile && (
        <div
          className="tg-compose-sheet"
          role="dialog"
          aria-modal="true"
          aria-label="Написать сообщение"
        >
          <div className="tg-compose-sheet-head">
            <span className="tg-compose-head-btn ghost" aria-hidden="true" />
            <strong>Написать сообщение</strong>
            <button
              type="button"
              className="tg-compose-head-btn"
              aria-label="Закрыть"
              onClick={closeCompose}
            >
              <X size={20} />
            </button>
          </div>
          <div className="tg-compose-sheet-search">
            <SearchBox
              value={composeSearch}
              onChange={setComposeSearch}
              placeholder="Поиск"
            />
          </div>
          <div className="tg-compose-actions">
            <button type="button" onClick={() => pickCompose("group")}>
              <UsersRound size={24} />
              Создать группу
            </button>
            <button type="button" onClick={() => pickCompose("direct")}>
              <UserRoundPlus size={24} />
              Создать контакт
            </button>
            <button type="button" onClick={() => pickCompose("secret")}>
              <LockKeyhole size={24} />
              Создать секретный чат
            </button>
            <button type="button" onClick={() => pickCompose("channel")}>
              <Megaphone size={24} />
              Создать канал
            </button>
          </div>
          <div className="tg-compose-listwrap">
            <div className="tg-compose-list" ref={composeListRef}>
              {composeGroups.map(([letter, people]) => (
                <div key={letter} data-letter={letter}>
                  <div className="tg-compose-letter">{letter}</div>
                  {people.map((p) => (
                    <button
                      type="button"
                      className="tg-compose-person"
                      key={p.id}
                      onClick={() => {
                        closeCompose();
                        onContact(p);
                      }}
                    >
                      <Avatar
                        name={p.name}
                        src={p.avatar}
                        size={46}
                        online={p.online}
                      />
                      <span className="row-copy">
                        <strong>{p.name}</strong>
                        <small>{p.online ? "в сети" : "был(а) недавно"}</small>
                      </span>
                    </button>
                  ))}
                </div>
              ))}
              {!composeContacts.length && (
                <Empty
                  icon={Search}
                  title="Контакт не найден"
                  text="Попробуйте изменить запрос."
                />
              )}
            </div>
            {composeGroups.length > 1 && (
              <nav className="tg-compose-rail" aria-label="Буквы">
                {composeGroups.map(([letter]) => (
                  <button
                    type="button"
                    key={letter}
                    onClick={() => scrollToLetter(letter)}
                  >
                    {letter}
                  </button>
                ))}
              </nav>
            )}
          </div>
        </div>
      )}
    </aside>
  );
}
