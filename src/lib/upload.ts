import { withBase } from "./base";

/** Maximum attachment size: 4 GiB (4 * 1024^3 bytes). */
export const MAX_UPLOAD_BYTES = 4 * 1024 * 1024 * 1024;

export type UploadResult = {
  id: string;
  /** Server pointer without the app base path: /api/media/<messageId>. */
  url: string;
  size: number;
  sha256: string;
  fileName: string;
  mime: string;
  kind: "photo" | "video" | "audio" | "file";
};

export function formatBytes(bytes: number): string {
  const n = Math.max(0, Number(bytes) || 0);
  if (n < 1024) return `${Math.round(n)} Б`;
  const units = ["КБ", "МБ", "ГБ"];
  let value = n / 1024;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  const digits = value >= 100 ? 0 : value >= 10 ? 1 : 2;
  return `${value.toFixed(digits).replace(/\.0+$/, "").replace(/(\.\d*?)0+$/, "$1")} ${units[unit]}`;
}

function errorMessage(raw: string, fallback: string) {
  try {
    const parsed = JSON.parse(raw) as { error?: unknown };
    if (typeof parsed.error === "string" && parsed.error) return parsed.error;
  } catch {
    /* Text/HTML from a proxy: use the generic message. */
  }
  return fallback;
}

async function initUpload(
  id: string,
  chatId: string,
  fileName: string,
  mime: string,
  size: number,
): Promise<{ chunkSize: number }> {
  const response = await fetch(withBase("/api/files/init"), {
    method: "POST",
    credentials: "same-origin",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ id, chatId, fileName, mime, size }),
    cache: "no-store",
  });
  const raw = await response.text();
  if (!response.ok) {
    const error = new Error(
      errorMessage(raw, "Не удалось начать загрузку файла"),
    ) as Error & { status?: number };
    error.status = response.status;
    throw error;
  }
  const data = JSON.parse(raw) as { chunkSize?: number };
  return { chunkSize: Math.max(256 * 1024, data.chunkSize || 8 * 1024 * 1024) };
}

function sendChunk(
  url: string,
  chunk: Blob,
  signal: AbortSignal | undefined,
  onProgress: (loaded: number) => void,
): Promise<void> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("PUT", url, true);
    xhr.withCredentials = true;
    xhr.setRequestHeader("Content-Type", "application/octet-stream");
    const abort = () => xhr.abort();
    const cleanup = () => signal?.removeEventListener("abort", abort);
    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable) onProgress(event.loaded);
    };
    xhr.onload = () => {
      cleanup();
      if (xhr.status >= 200 && xhr.status < 300) resolve();
      else
        reject(
          new Error(
            errorMessage(xhr.responseText, "Не удалось загрузить фрагмент"),
          ),
        );
    };
    xhr.onerror = () => {
      cleanup();
      reject(new Error("Сеть недоступна во время загрузки"));
    };
    xhr.onabort = () => {
      cleanup();
      reject(new DOMException("Загрузка отменена", "AbortError"));
    };
    xhr.ontimeout = () => {
      cleanup();
      reject(new Error("Сервер не ответил вовремя"));
    };
    if (signal) {
      if (signal.aborted) {
        reject(new DOMException("Загрузка отменена", "AbortError"));
        return;
      }
      signal.addEventListener("abort", abort, { once: true });
    }
    xhr.send(chunk);
  });
}

async function cancelUpload(id: string) {
  try {
    await fetch(withBase(`/api/files/${encodeURIComponent(id)}`), {
      method: "DELETE",
      credentials: "same-origin",
      keepalive: true,
    });
  } catch {
    /* Best-effort cleanup of the temporary upload. */
  }
}

/**
 * Streams a file to the Go API in 8 MB chunks so a 4 GB attachment never
 * lands in memory or in a single proxy request. Re-sent chunks are
 * idempotent on the server (it truncates to the offset first).
 */
export async function uploadChatFile({
  id,
  chatId,
  file,
  fileName,
  mime,
  onProgress,
  signal,
}: {
  id: string;
  chatId: string;
  file: Blob;
  fileName: string;
  mime: string;
  onProgress?: (progress: number) => void;
  signal?: AbortSignal;
}): Promise<UploadResult> {
  if (file.size > MAX_UPLOAD_BYTES) {
    throw new Error("Размер файла не должен превышать 4 ГБ");
  }
  if (file.size <= 0) throw new Error("Файл пустой");
  let chunkSize = 8 * 1024 * 1024;
  let initialized = false;
  const started = await initUpload(id, chatId, fileName, mime, file.size);
  initialized = true;
  chunkSize = started.chunkSize;
  onProgress?.(0);
  let offset = 0;
  try {
    while (offset < file.size) {
      if (signal?.aborted) throw new DOMException("Загрузка отменена", "AbortError");
      const end = Math.min(file.size, offset + chunkSize);
      const chunk = file.slice(offset, end);
      const url = withBase(
        `/api/files/${encodeURIComponent(id)}?offset=${offset}`,
      );
      let attempt = 0;
      for (;;) {
        try {
          await sendChunk(url, chunk, signal, (loaded) => {
            onProgress?.(Math.min(1, (offset + loaded) / file.size));
          });
          break;
        } catch (e) {
          if ((e as Error).name === "AbortError") throw e;
          attempt += 1;
          if (attempt >= 4) throw e;
          await new Promise((resolve) => setTimeout(resolve, 400 * attempt));
        }
      }
      offset = end;
      onProgress?.(Math.min(1, offset / file.size));
    }
    const response = await fetch(
      withBase(`/api/files/${encodeURIComponent(id)}/complete`),
      {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: "{}",
        cache: "no-store",
      },
    );
    const raw = await response.text();
    if (!response.ok) {
      throw new Error(errorMessage(raw, "Не удалось сохранить файл"));
    }
    return JSON.parse(raw) as UploadResult;
  } catch (e) {
    if (initialized) void cancelUpload(id);
    throw e;
  }
}
