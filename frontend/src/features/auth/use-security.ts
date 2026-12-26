import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiClient } from "@/api/client";
import type { components } from "@/api/schema";
import { unwrap } from "@/api/unwrap";
import { ME_QUERY_KEY, type MeResponse } from "@/features/auth/use-me";
import type { ApiHttpError } from "@/lib/api-error";
import { markSessionInactive } from "@/lib/query-client";

export type SecondFactorRequest = components["schemas"]["SecondFactorRequest"];
export type RecoveryCodesLeft = components["schemas"]["RecoveryCodesLeft"];
export type MfaSetupRequest = components["schemas"]["MfaSetupRequest"];
export type MfaSetupResponse = components["schemas"]["MfaSetupResponse"];
export type MfaEnableRequest = components["schemas"]["MfaEnableRequest"];
export type RecoveryCodes = components["schemas"]["RecoveryCodes"];
export type StepUpRequest = components["schemas"]["StepUpRequest"];
export type PasswordChangeRequest = components["schemas"]["PasswordChangeRequest"];
export type MePatch = components["schemas"]["MePatch"];
export type Session = components["schemas"]["Session"];
export type SessionList = components["schemas"]["SessionList"];
export type SignedOut = components["schemas"]["SignedOut"];

export const SESSIONS_QUERY_KEY = ["me", "sessions"] as const;

export function useMfaVerifyMutation() {
  return useMutation<RecoveryCodesLeft, ApiHttpError, SecondFactorRequest>({
    mutationFn: async (body) =>
      unwrap(
        await apiClient.POST("/api/v1/auth/mfa", {
          body,
        }),
      ),
    meta: { skipGlobalAuthError: true },
  });
}

export function useStepUpMutation() {
  return useMutation<RecoveryCodesLeft, ApiHttpError, StepUpRequest>({
    mutationFn: async (body) =>
      unwrap(
        await apiClient.POST("/api/v1/me/step-up", {
          body,
        }),
      ),
    // False so 401 UNAUTHENTICATED (5th wrong code ending session) triggers normal session-ended redirect.
    meta: { skipGlobalAuthError: false },
  });
}

export function useMfaSetupMutation() {
  return useMutation<MfaSetupResponse, ApiHttpError, MfaSetupRequest>({
    mutationFn: async (body) =>
      unwrap(
        await apiClient.POST("/api/v1/me/mfa/setup", {
          body,
        }),
      ),
  });
}

export function useMfaEnableMutation() {
  const queryClient = useQueryClient();
  return useMutation<RecoveryCodes, ApiHttpError, MfaEnableRequest>({
    mutationFn: async (body) =>
      unwrap(
        await apiClient.POST("/api/v1/me/mfa/enable", {
          body,
        }),
      ),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ME_QUERY_KEY });
      void queryClient.invalidateQueries({ queryKey: ["tenant"] });
      void queryClient.invalidateQueries({ queryKey: SESSIONS_QUERY_KEY });
    },
  });
}

export function useMfaDisableMutation() {
  const queryClient = useQueryClient();
  return useMutation<void, ApiHttpError, void>({
    mutationFn: async () => {
      unwrap(await apiClient.POST("/api/v1/me/mfa/disable"));
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ME_QUERY_KEY });
    },
  });
}

export function useRegenerateRecoveryCodesMutation() {
  return useMutation<RecoveryCodes, ApiHttpError, void>({
    mutationFn: async () => unwrap(await apiClient.POST("/api/v1/me/mfa/recovery-codes")),
  });
}

export function useUpdateMeMutation() {
  const queryClient = useQueryClient();
  return useMutation<MeResponse, ApiHttpError, MePatch>({
    mutationFn: async (body) =>
      unwrap(
        await apiClient.PATCH("/api/v1/me", {
          body,
        }),
      ),
    onSuccess: (updated) => {
      queryClient.setQueryData(ME_QUERY_KEY, updated);
    },
  });
}

export function useChangePasswordMutation() {
  const queryClient = useQueryClient();
  return useMutation<void, ApiHttpError, PasswordChangeRequest>({
    mutationFn: async (body) => {
      unwrap(
        await apiClient.POST("/api/v1/me/password", {
          body,
        }),
      );
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: SESSIONS_QUERY_KEY });
    },
  });
}

export function useSessionsQuery() {
  return useQuery<SessionList, ApiHttpError>({
    queryKey: SESSIONS_QUERY_KEY,
    queryFn: async () => unwrap(await apiClient.GET("/api/v1/me/sessions")),
  });
}

export function useRevokeSessionMutation() {
  const queryClient = useQueryClient();
  return useMutation<void, ApiHttpError, { id: string; isCurrent: boolean }>({
    mutationFn: async ({ id }) => {
      unwrap(
        await apiClient.DELETE("/api/v1/me/sessions/{id}", {
          params: { path: { id } },
        }),
      );
    },
    onSuccess: (_data, variables) => {
      if (variables.isCurrent) {
        markSessionInactive({ intentional: true });
        queryClient.clear();
        return;
      }
      void queryClient.invalidateQueries({ queryKey: SESSIONS_QUERY_KEY });
    },
  });
}

export function useSignOutOtherSessionsMutation() {
  const queryClient = useQueryClient();
  return useMutation<SignedOut, ApiHttpError, void>({
    mutationFn: async () => unwrap(await apiClient.POST("/api/v1/me/sessions/sign-out-others")),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: SESSIONS_QUERY_KEY });
    },
  });
}

export function formatUserAgent(userAgent: string | null | undefined): string {
  const raw = userAgent?.trim();
  if (!raw) return "Unknown device";

  let browser = "";
  if (/Edg\//i.test(raw)) {
    browser = "Edge";
  } else if (/OPR\/|Opera/i.test(raw)) {
    browser = "Opera";
  } else if (/Firefox\//i.test(raw)) {
    browser = "Firefox";
  } else if (/Chrome\//i.test(raw) && !/Chromium/i.test(raw)) {
    browser = "Chrome";
  } else if (/Safari\//i.test(raw) && !/Chrome\//i.test(raw)) {
    browser = "Safari";
  }

  let os = "";
  if (/Windows/i.test(raw)) {
    os = "Windows";
  } else if (/iPhone|iPad|iPod/i.test(raw)) {
    os = "iOS";
  } else if (/Android/i.test(raw)) {
    os = "Android";
  } else if (/Mac OS X|Macintosh/i.test(raw)) {
    os = "macOS";
  } else if (/Linux/i.test(raw)) {
    os = "Linux";
  }

  if (browser && os) return `${browser} on ${os}`;
  if (browser) return `${browser} (${raw})`;
  return raw;
}

const rtf = new Intl.RelativeTimeFormat("en", { numeric: "auto" });

export function formatRelativeTime(iso: string): string {
  const time = new Date(iso).getTime();
  if (Number.isNaN(time)) return "—";

  const diffSeconds = Math.round((time - Date.now()) / 1000);
  const abs = Math.abs(diffSeconds);
  if (abs < 60) return rtf.format(diffSeconds, "second");

  const diffMinutes = Math.round(diffSeconds / 60);
  if (Math.abs(diffMinutes) < 60) return rtf.format(diffMinutes, "minute");

  const diffHours = Math.round(diffMinutes / 60);
  if (Math.abs(diffHours) < 24) return rtf.format(diffHours, "hour");

  const diffDays = Math.round(diffHours / 24);
  return rtf.format(diffDays, "day");
}

export function formatGroupedSecret(secret: string): string {
  return secret
    .replace(/\s+/g, "")
    .replace(/(.{4})/g, "$1 ")
    .trim();
}
