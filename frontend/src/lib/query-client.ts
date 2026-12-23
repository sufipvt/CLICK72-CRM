import { MutationCache, QueryCache, QueryClient } from "@tanstack/react-query";
import { buildLoginRedirectUrl } from "@/features/auth/next-path";
import { ApiHttpError } from "@/lib/api-error";

let sessionWasActive = false;
let intentionalLogout = false;
let sessionEndedListener: ((loginUrl: string) => void) | null = null;
let tenantSuspendedListener: ((message: string) => void) | null = null;
let tenantReadOnlyListener: ((message: string) => void) | null = null;

// Set when a signed-in session ends on its own (expired, signed out in another tab), so the
// login page can say why. A flag, not router state: RequireTenantAccess's <Navigate> to the
// same login URL can win the race and would drop the state.
let sessionEndedNotice = false;

export function markSessionActive(): void {
  sessionWasActive = true;
  intentionalLogout = false;
  sessionEndedNotice = false;
}

export function markSessionInactive(options?: { intentional?: boolean }): void {
  sessionWasActive = false;
  if (options?.intentional) {
    intentionalLogout = true;
    sessionEndedNotice = false;
  }
}

/** True after a session ended without the user signing out here; cleared on the next sign-in. */
export function hasSessionEndedNotice(): boolean {
  return sessionEndedNotice;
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

export function registerTenantSuspendedHandler(listener: (message: string) => void): () => void {
  tenantSuspendedListener = listener;
  return () => {
    if (tenantSuspendedListener === listener) {
      tenantSuspendedListener = null;
    }
  };
}

export function registerTenantReadOnlyHandler(listener: (message: string) => void): () => void {
  tenantReadOnlyListener = listener;
  return () => {
    if (tenantReadOnlyListener === listener) {
      tenantReadOnlyListener = null;
    }
  };
}

function handleGlobalAuthError(error: unknown, skipGlobalAuthError?: boolean): void {
  if (!(error instanceof ApiHttpError)) return;

  if (error.status === 403 && error.parsed.code === "TENANT_SUSPENDED") {
    tenantSuspendedListener?.(error.parsed.message);
    return;
  }

  if (error.status === 403 && error.parsed.code === "TENANT_READ_ONLY") {
    tenantReadOnlyListener?.(error.parsed.message);
    void queryClient.invalidateQueries({ queryKey: ["tenant"] });
    return;
  }

  if (skipGlobalAuthError) return;
  if (error.status !== 401 || error.parsed.code !== "UNAUTHENTICATED") return;
  if (!sessionWasActive) return;

  sessionWasActive = false;
  sessionEndedNotice = true;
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
