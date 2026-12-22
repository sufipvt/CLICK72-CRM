/**
 * Allows only relative in-app tenant paths starting with `/t/` (rejects full URLs and `//`).
 */
export function sanitizeNextPath(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed.startsWith("/t/")) return null;
  if (trimmed.startsWith("//") || trimmed.includes("://")) return null;
  return trimmed;
}

export function buildLoginRedirectUrl(currentPathname: string, currentSearch = ""): string {
  const candidate = sanitizeNextPath(`${currentPathname}${currentSearch}`);
  if (!candidate) return "/login";
  return `/login?next=${encodeURIComponent(candidate)}`;
}
