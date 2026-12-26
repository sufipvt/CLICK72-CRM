import { MutationCache, QueryCache, QueryClient } from "@tanstack/react-query";
import { apiClient, configureCookieSwapRetry } from "@/api/client";
import { unwrap } from "@/api/unwrap";
import { buildLoginRedirectUrl } from "@/features/auth/next-path";
import { ApiHttpError } from "@/lib/api-error";

let sessionWasActive = false;
let intentionalLogout = false;
let sessionEndedNotice = false;

let sessionEndedListener: ((loginUrl: string) => void) | null = null;
let tenantSuspendedListener: ((message: string) => void) | null = null;
let tenantReadOnlyListener: ((message: string) => void) | null = null;
let mfaSetupRequiredListener: ((message: string) => void) | null = null;

let inFlightSessionCheck: Promise<boolean> | null = null;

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

export function registerMfaSetupRequiredHandler(listener: (message: string) => void): () => void {
  mfaSetupRequiredListener = listener;
  return () => {
    if (mfaSetupRequiredListener === listener) {
      mfaSetupRequiredListener = null;
    }
  };
}

async function verifySessionWithMe(): Promise<boolean> {
  if (inFlightSessionCheck) {
    return inFlightSessionCheck;
  }
  inFlightSessionCheck = (async () => {
    try {
      const data = unwrap(await apiClient.GET("/api/v1/me"));
      markSessionActive();
      queryClient.setQueryData(["me"], data);
      return true;
    } catch {
      return false;
    } finally {
      inFlightSessionCheck = null;
    }
  })();
  return inFlightSessionCheck;
}

configureCookieSwapRetry({
  verifySession: verifySessionWithMe,
  isSessionActive: () => sessionWasActive,
});

function triggerSessionEnded(): void {
  sessionWasActive = false;
  sessionEndedNotice = true;
  queryClient.clear();

  const loginUrl = buildLoginRedirectUrl(window.location.pathname, window.location.search);
  sessionEndedListener?.(loginUrl);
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

  if (error.status === 403 && error.parsed.code === "MFA_SETUP_REQUIRED") {
    mfaSetupRequiredListener?.(error.parsed.message);
    return;
  }

  if (error.status === 401 && error.parsed.code === "MFA_REQUIRED") {
    // Step-up errors (fields[0].path === "stepUp") are handled inline by withStepUp.
    if (error.parsed.fieldList[0]?.path === "stepUp") {
      return;
    }
    // Missing second factor: refresh /me so route guards send the caller to the code screen.
    void queryClient.invalidateQueries({ queryKey: ["me"] });
    return;
  }

  if (skipGlobalAuthError) return;
  if (error.status !== 401 || error.parsed.code !== "UNAUTHENTICATED") return;
  if (!sessionWasActive) return;

  triggerSessionEnded();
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
