import { useQuery } from "@tanstack/react-query";
import { apiClient } from "@/api/client";
import type { components } from "@/api/schema";
import { unwrap } from "@/api/unwrap";
import { ApiHttpError } from "@/lib/api-error";
import { markSessionActive } from "@/lib/query-client";

export type MeResponse = components["schemas"]["MeResponse"];
export type MeUser = MeResponse["user"];
export type MeMembership = MeResponse["memberships"][number];

export const ME_QUERY_KEY = ["me"] as const;

export async function fetchMe(): Promise<MeResponse> {
  const data = unwrap(await apiClient.GET("/api/v1/me"));
  markSessionActive();
  return data;
}

export type AuthStatus = "loading" | "authenticated" | "unauthenticated" | "mfa_required" | "error";

export function useMe() {
  const query = useQuery({
    queryKey: ME_QUERY_KEY,
    queryFn: fetchMe,
    staleTime: 60_000,
    refetchOnWindowFocus: "always",
    retry: (failureCount, error) => {
      if (error instanceof ApiHttpError && error.status === 401) {
        return false;
      }
      if (error instanceof ApiHttpError && error.status >= 400 && error.status < 500) {
        return false;
      }
      return failureCount < 2;
    },
    meta: { skipGlobalAuthError: false },
  });

  let authStatus: AuthStatus;
  if (query.isPending) {
    authStatus = "loading";
  } else if (query.data) {
    authStatus = "authenticated";
  } else if (query.error instanceof ApiHttpError && query.error.status === 401) {
    authStatus = query.error.parsed.code === "MFA_REQUIRED" ? "mfa_required" : "unauthenticated";
  } else {
    authStatus = "error";
  }

  return {
    ...query,
    authStatus,
    user: query.data?.user,
    memberships: query.data?.memberships ?? [],
  };
}
