import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { Skeleton } from "@/components/ui/skeleton";
import { AppNav } from "@/components/app-nav";
import { UserMenu } from "@/components/user-menu";
import { OnboardedGate } from "./onboarded-gate";

export const metadata: Metadata = {
  robots: { index: false, follow: false },
};

export default function AppLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex flex-1 flex-col md:flex-row">
      {/* Static shell: prerendered, shows instantly */}
      <aside className="bg-muted/30 flex items-center justify-between gap-4 border-b p-3 md:w-60 md:flex-col md:items-stretch md:justify-start md:border-r md:border-b-0 md:p-4">
        <Link href="/dashboard" className="px-3 font-semibold">
          Invoice Generator
        </Link>
        <AppNav />
        <div className="md:mt-auto">
          <Suspense fallback={<Skeleton className="h-8 w-32" />}>
            <UserMenu />
          </Suspense>
        </div>
      </aside>

      <main className="flex-1 p-6 md:p-10">
        {/* Session-dependent content streams in behind this boundary */}
        <Suspense fallback={<PageSkeleton />}>
          <OnboardedGate>{children}</OnboardedGate>
        </Suspense>
      </main>
    </div>
  );
}

function PageSkeleton() {
  return (
    <div className="space-y-4">
      <Skeleton className="h-8 w-48" />
      <Skeleton className="h-32 w-full" />
    </div>
  );
}
