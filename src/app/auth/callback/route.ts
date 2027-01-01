import { NextResponse, type NextRequest } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { safeNextPath } from "@/lib/safe-redirect";

/**
 * Landing point for Google OAuth and email magic links (PKCE flow):
 * exchanges the one-time code for a session cookie, then routes the user.
 */
export async function GET(request: NextRequest) {
  const { searchParams, origin } = request.nextUrl;
  const code = searchParams.get("code");
  const next = safeNextPath(searchParams.get("next"));

  if (code) {
    const supabase = await createClient();
    const { data, error } = await supabase.auth.exchangeCodeForSession(code);
    if (!error && data.user) {
      const { data: profile } = await supabase
        .from("profiles")
        .select("onboarded_at")
        .eq("id", data.user.id)
        .single();
      const destination = profile?.onboarded_at ? next : "/onboarding";
      return NextResponse.redirect(new URL(destination, origin));
    }
    console.error("auth callback: code exchange failed", error?.message);
  }

  return NextResponse.redirect(new URL("/login?error=auth", origin));
}
