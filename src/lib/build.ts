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
