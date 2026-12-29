import Messenger from "@/components/Messenger";
import { AuthScreen } from "@/components/AuthScreen";
import { UpdateBanner } from "@/components/UpdateBanner";
import { WhatsNew } from "@/components/WhatsNew";
import { InstallPrompt } from "@/components/InstallGuide";
import { appVersion, buildId } from "@/lib/build";
import { fetchSnapshot } from "@/lib/server";

export const dynamic = "force-dynamic";

export default async function Page({
  searchParams,
}: {
  searchParams: Promise<{ session?: string }>;
}) {
  const [snap, build, version] = await Promise.all([
    fetchSnapshot(),
    buildId(),
    appVersion(),
  ]);
  if (!snap) {
    const params = await searchParams;
    return (
      <>
        <UpdateBanner build={build} version={version} />
        <AuthScreen
          sessionExpired={params.session === "expired"}
          build={build}
        />
        <InstallPrompt />
      </>
    );
  }
  return (
    <>
      <UpdateBanner build={build} version={version} />
      <WhatsNew uid={snap.me.id} />
      <InstallPrompt loggedIn />
      <Messenger
        initial={snap}
        build={build}
        version={version}
      />
    </>
  );
}
