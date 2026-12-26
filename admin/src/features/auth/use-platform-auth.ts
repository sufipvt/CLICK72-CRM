import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "react-router";
import { adminApiClient } from "@/api/client";
import type { components } from "@/api/schema";
import { unwrap } from "@/api/unwrap";
import { ADMIN_AUTH_BROADCAST_CHANNEL } from "@/features/auth/use-platform-me";
import type { ApiHttpError } from "@/lib/api-error";
import { markPlatformSessionInactive } from "@/lib/query-client";

export type LoginRequest = components["schemas"]["LoginRequest"];
export type StaffLoginResponse = components["schemas"]["StaffLoginResponse"];
export type StaffCodeRequest = components["schemas"]["StaffCodeRequest"];

function notifyOtherAdminTabsLogout(): void {
  if (typeof BroadcastChannel === "undefined") return;
  const channel = new BroadcastChannel(ADMIN_AUTH_BROADCAST_CHANNEL);
  channel.postMessage({ type: "logout" });
  channel.close();
}

export function usePlatformLoginMutation() {
  return useMutation<StaffLoginResponse, ApiHttpError, LoginRequest>({
    mutationFn: async (body) =>
      unwrap(
        await adminApiClient.POST("/api/v1/platform/auth/login", {
          body,
        }),
      ),
    meta: { skipGlobalAuthError: true },
  });
}

export function usePlatformMfaMutation() {
  return useMutation<void, ApiHttpError, StaffCodeRequest>({
    mutationFn: async (body) => {
      unwrap(
        await adminApiClient.POST("/api/v1/platform/auth/mfa", {
          body,
        }),
      );
    },
    meta: { skipGlobalAuthError: true },
  });
}

export function usePlatformLogoutMutation(options?: { onLoggedOut?: () => void }) {
  const queryClient = useQueryClient();
  const navigate = useNavigate();

  return useMutation<void, ApiHttpError, void>({
    mutationFn: async () => {
      const result = await adminApiClient.POST("/api/v1/platform/auth/logout");
      if (result.response.status === 204 || result.response.status === 401) {
        return;
      }
      unwrap(result);
    },
    meta: { skipGlobalAuthError: true },
    onSuccess: () => {
      markPlatformSessionInactive({ intentional: true });
      notifyOtherAdminTabsLogout();
      queryClient.clear();

      if (options?.onLoggedOut) {
        options.onLoggedOut();
        return;
      }

      navigate("/login", { replace: true });
    },
  });
}
