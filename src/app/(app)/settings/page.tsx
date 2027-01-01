import type { Metadata } from "next";
import { PageHeader } from "@/components/page-header";

export const metadata: Metadata = { title: "Settings · Invoice Generator" };

export default function SettingsPage() {
  return (
    <PageHeader
      title="Settings"
      description="Your business details, logo and invoice defaults."
    />
  );
}
