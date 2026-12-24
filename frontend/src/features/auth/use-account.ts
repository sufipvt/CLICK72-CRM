import { useMutation } from "@tanstack/react-query";
import { apiClient } from "@/api/client";
import type { components } from "@/api/schema";
import { unwrap } from "@/api/unwrap";
import type { ApiHttpError } from "@/lib/api-error";

type RegisterRequest = components["schemas"]["RegisterRequest"];
type VerifyEmailRequest = components["schemas"]["VerifyEmailRequest"];
type EmailOnlyRequest = components["schemas"]["EmailOnlyRequest"];
type ResetPasswordRequest = components["schemas"]["ResetPasswordRequest"];
type CheckInboxResponse = components["schemas"]["CheckInboxResponse"];
export type InvitationLookupRequest = components["schemas"]["InvitationLookupRequest"];
export type InvitationLookup = components["schemas"]["InvitationLookup"];
export type InvitationAcceptRequest = components["schemas"]["InvitationAcceptRequest"];
export type InvitationAcceptResponse = components["schemas"]["InvitationAcceptResponse"];

export function useRegisterMutation() {
  return useMutation<CheckInboxResponse, ApiHttpError, RegisterRequest>({
    mutationFn: async (body) => {
      return unwrap(
        await apiClient.POST("/api/v1/auth/register", {
          body,
        }),
      );
    },
    meta: { skipGlobalAuthError: true },
  });
}

export function useVerifyEmailMutation() {
  return useMutation<void, ApiHttpError, VerifyEmailRequest>({
    mutationFn: async (body) => {
      unwrap(
        await apiClient.POST("/api/v1/auth/verify-email", {
          body,
        }),
      );
    },
    meta: { skipGlobalAuthError: true },
  });
}

export function useResendVerificationMutation() {
  return useMutation<CheckInboxResponse, ApiHttpError, EmailOnlyRequest>({
    mutationFn: async (body) => {
      return unwrap(
        await apiClient.POST("/api/v1/auth/resend-verification", {
          body,
        }),
      );
    },
    meta: { skipGlobalAuthError: true },
  });
}

export function useForgotPasswordMutation() {
  return useMutation<CheckInboxResponse, ApiHttpError, EmailOnlyRequest>({
    mutationFn: async (body) => {
      return unwrap(
        await apiClient.POST("/api/v1/auth/forgot-password", {
          body,
        }),
      );
    },
    meta: { skipGlobalAuthError: true },
  });
}

export function useResetPasswordMutation() {
  return useMutation<void, ApiHttpError, ResetPasswordRequest>({
    mutationFn: async (body) => {
      unwrap(
        await apiClient.POST("/api/v1/auth/reset-password", {
          body,
        }),
      );
    },
    meta: { skipGlobalAuthError: true },
  });
}

export function useInviteLookupMutation() {
  return useMutation<InvitationLookup, ApiHttpError, InvitationLookupRequest>({
    mutationFn: async (body) => {
      return unwrap(
        await apiClient.POST("/api/v1/auth/invitations/lookup", {
          body,
        }),
      );
    },
    meta: { skipGlobalAuthError: true },
  });
}

export function useInviteAcceptMutation() {
  return useMutation<InvitationAcceptResponse, ApiHttpError, InvitationAcceptRequest>({
    mutationFn: async (body) => {
      return unwrap(
        await apiClient.POST("/api/v1/auth/invitations/accept", {
          body,
        }),
      );
    },
    meta: { skipGlobalAuthError: true },
  });
}
