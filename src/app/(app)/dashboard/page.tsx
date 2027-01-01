import type { Metadata } from "next";
import { PageHeader } from "@/components/page-header";
import { getProfile } from "@/lib/auth";

export const metadata: Metadata = { title: "Dashboard · Invoice Generator" };

export default async function DashboardPage() {
  const profile = await getProfile();
  const name = profile.business_name || profile.full_name || "there";
  return (
    <PageHeader
      title={`Welcome, ${name}`}
      description="Your invoice summary will appear here."
    />
  );
}
