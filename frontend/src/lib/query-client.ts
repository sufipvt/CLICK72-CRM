import { MutationCache, QueryCache, QueryClient } from "@tanstack/react-query";
import { buildLoginRedirectUrl } from "@/features/auth/next-path";
import { ApiHttpError } from "@/lib/api-error";

let sessionWasActive = false;
let intentionalLogout = false;
let sessionEndedListener: ((loginUrl: string) => void) | null = null;

export function markSessionActive(): void {
  sessionWasActive = true;
  intentionalLogout = false;
}

export function markSessionInactive(options?: { intentional?: boolean }): void {
  sessionWasActive = false;
  if (options?.intentional) {
    intentionalLogout = true;
  }
}

export function isIntentionalLogout(): boolean {
  return intentionalLogout;
}

export function clearIntentionalLogout(): void {
  intentionalLogout = false;
}

export function registerSessionEndedHandler(listener: (loginUrl: string) => void): () => void {
  sessionEndedListener = listener;
  return () => {
    if (sessionEndedListener === listener) {
      sessionEndedListener = null;
    }
  };
}

function handleGlobalAuthError(error: unknown, skipGlobalAuthError?: boolean): void {
  if (skipGlobalAuthError) return;
  if (!(error instanceof ApiHttpError)) return;
  if (error.status !== 401 || error.parsed.code !== "UNAUTHENTICATED") return;
  if (!sessionWasActive) return;

  sessionWasActive = false;
  queryClient.clear();

  const loginUrl = buildLoginRedirectUrl(window.location.pathname, window.location.search);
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
      handleGlobalAuthError(error, query.meta?.skipGlobalAuthError === true);
    },
  }),
  mutationCache: new MutationCache({
    onError: (error, _variables, _context, mutation) => {
      handleGlobalAuthError(error, mutation.meta?.skipGlobalAuthError === true);
    },
  }),
  defaultOptions: {
    queries: {
      retry: shouldRetryRequest,
      refetchOnWindowFocus: true,
    },
    mutations: {
      retry: false,
    },
  },
});
