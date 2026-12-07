import Messenger from "@/components/Messenger";
import { AuthScreen } from "@/components/AuthScreen";
import { buildId } from "@/lib/build";
import { currentUser, snapshot } from "@/lib/server";

export const dynamic = "force-dynamic";

export default async function Page({
  searchParams,
}: {
  searchParams: Promise<{ session?: string }>;
}) {
  const account = await currentUser();
  if (!account) {
    const params = await searchParams;
    return (
      <AuthScreen
        registrationEnabled={process.env.ALLOW_REGISTRATION !== "false"}
        sessionExpired={params.session === "expired"}
        build={await buildId()}
      />
    );
  }
  return (
    <Messenger initial={await snapshot(account)} build={await buildId()} />
  );
}
