import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import type { Database } from "@/lib/database.types";

/** Routes reachable without signing in. Everything else requires a session. */
function isPublicPath(pathname: string) {
  return (
    pathname === "/" ||
    pathname === "/login" ||
    pathname.startsWith("/auth/") ||
    pathname === "/robots.txt" ||
    pathname === "/sitemap.xml"
  );
}

/**
 * Refreshes the Supabase session cookie on every request and does an
 * optimistic redirect for signed-out users. This is NOT the security
 * boundary: pages, actions and route handlers re-check via lib/auth.ts,
 * and the database enforces RLS.
 */
export async function updateSession(request: NextRequest) {
  let supabaseResponse = NextResponse.next({ request });

  const supabase = createServerClient<Database>(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
    {
      cookies: {
        getAll() {
          return request.cookies.getAll();
        },
        setAll(cookiesToSet, headers) {
          cookiesToSet.forEach(({ name, value }) =>
            request.cookies.set(name, value),
          );
          supabaseResponse = NextResponse.next({ request });
          cookiesToSet.forEach(({ name, value, options }) =>
            supabaseResponse.cookies.set(name, value, options),
          );
          Object.entries(headers).forEach(([key, value]) =>
            supabaseResponse.headers.set(key, value),
          );
        },
      },
    },
  );

  // IMPORTANT: no code between createServerClient and getClaims(), and keep
  // this call — it is what refreshes the session. Removing it causes random
  // sign-outs.
  const { data } = await supabase.auth.getClaims();
  const signedIn = Boolean(data?.claims);
  const { pathname, search } = request.nextUrl;

  let redirectTo: URL | null = null;
  if (!signedIn && !isPublicPath(pathname)) {
    redirectTo = new URL("/login", request.url);
    redirectTo.searchParams.set("next", pathname + search);
  } else if (signedIn && pathname === "/login") {
    redirectTo = new URL("/dashboard", request.url);
  }

  if (redirectTo) {
    // Carry over any refreshed auth cookies and no-cache headers.
    const response = NextResponse.redirect(redirectTo);
    supabaseResponse.cookies
      .getAll()
      .forEach((cookie) => response.cookies.set(cookie));
    for (const key of ["cache-control", "expires", "pragma"]) {
      const value = supabaseResponse.headers.get(key);
      if (value) response.headers.set(key, value);
    }
    return response;
  }

  // IMPORTANT: return supabaseResponse as-is so the cookies stay in sync.
  return supabaseResponse;
}
