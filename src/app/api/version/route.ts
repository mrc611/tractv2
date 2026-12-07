import { buildId } from "@/lib/build";

export const dynamic = "force-dynamic";

export async function GET() {
  return Response.json(
    { build: await buildId() },
    { headers: { "Cache-Control": "no-store" } },
  );
}
