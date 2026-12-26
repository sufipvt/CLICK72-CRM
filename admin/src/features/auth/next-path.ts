/**
 * Allows only relative in-app admin paths starting with `/` (rejects `//`, external URLs, and `/login`).
 */
export function sanitizeAdminNextPath(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed.startsWith("/")) return null;
  if (trimmed.startsWith("//") || trimmed.includes("://")) return null;
  if (trimmed === "/" || trimmed.startsWith("/login")) return null;
  return trimmed;
}

export function buildAdminLoginRedirectUrl(currentPathname: string, currentSearch = ""): string {
  const candidate = sanitizeAdminNextPath(`${currentPathname}${currentSearch}`);
  if (!candidate) return "/login";
  return `/login?next=${encodeURIComponent(candidate)}`;
}
