"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  Check,
  Copy,
  Download,
  KeyRound,
  Share,
  SquarePlus,
  X,
  Compass,
  MoreHorizontal,
} from "lucide-react";
import { withBase } from "@/lib/base";
import { api } from "@/lib/types";
import { useSheetDrag } from "@/lib/sheet-drag";
import { markAppReady } from "./Splash";

type Browser = "safari" | "other" | "inapp";
type Platform = "ios" | "android" | "other";

const DISMISS_KEY = "tract-install-dismissed";
const DISMISS_MS = 7 * 86400000;

export function isStandalone() {
  if (typeof window === "undefined") return false;
  return (
    window.matchMedia?.("(display-mode: standalone)").matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true
  );
}

function detect(): { platform: Platform; browser: Browser } {
  const ua = navigator.userAgent;
  const ios =
    /iPad|iPhone|iPod/.test(ua) ||
    (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  const inapp =
    /FBAN|FBAV|FB_IAB|Instagram|Line\/|Telegram|VKClient|vkontakte|Twitter|LinkedInApp|Snapchat|MicroMessenger|GSA\//i.test(
      ua,
    );
  const browser: Browser = inapp
    ? "inapp"
    : /CriOS|EdgiOS|FxiOS|OPiOS|YaBrowser/.test(ua)
      ? "other"
      : "safari";
  return {
    platform: ios ? "ios" : /Android/i.test(ua) ? "android" : "other",
    browser,
  };
}

type InstallEvent = Event & { prompt: () => Promise<void> };

/** Bottom sheet mounted from page.tsx for browser (non-installed) users. */
export function InstallPrompt({ loggedIn = false }: { loggedIn?: boolean }) {
  const [mode, setMode] = useState<"ios" | "android" | null>(null);
  const [browser, setBrowser] = useState<Browser>("safari");
  const [deferred, setDeferred] = useState<InstallEvent | null>(null);
  const sheetRef = useRef<HTMLElement>(null);

  useEffect(() => {
    if (isStandalone()) return;
    try {
      const at = Number(localStorage.getItem(DISMISS_KEY) || 0);
      if (Date.now() - at < DISMISS_MS) return;
    } catch {}
    const d = detect();
    if (d.platform === "ios") {
      const timer = window.setTimeout(() => {
        setBrowser(d.browser);
        setMode("ios");
      }, 1200);
      return () => window.clearTimeout(timer);
    }
    if (d.platform !== "android") return;
    const onPrompt = (event: Event) => {
      event.preventDefault();
      setDeferred(event as InstallEvent);
      setMode("android");
    };
    window.addEventListener("beforeinstallprompt", onPrompt);
    // Android users should also see the APK download even when Chrome does
    // not offer the PWA install prompt (common inside in-app browsers).
    const timer = window.setTimeout(() => setMode("android"), 1400);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("beforeinstallprompt", onPrompt);
    };
  }, []);

  const close = useCallback(() => {
    try {
      localStorage.setItem(DISMISS_KEY, String(Date.now()));
    } catch {}
    setMode(null);
  }, []);
  useSheetDrag(sheetRef, close, !!mode);

  if (!mode) return null;

  return (
    <div className="install-sheet-backdrop" onClick={close}>
      <section
        ref={sheetRef}
        className="install-sheet"
        role="dialog"
        aria-modal="true"
        aria-label="Установите Tract"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="install-sheet-grip" aria-hidden="true" />
        <button className="install-close" onClick={close} aria-label="Закрыть">
          <X size={18} />
        </button>
        {mode === "ios" ? (
          <InstallGuide browser={browser} loggedIn={loggedIn} />
        ) : (
          <div className="install-guide">
            <InstallHeader />
            {deferred && (
              <button
                className="install-primary"
                onClick={async () => {
                  await deferred?.prompt();
                  setMode(null);
                }}
              >
                <Download size={18} /> Установить приложение
              </button>
            )}
            <Link
              className={"install-primary" + (deferred ? " install-secondary" : "")}
              href="/android"
              onClick={() => setMode(null)}
            >
              <Download size={18} /> Скачать APK для Android
            </Link>
            <p className="install-note">
              APK обновляется внутри приложения — магазин не нужен.
            </p>
          </div>
        )}
      </section>
    </div>
  );
}

