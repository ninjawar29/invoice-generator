/**
 * Only allow same-origin relative paths as post-login destinations, so a
 * crafted `?next=` can't send users to another site (open redirect).
 */
export function safeNextPath(
  next: string | null | undefined,
  fallback = "/dashboard",
) {
  if (
    !next ||
    !next.startsWith("/") ||
    next.startsWith("//") ||
    next.startsWith("/\\")
  ) {
    return fallback;
  }
  return next;
}
