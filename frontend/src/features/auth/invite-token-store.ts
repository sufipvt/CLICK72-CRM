/**
 * Holds a pending invite token in memory only across the in-app redirect from `/accept-invite`
 * to `/login` and back, so it is never persisted in URLs, cookies, or browser storage.
 */
let pendingInviteToken: string | null = null;

export function setPendingInviteToken(token: string | null): void {
  pendingInviteToken = token?.trim() || null;
}

export function getPendingInviteToken(): string | null {
  return pendingInviteToken;
}

export function clearPendingInviteToken(): void {
  pendingInviteToken = null;
}
