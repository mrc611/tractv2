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

export function UpdateBanner({
  build,
  version,
}: {
  build: string;
  version: string;
}) {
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
      if (!data.build || data.build === build) {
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

  if (!latest) return null;

  const label = latest.version || version || "1.0.0";

  const run = async () => {
    if (state === "busy") return;
    setState("busy");
    const result = await forcePwaUpdate();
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
