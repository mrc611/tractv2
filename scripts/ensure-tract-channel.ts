import "dotenv/config";
import { db } from "../src/db";
import { ensureTractChannel } from "../src/lib/channels";

async function main() {
  const id = await ensureTractChannel();
  console.log(
    id
      ? `Official Tract channel ready (${id}).`
      : "Official Tract channel skipped (no administrator account).",
  );
}

main()
  .catch((error) => {
    console.error("Failed to ensure the Tract channel:", error);
    process.exitCode = 1;
  })
  .finally(() => db.$client.end());
