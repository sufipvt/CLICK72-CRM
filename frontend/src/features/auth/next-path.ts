/**
 * Allows only relative in-app tenant paths starting with `/t/` or the exact `/accept-invite` path
 * (rejects full URLs and `//`).
 */
export function sanitizeNextPath(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (trimmed.startsWith("//") || trimmed.includes("://")) return null;
  if (trimmed === "/accept-invite") return trimmed;
  if (trimmed.startsWith("/t/")) return trimmed;
  return null;
}

export function buildLoginRedirectUrl(currentPathname: string, currentSearch = ""): string {
  const candidate = sanitizeNextPath(`${currentPathname}${currentSearch}`);
  if (!candidate) return "/login";
  return `/login?next=${encodeURIComponent(candidate)}`;
}
