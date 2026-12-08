import { currentUser } from "@/lib/server";
import { InstallPage } from "@/components/InstallGuide";

export const dynamic = "force-dynamic";
export const metadata = { title: "Установка Tract на iPhone" };

export default async function IosPage() {
  const account = await currentUser();
  return <InstallPage loggedIn={Boolean(account)} />;
}
