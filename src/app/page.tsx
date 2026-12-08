import Messenger from "@/components/Messenger";
import { AuthScreen } from "@/components/AuthScreen";
import { UpdateBanner } from "@/components/UpdateBanner";
import { WhatsNew } from "@/components/WhatsNew";
import { InstallPrompt } from "@/components/InstallGuide";
import { appVersion, buildId } from "@/lib/build";
import { currentUser, snapshot } from "@/lib/server";

export const dynamic = "force-dynamic";

export default async function Page({
  searchParams,
}: {
  searchParams: Promise<{ session?: string }>;
}) {
  const [account, build, version] = await Promise.all([
    currentUser(),
    buildId(),
    appVersion(),
  ]);
  if (!account) {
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
      <WhatsNew />
      <InstallPrompt loggedIn />
      <Messenger
        initial={await snapshot(account)}
        build={build}
        version={version}
      />
    </>
  );
}
