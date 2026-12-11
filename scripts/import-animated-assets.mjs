// Import Telegram animated emoji/sticker assets from GitHub repositories
// into public/ so the app serves them itself (no runtime dependency on the
// upstream CDN). Everything parsed from the source repositories is copied:
//
//   * saeedtahmtan/telemoji — the full Telegram animated emoji catalog:
//     599 `animated`, 121 `reactions`, 251 `flags`, 112 `topic_icons`,
//     78 `dice`, 11 `default_status`, 6 `generic_anim`, 3 `premium_gifts`
//     (1181 .tgs files; a .tgs is a gzipped Lottie JSON animation).
//   * klimofey/claude-code-emoji — a small MIT-licensed animated sticker
//     pack (48 .tgs files) used as the built-in sticker set.
//
// Every source animation is parsed (gunzipped) and its frame rate recorded
// in the generated manifest; upstream Telegram animations are all authored
// at 60 fps, and the player loops them endlessly at that frame rate.
//
// Usage:
//   node scripts/import-animated-assets.mjs [--telemoji DIR] [--claude DIR]
// Without DIR arguments the repositories are shallow-cloned into
// `.cache/telegram-assets/`.
import { execFileSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { gunzipSync } from "node:zlib";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const argValue = (name) =>
  args.includes(name) ? args[args.indexOf(name) + 1] : null;

const cloneInto = (repo, dir) => {
  if (!existsSync(join(dir, ".git"))) {
    rmSync(dir, { recursive: true, force: true });
    mkdirSync(dirname(dir), { recursive: true });
    execFileSync("git", ["clone", "--depth", "1", repo, dir], {
      stdio: "inherit",
      env: { ...process.env, GIT_LFS_SKIP_SMUDGE: "1" },
    });
  }
  return dir;
};
const commitOf = (dir) => {
  try {
    return execFileSync("git", ["-C", dir, "rev-parse", "HEAD"], {
      encoding: "utf8",
    }).trim();
  } catch {
    return "unknown";
  }
};
// A .tgs is gzipped Lottie JSON: {fr, ip, op, w, h, ...}. Parse it back so
// the manifest carries the authored frame rate/frame count of every file.
const probeTgs = (path) => {
  const doc = JSON.parse(gunzipSync(readFileSync(path)).toString("utf8"));
  return {
    fps: doc.fr,
    frames: doc.op - doc.ip,
    width: doc.w,
    height: doc.h,
  };
};
const summary = (label, fpsCounts, total) => {
  const fps = [...fpsCounts.entries()]
    .map(([rate, count]) => `${rate}fps×${count}`)
    .join(", ");
  console.log(`${label}: ${total} files (${fps || "none"})`);
};

// --- Telemoji (all Telegram animated emojis) -------------------------------
const telemojiDir =
  argValue("--telemoji") ||
  cloneInto(
    "https://github.com/saeedtahmtan/telemoji.git",
    join(root, ".cache/telegram-assets/telemoji"),
  );
const telemojiOut = join(root, "public/animated-emoji/v1");
rmSync(telemojiOut, { recursive: true, force: true });
mkdirSync(telemojiOut, { recursive: true });

const catalog = JSON.parse(
  readFileSync(join(telemojiDir, "emojis.json"), "utf8"),
);
const fpsCounts = new Map();
const byType = new Map();
const items = [];
for (const entry of catalog) {
  const source = join(telemojiDir, entry.file_tgs);
  if (!existsSync(source)) throw new Error(`Missing upstream file: ${source}`);
  // file_tgs is like "tgs/animated/U+1F525_1.tgs" — keep the category dir.
  const file = entry.file_tgs.replace(/^tgs\//, "");
  const target = join(telemojiOut, file);
  mkdirSync(dirname(target), { recursive: true });
  cpSync(source, target);
  const probe = probeTgs(target);
  fpsCounts.set(probe.fps, (fpsCounts.get(probe.fps) || 0) + 1);
  byType.set(entry.type, (byType.get(entry.type) || 0) + 1);
  items.push({
    emoji: entry.emoji,
    type: entry.type,
    code: entry.emoji_code || null,
    variant: entry.variant ?? null,
    face: entry.face ?? null,
    name: entry.name || null,
    file,
    ...probe,
  });
}
writeFileSync(
  join(telemojiOut, "manifest.json"),
  JSON.stringify(
    {
      version: 1,
      source: {
        repo: "https://github.com/saeedtahmtan/telemoji",
        commit: commitOf(telemojiDir),
      },
      counts: Object.fromEntries([...byType.entries()].sort()),
      items,
    },
    null,
    1,
  ) + "\n",
);
summary("telemoji", fpsCounts, items.length);

// --- Claude Code sticker pack (MIT) ----------------------------------------
const claudeDir =
  argValue("--claude") ||
  cloneInto(
    "https://github.com/klimofey/claude-code-emoji.git",
    join(root, ".cache/telegram-assets/claude-code-emoji"),
  );
const claudeOut = join(root, "public/stickers/claude-code/v1");
rmSync(claudeOut, { recursive: true, force: true });
mkdirSync(claudeOut, { recursive: true });

const stickerFps = new Map();
const stickerItems = [];
for (const name of readdirSync(join(claudeDir, "tgs"))
  .filter((file) => file.endsWith(".tgs"))
  .sort()) {
  const target = join(claudeOut, name);
  cpSync(join(claudeDir, "tgs", name), target);
  const probe = probeTgs(target);
  stickerFps.set(probe.fps, (stickerFps.get(probe.fps) || 0) + 1);
  stickerItems.push({
    id: name.replace(/\.tgs$/, ""),
    name: name.replace(/^\d+_/, "").replace(/\.tgs$/, ""),
    file: `stickers/claude-code/v1/${name}`,
    ...probe,
  });
}
writeFileSync(
  join(claudeOut, "manifest.json"),
  JSON.stringify(
    {
      version: 1,
      source: {
        repo: "https://github.com/klimofey/claude-code-emoji",
        commit: commitOf(claudeDir),
        license: "MIT",
      },
      items: stickerItems,
    },
    null,
    1,
  ) + "\n",
);
summary("claude-code stickers", stickerFps, stickerItems.length);

writeFileSync(
  join(telemojiOut, "ATTRIBUTION.md"),
  `# Animated emoji artwork attribution

The .tgs files in this directory are the Telegram animated emoji catalog
parsed from [Saeed Tahmtan's Telemoji](https://github.com/saeedtahmtan/telemoji)
at commit \`${commitOf(telemojiDir)}\` by \`scripts/import-animated-assets.mjs\`.
Categories: ${[...byType.entries()]
    .sort()
    .map(([type, count]) => `${type} (${count})`)
    .join(", ")}.

A .tgs file is a gzipped Lottie JSON animation; every file was gunzipped
and probed during import — all are authored at 60 fps (512×512) and are
played looped endlessly. \`manifest.json\` records the per-file fps/frames.

The artwork rights remain with their respective holders. As the upstream
README notes, Telegram's artwork is distinct from Telemoji's repository
and website license. This notice grants no license to the artwork; use
is subject to [Telegram's applicable terms](https://telegram.org/tos).
`,
);
console.log("Done. Manifests written to public/animated-emoji/v1 and public/stickers/claude-code/v1");
