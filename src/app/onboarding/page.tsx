import type { Metadata } from "next";
import { Suspense } from "react";
import { redirect } from "next/navigation";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { getProfile } from "@/lib/auth";
import { OnboardingForm } from "./onboarding-form";

export const metadata: Metadata = {
  title: "Welcome · Invoice Generator",
  robots: { index: false, follow: false },
};

export default function OnboardingPage() {
  return (
    <main className="flex flex-1 items-center justify-center p-6">
      <Card className="w-full max-w-md">
        <CardHeader>
          <CardTitle>Welcome! Let&apos;s set up your invoices</CardTitle>
          <CardDescription>
            This appears on every invoice you send. You can add your logo,
            address and payment details later in Settings.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <Suspense fallback={<Skeleton className="h-56 w-full" />}>
            <OnboardingContent />
          </Suspense>
        </CardContent>
      </Card>
    </main>
  );
}

async function OnboardingContent() {
  const profile = await getProfile();
  if (profile.onboarded_at) {
    redirect("/dashboard");
  }
  return (
    <OnboardingForm
      defaults={{
        business_name: profile.business_name ?? "",
        full_name: profile.full_name ?? "",
        email: profile.email ?? "",
      }}
    />
  );
}
