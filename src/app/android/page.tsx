import Link from "next/link";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { withBase } from "@/lib/base";
import { MarkReady } from "@/components/MarkReady";

export const dynamic = "force-dynamic";
export const metadata = { title: "Установка Tract на Android" };

type Manifest = {
  versionCode: number;
  versionName: string;
  url: string;
  sha256: string;
  notes?: string;
};

async function manifest(): Promise<Manifest | null> {
  try {
    const raw = await readFile(
      path.join(process.cwd(), "public", "android", "release.json"),
      "utf8",
    );
    return JSON.parse(raw) as Manifest;
  } catch {
    return null;
  }
}

function AndroidMark() {
  return (
    <span className="android-page-icon" aria-hidden="true">
      <svg viewBox="0 0 24 24" width="34" height="34" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
        <path d="M7 9h10a1 1 0 0 1 1 1v7a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2v-7a1 1 0 0 1 1-1Z" />
        <path d="M8 9a4 4 0 0 1 8 0" />
        <path d="m8.5 5.5-1-1.5M15.5 5.5l1-1.5" />
        <path d="M9 13v3M15 13v3" />
      </svg>
    </span>
  );
}

export default async function AndroidPage() {
  const info = await manifest();
  const apiUrl = info?.url || "";
  const fileName = apiUrl.split("/").pop() || "tract-2.apk";
  const downloadHref = withBase("/android/" + fileName);
  return (
    <main className="install-page">
      <MarkReady />
      <section className="install-sheet install-sheet-static android-page">
        <header className="install-head">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={withBase("/icon-192-v4.png")} alt="" width={56} height={56} />
          <div>
            <h2>Установите Tract на Android</h2>
            <p>
              Настоящее приложение с чатами, звонками и обновлением внутри
              приложения — без магазина приложений.
            </p>
          </div>
        </header>
        {info ? (
          <>
            <a className="install-primary android-download" href={downloadHref} download={fileName}>
              <DownloadIcon /> Скачать APK · {info.versionName}
            </a>
            <dl className="android-meta">
              <div>
                <dt>Версия</dt>
                <dd>{info.versionName} (код {info.versionCode})</dd>
              </div>
              <div>
                <dt>Файл</dt>
                <dd>{fileName}</dd>
              </div>
              {info.sha256 && (
                <div>
                  <dt>SHA-256</dt>
                  <dd className="android-sha">{info.sha256}</dd>
                </div>
              )}
            </dl>
            {info.notes && <p className="android-notes">{info.notes}</p>}
            <ol className="install-steps">
              <li className="install-step">
                <span className="install-step-n">1</span>
                <span className="install-step-text">
                  Скачайте APK и откройте файл в уведомлениях или в папке
                  «Загрузки».
                </span>
              </li>
              <li className="install-step">
                <span className="install-step-n">2</span>
                <span className="install-step-text">
                  Разрешите установку из этого источника, если Android попросит.
                </span>
              </li>
              <li className="install-step">
                <span className="install-step-n">3</span>
                <span className="install-step-text">
                  Войдите в свой аккаунт Tract. Новые версии приложение
                  предложит установить само.
                </span>
              </li>
            </ol>
          </>
        ) : (
          <p className="install-note">Сборка Android пока недоступна.</p>
        )}
        <Link className="install-back" href="/">
          Открыть Tract
        </Link>
      </section>
    </main>
  );
}

function DownloadIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M12 3v12" />
      <path d="m7 10 5 5 5-5" />
      <path d="M5 21h14" />
    </svg>
  );
}
