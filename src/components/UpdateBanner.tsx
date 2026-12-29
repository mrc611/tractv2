"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { LoaderCircle, RefreshCw } from "lucide-react";
import { withBase } from "@/lib/base";
import { forcePwaUpdate, isInstalledPwa } from "@/lib/pwa";

type VersionPayload = { build?: string; version?: string };
type State = "idle" | "busy" | "offline" | "error";

const CHECK_INTERVAL = 60_000;

function shortBuild(build: string) {
  return build ? build.slice(0, 7) : "dev";
}

// Build the user already tapped "Обновить" for. If /api/version keeps
// reporting that same build after the reload (e.g. its build id does not
// track the frontend build), the banner must not come back forever: the
// user is already on whatever that build describes. A genuinely newer
// build has a different id and shows the banner again.
const ACK_KEY = "tract-update-acked-build";

function ackedBuild(): string | null {
  try {
    return window.localStorage.getItem(ACK_KEY);
  } catch {
    return null;
  }
}

function ackBuild(build: string) {
  try {
    window.localStorage.setItem(ACK_KEY, build);
  } catch {
    /* Storage can be unavailable in private mode. */
  }
}

export function UpdateBanner({
  build,
  version,
}: {
  build: string;
  version: string;
}) {
  const [apk, setApk] = useState<{ name: string; url: string } | null>(null);
  useEffect(() => {
    // v1.0.1 builds the native dialog with an application context. Provide
    // the upgrade via Android DownloadManager even on those older builds.
    const current = navigator.userAgent.match(
      /TractAndroid\/(\d+\.\d+\.\d+)/,
    )?.[1];
    if (!current) return;
    let alive = true;
    const checkAndroid = async () => {
      try {
        const res = await fetch(withBase("/android/release.json"), {
          cache: "no-store",
        });
        if (!res.ok) return;
        const next = await res.json();
        if (
          !/^\d+\.\d+\.\d+$/.test(next.versionName) ||
          !Number.isSafeInteger(next.versionCode)
        )
          return;
        const old = current.split(".").map(Number);
        const diff = String(next.versionName)
          .split(".")
          .map((v, i) => Number(v) - old[i])
          .find((n) => n !== 0);
        if (
          alive &&
          diff &&
          diff > 0 &&
          sessionStorage.getItem("tract-apk-later") !== next.versionName
        )
          setApk({
            name: next.versionName,
            url: withBase("/android/tract-" + next.versionCode + ".apk"),
          });
      } catch {
        /* retry after reconnect */
      }
    };
    void checkAndroid();
    const timer = setInterval(() => {
      if (!document.hidden) void checkAndroid();
    }, 300000);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, []);
  const [latest, setLatest] = useState<VersionPayload | null>(null);
  const [state, setState] = useState<State>("idle");
  const installed = useRef(false);

  const check = useCallback(async () => {
    if (!installed.current || !navigator.onLine || !build) return;
    try {
      const response = await fetch(withBase("/api/version"), {
        cache: "no-store",
      });
      if (!response.ok) return;
      const data = (await response.json()) as VersionPayload;
      if (!data.build || data.build === build || data.build === ackedBuild()) {
        setLatest(null);
        setState((current) => (current === "busy" ? current : "idle"));
        return;
      }
      setLatest(data);
      setState((current) => (current === "busy" ? current : "idle"));
    } catch {
      /* The next visibility change or interval retries. */
    }
  }, [build]);

  useEffect(() => {
    installed.current = isInstalledPwa();
    if (!installed.current) return;
    void check();

    const onVisible = () => {
      if (document.visibilityState === "visible") void check();
    };
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") void check();
    }, CHECK_INTERVAL);

    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("online", check);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("online", check);
    };
  }, [check]);

  if (apk)
    return (
      <aside className="tg-update-banner" role="status">
        <span className="tg-update-banner-copy">
          <strong>Tract для Android {apk.name}</strong>
          <small>Откройте скачанный APK и подтвердите обновление</small>
        </span>
        <a className="apk-download" href={apk.url} download>
          Скачать
        </a>
        <button
          type="button"
          onClick={() => {
            setApk(null);
            sessionStorage.setItem("tract-apk-later", apk.name);
          }}
        >
          Позже
        </button>
      </aside>
    );
  if (!latest) return null;

  const label = latest.version || version || "1.0.0";

  const updatingTo = latest.build || "";
  const run = async () => {
    if (state === "busy") return;
    setState("busy");
    const result = await forcePwaUpdate();
    // forcePwaUpdate reloads the page ~180ms later; remember the build we
    // updated to so a still-differing /api/version cannot resurrect the
    // banner on the fresh page.
    if (result === "reload" && updatingTo) ackBuild(updatingTo);
    if (result === "offline") setState("offline");
    else if (result === "unsupported") setState("error");
  };

  return (
    <aside className="tg-update-banner" role="status" aria-live="polite">
      <span className="tg-update-banner-icon" aria-hidden="true">
        <RefreshCw size={17} />
      </span>
      <span className="tg-update-banner-copy">
        <strong>
          {state === "offline"
            ? "Нет сети"
            : state === "error"
              ? "Обновление недоступно"
              : `Доступна версия ${label}`}
        </strong>
        <small>
          {state === "offline"
            ? "Подключитесь к интернету и повторите"
            : state === "error"
              ? "Откройте Tract в браузере с поддержкой PWA"
              : `Сборка ${shortBuild(latest.build || "")} · вход и данные сохранятся`}
        </small>
      </span>
      <button
        type="button"
        onClick={() => void run()}
        disabled={state === "busy"}
      >
        {state === "busy" ? (
          <LoaderCircle size={15} className="spin" />
        ) : (
          "Обновить"
        )}
      </button>
    </aside>
  );
}
