import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "react-router";
import { apiClient } from "@/api/client";
import type { components } from "@/api/schema";
import { unwrap } from "@/api/unwrap";
import type { ApiHttpError } from "@/lib/api-error";
import { markSessionInactive } from "@/lib/query-client";

type LoginRequest = components["schemas"]["LoginRequest"];
type LoginResponse = components["schemas"]["LoginResponse"];

export const AUTH_BROADCAST_CHANNEL = "c72_auth";

function notifyOtherTabsLogout(): void {
  if (typeof BroadcastChannel === "undefined") return;
  const channel = new BroadcastChannel(AUTH_BROADCAST_CHANNEL);
  channel.postMessage({ type: "logout" });
  channel.close();
}

export function useLoginMutation() {
  return useMutation<LoginResponse, ApiHttpError, LoginRequest>({
    mutationFn: async (body) => {
      return unwrap(
        await apiClient.POST("/api/v1/auth/login", {
          body,
        }),
      );
    },
    meta: { skipGlobalAuthError: true },
  });
}

export function useLogoutMutation(options?: { onLoggedOut?: () => void }) {
  const queryClient = useQueryClient();
  const navigate = useNavigate();

  return useMutation<void, ApiHttpError, void>({
    mutationFn: async () => {
      const result = await apiClient.POST("/api/v1/auth/logout");
      if (result.response.status === 204 || result.response.status === 401) {
        return;
      }
      unwrap(result);
    },
    meta: { skipGlobalAuthError: true },
    onSuccess: () => {
      markSessionInactive({ intentional: true });
      notifyOtherTabsLogout();
      queryClient.clear();

      if (options?.onLoggedOut) {
        options.onLoggedOut();
        return;
      }

      navigate("/login", { replace: true });
    },
  });
}
