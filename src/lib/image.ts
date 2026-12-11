// Photos straight from an iPhone are HEIC and often 3–8 MB, so they used to be
// rejected by the 4 MB limit or sent as an unknown file. Safari decodes HEIC
// natively, so re-encode every picture as a JPEG no larger than MAX_SIDE.

const MAX_SIDE = 2560;
const QUALITY = 0.85;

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

function ascii(bytes: Uint8Array, start: number, length: number) {
  return String.fromCharCode(...bytes.subarray(start, start + length));
}

function join(parts: Uint8Array[]): Uint8Array {
  const size = parts.reduce((total, part) => total + part.length, 0);
  const out = new Uint8Array(size);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

// ---------------------------------------------------------------------------
// Animated formats keep their pixel data untouched: metadata is removed from
// the container, so loops and frames survive. A picture re-encoded through a
// canvas would lose the animation, which is why these paths exist.

/** Drops GIF comment/plain-text/metadata extensions, keeps frames and loop. */
export function stripGifMetadata(input: Uint8Array): Uint8Array | null {
  if (input.length < 13) return null;
  const signature = ascii(input, 0, 6);
  if (signature !== "GIF87a" && signature !== "GIF89a") return null;
  const parts: Uint8Array[] = [input.subarray(0, 13)];
  let offset = 13;
  const packed = input[10];
  if (packed & 0x80) {
    const table = 3 * (1 << ((packed & 0x07) + 1));
    if (offset + table > input.length) return null;
    parts.push(input.subarray(offset, offset + table));
    offset += table;
  }
  const skipSubBlocks = (start: number) => {
    let at = start;
    while (at < input.length) {
      const size = input[at];
      at += 1 + size;
      if (size === 0) return at;
    }
    return -1;
  };
  while (offset < input.length) {
    const marker = input[offset];
    if (marker === 0x3b) {
      parts.push(input.subarray(offset, offset + 1)); // trailer
      return join(parts);
    }
    if (marker === 0x21) {
      if (offset + 2 >= input.length) return null;
      const label = input[offset + 1];
      const block = input[offset + 2];
      let keep = label === 0xf9; // graphic control: frame timing/transparency
      if (label === 0xff) {
        const name = ascii(input, offset + 3, Math.min(block, 11));
        // Looping animation lives in an application extension.
        keep = name.startsWith("NETSCAPE") || name.startsWith("ANIMEXTS");
      }
      const end = skipSubBlocks(offset + 2);
      if (end < 0) return null;
      if (keep) parts.push(input.subarray(offset, end));
      offset = end;
      continue;
    }
    if (marker === 0x2c) {
      if (offset + 10 > input.length) return null;
      const flags = input[offset + 9];
      let at = offset + 10;
      if (flags & 0x80) at += 3 * (1 << ((flags & 0x07) + 1));
      if (at >= input.length) return null;
      at += 1; // LZW minimum code size
      const end = skipSubBlocks(at);
      if (end < 0) return null;
      parts.push(input.subarray(offset, end));
      offset = end;
      continue;
    }
    return null;
  }
  return null;
}

/** Removes WebP EXIF/XMP chunks and their VP8X flags, keeps ANIM/ANMF frames. */
export function stripWebpMetadata(input: Uint8Array): Uint8Array | null {
  if (input.length < 12) return null;
  if (ascii(input, 0, 4) !== "RIFF" || ascii(input, 8, 4) !== "WEBP")
    return null;
  const view = new DataView(input.buffer, input.byteOffset, input.byteLength);
  const parts: Uint8Array[] = [];
  let offset = 12;
  while (offset + 8 <= input.length) {
    const fourcc = ascii(input, offset, 4);
    const size = view.getUint32(offset + 4, true);
    const end = offset + 8 + size + (size & 1);
    if (end > input.length) return null;
    if (fourcc !== "EXIF" && fourcc !== "XMP ") {
      const chunk = input.slice(offset, end);
      if (fourcc === "VP8X" && size >= 1) {
        chunk[8] &= ~0x0c; // clear the EXIF (0x08) and XMP (0x04) flags
      }
      parts.push(chunk);
    }
    offset = end;
  }
  if (offset !== input.length) return null;
  const body = join(parts);
  const out = new Uint8Array(12 + body.length);
  out.set(input.subarray(0, 12), 0);
  out.set(body, 12);
  new DataView(out.buffer).setUint32(4, 4 + body.length, true); // RIFF size
  return out;
}

export function hasPngChunk(input: Uint8Array, name: string) {
  if (input.length < 16) return false;
  const view = new DataView(input.buffer, input.byteOffset, input.byteLength);
  let offset = 8;
  while (offset + 8 <= input.length) {
    const size = view.getUint32(offset);
    const type = ascii(input, offset + 4, 4);
    if (type === name) return true;
    offset += 12 + size;
    if (type === "IEND") break;
  }
  return false;
}

/** Strips PNG text/EXIF chunks; used for APNG so its animation is kept. */
export function stripPngMetadata(input: Uint8Array): Uint8Array | null {
  if (input.length < 16 || input[0] !== 0x89 || ascii(input, 1, 3) !== "PNG")
    return null;
  const drop = new Set(["eXIf", "tEXt", "zTXt", "iTXt", "tIME"]);
  const view = new DataView(input.buffer, input.byteOffset, input.byteLength);
  const parts: Uint8Array[] = [input.subarray(0, 8)];
  let offset = 8;
  while (offset + 8 <= input.length) {
    const size = view.getUint32(offset);
    const type = ascii(input, offset + 4, 4);
    const end = offset + 12 + size;
    if (end > input.length) return null;
    if (!drop.has(type)) parts.push(input.subarray(offset, end));
    offset = end;
    if (type === "IEND") return join(parts);
  }
  return null;
}

/** Returns the sanitized animated image, or null for a still picture. */
function stripAnimatedMetadata(
  input: Uint8Array,
): { bytes: Uint8Array; mime: string } | null {
  const gif = stripGifMetadata(input);
  if (gif) return { bytes: gif, mime: "image/gif" };
  const webp = stripWebpMetadata(input);
  if (webp) return { bytes: webp, mime: "image/webp" };
  if (hasPngChunk(input, "acTL")) {
    const png = stripPngMetadata(input);
    if (png) return { bytes: png, mime: "image/png" };
  }
  return null;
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

/**
 * Draws a square crop of an already loaded picture as a 512 px JPEG. Redrawing
 * through a canvas is also what strips EXIF/XMP from the original file.
 */
export function avatarFromCrop(
  img: HTMLImageElement,
  crop: { x: number; y: number; size: number },
): string {
  // The source window has to keep the natural-pixel size the caller picked.
  // Clamping it to the 512 px output used to save a tiny corner of the chosen
  // area (phone photos are thousands of pixels wide), so the avatar looked
  // like an unrelated close-up after a crop taken on a phone.
  const x = Math.max(0, Math.min(crop.x, img.naturalWidth - 1));
  const y = Math.max(0, Math.min(crop.y, img.naturalHeight - 1));
  const size = Math.max(
    1,
    Math.min(crop.size, img.naturalWidth - x, img.naturalHeight - y),
  );
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = AVATAR_SIDE;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Не удалось обработать изображение");
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, AVATAR_SIDE, AVATAR_SIDE);
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(img, x, y, size, size, 0, 0, AVATAR_SIDE, AVATAR_SIDE);
  const data = canvas.toDataURL("image/jpeg", AVATAR_QUALITY);
  canvas.width = canvas.height = 0; // free iOS canvas memory at once
  return data;
}

/**
 * Returns a metadata-free picture ready to send. Animated GIF/WebP/APNG keep
 * their frames and only lose container metadata; everything else is redrawn
 * through a canvas, which drops EXIF/XMP/IPTC including GPS coordinates.
 */
export async function preparePhoto(file: File): Promise<{ blob: Blob; name: string }> {
  const type = file.type.toLowerCase();
  const maybeAnimated =
    type === "image/gif" ||
    type === "image/webp" ||
    type === "image/png" ||
    /\.(gif|webp|png)$/i.test(file.name);
  if (maybeAnimated) {
    const bytes = new Uint8Array(await file.arrayBuffer());
    const clean = stripAnimatedMetadata(bytes);
    if (clean) {
      const copy = clean.bytes.slice();
      return {
        blob: new Blob([copy.buffer as ArrayBuffer], { type: clean.mime }),
        name: file.name,
      };
    }
  }
  const img = await load(file);
  const w = img.naturalWidth,
    h = img.naturalHeight;
  if (!w || !h) throw new Error("Не удалось открыть изображение");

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
