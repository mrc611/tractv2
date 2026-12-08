import { appVersion, buildId } from "@/lib/build";

export const dynamic = "force-dynamic";

export async function GET() {
  const [build, version] = await Promise.all([buildId(), appVersion()]);
  return Response.json(
    { build, version },
    { headers: { "Cache-Control": "no-store" } },
  );
}
