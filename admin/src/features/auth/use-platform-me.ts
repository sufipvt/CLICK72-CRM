import { useQuery } from "@tanstack/react-query";
import { adminApiClient } from "@/api/client";
import type { components } from "@/api/schema";
import { unwrap } from "@/api/unwrap";
import { ApiHttpError } from "@/lib/api-error";
import { markPlatformSessionActive } from "@/lib/query-client";

export type StaffMe = components["schemas"]["StaffMe"];
export type StaffRole = StaffMe["role"];

export const PLATFORM_ME_QUERY_KEY = ["platform-me"] as const;
export const ADMIN_AUTH_BROADCAST_CHANNEL = "c72_admin_auth";

export async function fetchPlatformMe(): Promise<StaffMe> {
  const data = unwrap(await adminApiClient.GET("/api/v1/platform/me"));
  markPlatformSessionActive();
  return data;
}

export type PlatformAuthStatus =
  "loading" | "authenticated" | "mfa_required" | "unauthenticated" | "not_reachable" | "error";

export function usePlatformMe() {
  const query = useQuery<StaffMe, ApiHttpError>({
    queryKey: PLATFORM_ME_QUERY_KEY,
    queryFn: fetchPlatformMe,
    staleTime: 60_000,
    refetchOnWindowFocus: false,
    retry: (failureCount, error) => {
      if (error instanceof ApiHttpError && error.status >= 400 && error.status < 500) {
        return false;
      }
      return failureCount < 2;
    },
    meta: { skipGlobalAuthError: false },
  });

  let authStatus: PlatformAuthStatus;
  if (query.isPending) {
    authStatus = "loading";
  } else if (query.data) {
    authStatus = "authenticated";
  } else if (query.error instanceof ApiHttpError && query.error.status === 404) {
    authStatus = "not_reachable";
  } else if (query.error instanceof ApiHttpError && query.error.status === 401) {
    authStatus = query.error.parsed.code === "MFA_REQUIRED" ? "mfa_required" : "unauthenticated";
  } else {
    authStatus = "error";
  }

  return {
    ...query,
    authStatus,
    staff: query.data,
  };
}