function InstallHeader() {
  return (
    <header className="install-head">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={withBase("/icon-192-v4.png")} alt="" width={56} height={56} />
      <div>
        <h2>Установите Tract</h2>
        <p>Уведомления, полный экран и быстрый запуск с экрана «Домой».</p>
      </div>
    </header>
  );
}

export function InstallGuide({
  browser,
  loggedIn,
}: {
  browser?: Browser;
  loggedIn: boolean;
}) {
  const [kind, setKind] = useState<Browser>(browser ?? "safari");
  const [copied, setCopied] = useState(false);
  const [code, setCode] = useState("");
  const [codeError, setCodeError] = useState("");

  useEffect(() => {
    if (browser) return;
    const timer = window.setTimeout(() => setKind(detect().browser), 0);
    return () => window.clearTimeout(timer);
  }, [browser]);

  useEffect(() => {
    if (!loggedIn || kind === "inapp") return;
    let live = true;
    api<{ code: string }>("handoff-create")
      .then((r) => live && setCode(r.code))
      .catch(() => live && setCodeError("Не удалось получить код входа"));
    return () => {
      live = false;
    };
  }, [loggedIn, kind]);

  if (kind === "inapp")
    return (
      <div className="install-guide">
        <InstallHeader />
        <p className="install-note">
          Этот браузер встроен в другое приложение и не умеет устанавливать
          сайты. Откройте Tract в Safari:
        </p>
        <ol className="install-steps">
          <Step n={1} icon={<MoreHorizontal size={20} />}>
            Нажмите <b>•••</b> или <b>⋯</b> в углу экрана
          </Step>
          <Step n={2} icon={<Compass size={20} />}>
            Выберите <b>«Открыть в Safari»</b> или скопируйте ссылку и вставьте
            её в Safari
          </Step>
        </ol>
        <button
          className="install-primary"
          onClick={async () => {
            const url = window.location.origin + "/";
            try {
              await navigator.clipboard.writeText(url);
            } catch {
              window.prompt("Скопируйте ссылку", url);
            }
            setCopied(true);
          }}
        >
          {copied ? <Check size={18} /> : <Copy size={18} />}
          {copied ? "Ссылка скопирована" : "Скопировать ссылку"}
        </button>
      </div>
    );

  return (
    <div className="install-guide">
      <InstallHeader />
      <ol className="install-steps">
        <Step n={1} icon={<Share size={20} />}>
          {kind === "safari" ? (
            <>
              Нажмите <b>«Поделиться»</b> на панели внизу экрана
              <span className="install-hint">
                (вверху справа на iPad; если панели не видно — коснитесь
                адресной строки)
              </span>
            </>
          ) : (
            <>
              Нажмите <b>«Поделиться»</b> в адресной строке или в меню{" "}
              <b>⋯</b>
              <span className="install-hint">Нужна iOS 16.4 или новее</span>
            </>
          )}
        </Step>
        <Step n={2} icon={<SquarePlus size={20} />}>
          Прокрутите список и выберите <b>«На экран „Домой“»</b>
        </Step>
        <Step n={3} icon={<Check size={20} />}>
          Нажмите <b>«Добавить»</b> в правом верхнем углу
        </Step>
      </ol>
      {loggedIn && (
        <div className="install-code">
          <KeyRound size={18} />
          <div>
            <p>
              Откройте Tract с экрана «Домой», нажмите{" "}
              <b>«Войти с кодом из Safari»</b> и введите:
            </p>
            {code ? (
              <strong className="install-code-value">{code}</strong>
            ) : (
              <span className="install-hint">{codeError || "Получаем код…"}</span>
            )}
            {code && <span className="install-hint">Код действует 15 минут</span>}
          </div>
        </div>
      )}
    </div>
  );
}

function Step({
  n,
  icon,
  children,
}: {
  n: number;
  icon: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <li className="install-step">
      <span className="install-step-n">{n}</span>
      <span className="install-step-icon">{icon}</span>
      <span className="install-step-text">{children}</span>
    </li>
  );
}

/** Full-page variant for /ios — always shows the guide. */
export function InstallPage({ loggedIn }: { loggedIn: boolean }) {
  useEffect(() => markAppReady(), []);
  return (
    <main className="install-page">
      <section className="install-sheet install-sheet-static">
        <InstallGuide loggedIn={loggedIn} />
        <Link className="install-back" href="/">
          Открыть Tract
        </Link>
      </section>
    </main>
  );
}
