import { MutationCache, QueryCache, QueryClient } from "@tanstack/react-query";
import { buildAdminLoginRedirectUrl } from "@/features/auth/next-path";
import { ApiHttpError } from "@/lib/api-error";

let sessionWasActive = false;
let intentionalLogout = false;
let sessionEndedNotice = false;
let sessionEndedListener: ((loginUrl: string) => void) | null = null;

export function markPlatformSessionActive(): void {
  sessionWasActive = true;
  intentionalLogout = false;
  sessionEndedNotice = false;
}

export function markPlatformSessionInactive(options?: { intentional?: boolean }): void {
  sessionWasActive = false;
  if (options?.intentional) {
    intentionalLogout = true;
    sessionEndedNotice = false;
  }
}

export function hasPlatformSessionEndedNotice(): boolean {
  return sessionEndedNotice;
}

export function isPlatformIntentionalLogout(): boolean {
  return intentionalLogout;
}

export function clearPlatformIntentionalLogout(): void {
  intentionalLogout = false;
}

export function registerPlatformSessionEndedHandler(listener: (loginUrl: string) => void): () => void {
  sessionEndedListener = listener;
  return () => {
    if (sessionEndedListener === listener) {
      sessionEndedListener = null;
    }
  };
}

function handleGlobalPlatformError(error: unknown, skipGlobalAuthError?: boolean): void {
  if (!(error instanceof ApiHttpError)) return;
  if (skipGlobalAuthError) return;
  if (error.status !== 401 || error.parsed.code !== "UNAUTHENTICATED") return;
  if (!sessionWasActive) return;

  sessionWasActive = false;
  sessionEndedNotice = true;
  queryClient.clear();

  const loginUrl = buildAdminLoginRedirectUrl(window.location.pathname, window.location.search);
  sessionEndedListener?.(loginUrl);
}

function extractStatus(error: unknown): number | undefined {
  if (typeof error === "object" && error !== null && "status" in error) {
    const status = (error as { status?: unknown }).status;
    if (typeof status === "number") {
      return status;
    }
  }
  return undefined;
}

function shouldRetryRequest(failureCount: number, error: unknown): boolean {
  const status = extractStatus(error);
  if (status !== undefined && status >= 400 && status < 500) {
    return false;
  }
  return failureCount < 2;
}

export const queryClient = new QueryClient({
  queryCache: new QueryCache({
    onError: (error, query) => {
      handleGlobalPlatformError(error, query.meta?.skipGlobalAuthError === true);
    },
  }),
  mutationCache: new MutationCache({
    onError: (error, _variables, _context, mutation) => {
      handleGlobalPlatformError(error, mutation.meta?.skipGlobalAuthError === true);
    },
  }),
  defaultOptions: {
    queries: {
      retry: shouldRetryRequest,
      // Never refetch in the background or on window focus: idle staff sessions must expire naturally after 30 minutes.
      refetchOnWindowFocus: false,
    },
    mutations: {
      retry: false,
    },
  },
});
