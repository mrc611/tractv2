// Photos straight from an iPhone are HEIC and often 3–8 MB, so they used to be
// rejected by the 4 MB limit or sent as an unknown file. Safari decodes HEIC
// natively, so re-encode every picture as a JPEG no larger than MAX_SIDE.

const MAX_SIDE = 2560;
const QUALITY = 0.85;
const PASSTHROUGH = /^image\/(gif|webp)$/; // keep animation / already small

export function isImage(file: File) {
  return (
    file.type.startsWith("image/") || /\.(heic|heif)$/i.test(file.name)
  );
}

function load(file: File): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.decoding = "async";
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("Не удалось открыть изображение"));
    };
    img.src = url;
  });
}

// Profile photos are shown at ~100 px, so a square 512 px JPEG keeps the
// snapshot small while staying sharp on a retina screen.
const AVATAR_SIDE = 512;
const AVATAR_QUALITY = 0.86;

/** Centre-crops a picture to a square and returns it as a JPEG data URL. */
export async function prepareAvatar(file: File): Promise<string> {
  const img = await load(file);
  const side = Math.min(img.naturalWidth, img.naturalHeight);
  if (!side) throw new Error("Не удалось открыть изображение");
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = Math.min(AVATAR_SIDE, side);
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Не удалось обработать изображение");
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(
    img,
    (img.naturalWidth - side) / 2,
    (img.naturalHeight - side) / 2,
    side,
    side,
    0,
    0,
    canvas.width,
    canvas.height,
  );
  const data = canvas.toDataURL("image/jpeg", AVATAR_QUALITY);
  canvas.width = canvas.height = 0; // free iOS canvas memory at once
  return data;
}

/** Returns a JPEG (or the original GIF/WebP/small PNG/JPEG) ready to send. */
export async function preparePhoto(file: File): Promise<{ blob: Blob; name: string }> {
  if (PASSTHROUGH.test(file.type))
    return { blob: file, name: file.name };
  const img = await load(file);
  const w = img.naturalWidth,
    h = img.naturalHeight;
  if (!w || !h) throw new Error("Не удалось открыть изображение");
  const small =
    /^image\/(png|jpeg)$/.test(file.type) &&
    Math.max(w, h) <= MAX_SIDE &&
    file.size <= 1.5 * 1024 * 1024;
  if (small) return { blob: file, name: file.name };

  const scale = Math.min(1, MAX_SIDE / Math.max(w, h));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(w * scale);
  canvas.height = Math.round(h * scale);
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Не удалось обработать изображение");
  // JPEG has no alpha; paint transparent PNGs onto white, not black.
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
  const blob = await new Promise<Blob | null>((resolve) =>
    canvas.toBlob(resolve, "image/jpeg", QUALITY),
  );
  canvas.width = canvas.height = 0; // free iOS canvas memory at once
  if (!blob) throw new Error("Не удалось обработать изображение");
  return { blob, name: file.name.replace(/\.[^.]+$/, "") + ".jpg" };
}
