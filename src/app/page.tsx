import Link from "next/link";
import { Button } from "@/components/ui/button";

export default function Home() {
  return (
    <main className="flex flex-1 flex-col items-center justify-center gap-6 p-8 text-center">
      <h1 className="text-4xl font-semibold tracking-tight">
        Invoice Generator
      </h1>
      <p className="text-muted-foreground max-w-md">
        Create, track and download professional invoices. Built for freelancers.
      </p>
      <Button size="lg" asChild>
        <Link href="/login">Get started</Link>
      </Button>
    </main>
  );
}
