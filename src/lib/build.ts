import { readFile } from "node:fs/promises";
import { join } from "node:path";

// The Next build id changes on every production build. It lets an already
// opened PWA notice that the server has a newer version and reload itself.
export async function buildId() {
  try {
    return (await readFile(join(process.cwd(), ".next", "BUILD_ID"), "utf8"))
      .trim();
  } catch {
    return "";
  }
}

export async function appVersion() {
  try {
    const pkg = JSON.parse(
      await readFile(join(process.cwd(), "package.json"), "utf8"),
    ) as { version?: string };
    return process.env.APP_VERSION || pkg.version || "1.0.0";
  } catch {
    return "1.0.0";
  }
}
