"use client";

import { useState } from "react";
import { useSearchParams } from "next/navigation";
import { Loader2Icon, MailCheckIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Field, FieldError, FieldLabel } from "@/components/ui/field";
import { createClient } from "@/lib/supabase/client";
import { safeNextPath } from "@/lib/safe-redirect";

const ERROR_MESSAGES: Record<string, string> = {
  auth: "That sign-in link is invalid or has expired. Please try again.",
};

function callbackUrl(next: string) {
  const url = new URL("/auth/callback", window.location.origin);
  url.searchParams.set("next", next);
  return url.toString();
}

export function LoginForm() {
  const searchParams = useSearchParams();
  const next = safeNextPath(searchParams.get("next"));
  const initialError = ERROR_MESSAGES[searchParams.get("error") ?? ""] ?? null;

  const [email, setEmail] = useState("");
  const [pending, setPending] = useState<"google" | "email" | null>(null);
  const [error, setError] = useState<string | null>(initialError);
  const [sentTo, setSentTo] = useState<string | null>(null);

  async function signInWithGoogle() {
    setPending("google");
    setError(null);
    const { error } = await createClient().auth.signInWithOAuth({
      provider: "google",
      options: { redirectTo: callbackUrl(next) },
    });
    // On success the browser navigates away to Google.
    if (error) {
      setError(error.message);
      setPending(null);
    }
  }

  async function sendMagicLink(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    setPending("email");
    setError(null);
    const { error } = await createClient().auth.signInWithOtp({
      email: email.trim(),
      options: { emailRedirectTo: callbackUrl(next) },
    });
    setPending(null);
    if (error) {
      setError(
        error.status === 429
          ? "Too many emails sent. Please wait a few minutes and try again."
          : error.message,
      );
      return;
    }
    setSentTo(email.trim());
  }

  if (sentTo) {
    return (
      <div className="space-y-4 text-center">
        <MailCheckIcon className="text-muted-foreground mx-auto size-10" />
        <div className="space-y-1">
          <p className="font-medium">Check your email</p>
          <p className="text-muted-foreground text-sm">
            We sent a sign-in link to <strong>{sentTo}</strong>. Open it in this
            browser to continue.
          </p>
        </div>
        <Button variant="ghost" size="sm" onClick={() => setSentTo(null)}>
          Use a different email
        </Button>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <Button
        type="button"
        variant="outline"
        className="w-full"
        onClick={signInWithGoogle}
        disabled={pending !== null}
      >
        {pending === "google" && <Loader2Icon className="animate-spin" />}
        Continue with Google
      </Button>

      <div className="text-muted-foreground flex items-center gap-3 text-xs uppercase">
        <span className="bg-border h-px flex-1" />
        or
        <span className="bg-border h-px flex-1" />
      </div>

      <form onSubmit={sendMagicLink} className="space-y-4">
        <Field>
          <FieldLabel htmlFor="email">Email</FieldLabel>
          <Input
            id="email"
            type="email"
            autoComplete="email"
            placeholder="you@example.com"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />
        </Field>
        {error && <FieldError>{error}</FieldError>}
        <Button type="submit" className="w-full" disabled={pending !== null}>
          {pending === "email" && <Loader2Icon className="animate-spin" />}
          Email me a sign-in link
        </Button>
      </form>
    </div>
  );
}
