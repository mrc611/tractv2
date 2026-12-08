// Optional sub-path the app is served under (e.g. "/<secret>"), so it can live
// inside an ordinary-looking domain instead of a revealing subdomain.
// Inlined at build time from TRACT_BASE_PATH (see next.config.ts).
export const BASE_PATH = (process.env.NEXT_PUBLIC_BASE_PATH || "").replace(
  /\/+$/,
  "",
);

/** Prefix an absolute app path ("/api/tract") with the base path. */
export function withBase(path: string): string {
  if (!BASE_PATH || !path.startsWith("/") || path.startsWith("//")) return path;
  if (path === BASE_PATH || path.startsWith(BASE_PATH + "/")) return path;
  return BASE_PATH + path;
}
