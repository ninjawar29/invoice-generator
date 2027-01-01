import type { Metadata } from "next";
import { PageHeader } from "@/components/page-header";

export const metadata: Metadata = { title: "Clients · Invoice Generator" };

export default function ClientsPage() {
  return (
    <PageHeader
      title="Clients"
      description="Manage the people and companies you bill."
    />
  );
}
