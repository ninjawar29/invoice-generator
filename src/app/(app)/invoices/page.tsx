import type { Metadata } from "next";
import { PageHeader } from "@/components/page-header";

export const metadata: Metadata = { title: "Invoices · Invoice Generator" };

export default function InvoicesPage() {
  return (
    <PageHeader
      title="Invoices"
      description="Create and track your invoices."
    />
  );
}
