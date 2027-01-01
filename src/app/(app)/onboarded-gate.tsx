import { redirect } from "next/navigation";
import { getProfile } from "@/lib/auth";

/** Renders children only for signed-in users who finished onboarding. */
export async function OnboardedGate({
  children,
}: {
  children: React.ReactNode;
}) {
  const profile = await getProfile();
  if (!profile.onboarded_at) {
    redirect("/onboarding");
  }
  return children;
}
