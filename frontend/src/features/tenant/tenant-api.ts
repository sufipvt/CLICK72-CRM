import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createContext, useContext } from "react";
import { apiClient } from "@/api/client";
import type { components } from "@/api/schema";
import { unwrap } from "@/api/unwrap";
import { ME_QUERY_KEY } from "@/features/auth/use-me";
import type { ApiHttpError } from "@/lib/api-error";

export type BusinessProfile = components["schemas"]["BusinessProfile"];
export type BusinessProfileUpdate = components["schemas"]["BusinessProfileUpdate"];
export type BusinessSettings = components["schemas"]["BusinessSettings"];
export type LostReason = components["schemas"]["LostReason"];
export type LostReasonList = components["schemas"]["LostReasonList"];
export type LostReasonCreate = components["schemas"]["LostReasonCreate"];
export type LostReasonUpdate = components["schemas"]["LostReasonUpdate"];
export type LeadSource = components["schemas"]["LeadSource"];
export type LeadSourceList = components["schemas"]["LeadSourceList"];
export type LeadSourceCreate = components["schemas"]["LeadSourceCreate"];
export type LeadSourceUpdate = components["schemas"]["LeadSourceUpdate"];

export const TenantReadOnlyContext = createContext(false);

export function useReadOnly(): boolean {
  return useContext(TenantReadOnlyContext);
}

export function tenantQueryKey(tenantId: string) {
  return ["tenant", tenantId] as const;
}

export function lostReasonsQueryKey(tenantId: string) {
  return ["tenant", tenantId, "lost-reasons"] as const;
}

export function leadSourcesQueryKey(tenantId: string) {
  return ["tenant", tenantId, "lead-sources"] as const;
}

export function useTenantProfile(tenantId: string) {
  return useQuery<BusinessProfile, ApiHttpError>({
    queryKey: tenantQueryKey(tenantId),
    queryFn: async () => unwrap(await apiClient.GET("/api/v1/t/{tenantId}", { params: { path: { tenantId } } })),
    enabled: Boolean(tenantId),
    staleTime: 60_000,
  });
}

export function useUpdateTenantProfile(tenantId: string) {
  const queryClient = useQueryClient();
  return useMutation<BusinessProfile, ApiHttpError, BusinessProfileUpdate>({
    mutationFn: async (body) =>
      unwrap(
        await apiClient.PATCH("/api/v1/t/{tenantId}", {
          params: { path: { tenantId } },
          body,
        }),
      ),
    onSuccess: (updated) => {
      queryClient.setQueryData(tenantQueryKey(tenantId), updated);
      void queryClient.invalidateQueries({ queryKey: tenantQueryKey(tenantId) });
      // /me carries the business name and timezone too (switcher, picker, dates): refresh it.
      void queryClient.invalidateQueries({ queryKey: ME_QUERY_KEY });
    },
  });
}

export function useLostReasons(tenantId: string) {
  return useQuery<LostReasonList, ApiHttpError>({
    queryKey: lostReasonsQueryKey(tenantId),
    queryFn: async () =>
      unwrap(await apiClient.GET("/api/v1/t/{tenantId}/lost-reasons", { params: { path: { tenantId } } })),
    enabled: Boolean(tenantId),
  });
}

export function useCreateLostReason(tenantId: string) {
  const queryClient = useQueryClient();
  return useMutation<LostReason, ApiHttpError, { body: LostReasonCreate; idempotencyKey: string }>({
    mutationFn: async ({ body, idempotencyKey }) =>
      unwrap(
        await apiClient.POST("/api/v1/t/{tenantId}/lost-reasons", {
          params: { path: { tenantId } },
          headers: { "Idempotency-Key": idempotencyKey },
          body,
        }),
      ),
    onSuccess: (created) => {
      queryClient.setQueryData<LostReasonList>(lostReasonsQueryKey(tenantId), (prev) => {
        if (!prev) return { items: [created], nextCursor: null };
        const exists = prev.items.some((item) => item.id === created.id);
        const nextItems = exists
          ? prev.items.map((item) => (item.id === created.id ? created : item))
          : [...prev.items, created];
        return { ...prev, items: [...nextItems].sort((a, b) => a.sortOrder - b.sortOrder) };
      });
      void queryClient.invalidateQueries({ queryKey: lostReasonsQueryKey(tenantId) });
    },
  });
}

export function useUpdateLostReason(tenantId: string) {
  const queryClient = useQueryClient();
  return useMutation<LostReason, ApiHttpError, { id: string; body: LostReasonUpdate }>({
    mutationFn: async ({ id, body }) =>
      unwrap(
        await apiClient.PATCH("/api/v1/t/{tenantId}/lost-reasons/{id}", {
          params: { path: { tenantId, id } },
          body,
        }),
      ),
    onSuccess: (updated) => {
      queryClient.setQueryData<LostReasonList>(lostReasonsQueryKey(tenantId), (prev) => {
        if (!prev) return prev;
        return {
          ...prev,
          items: prev.items
            .map((item) => (item.id === updated.id ? updated : item))
            .sort((a, b) => a.sortOrder - b.sortOrder),
        };
      });
      void queryClient.invalidateQueries({ queryKey: lostReasonsQueryKey(tenantId) });
    },
  });
}

export function useLeadSources(tenantId: string) {
  return useQuery<LeadSourceList, ApiHttpError>({
    queryKey: leadSourcesQueryKey(tenantId),
    queryFn: async () =>
      unwrap(await apiClient.GET("/api/v1/t/{tenantId}/lead-sources", { params: { path: { tenantId } } })),
    enabled: Boolean(tenantId),
  });
}

export function useCreateLeadSource(tenantId: string) {
  const queryClient = useQueryClient();
  return useMutation<LeadSource, ApiHttpError, { body: LeadSourceCreate; idempotencyKey: string }>({
    mutationFn: async ({ body, idempotencyKey }) =>
      unwrap(
        await apiClient.POST("/api/v1/t/{tenantId}/lead-sources", {
          params: { path: { tenantId } },
          headers: { "Idempotency-Key": idempotencyKey },
          body,
        }),
      ),
    onSuccess: (created) => {
      queryClient.setQueryData<LeadSourceList>(leadSourcesQueryKey(tenantId), (prev) => {
        if (!prev) return { items: [created], nextCursor: null };
        const exists = prev.items.some((item) => item.id === created.id);
        const nextItems = exists
          ? prev.items.map((item) => (item.id === created.id ? created : item))
          : [...prev.items, created];
        return { ...prev, items: [...nextItems].sort((a, b) => a.name.localeCompare(b.name)) };
      });
      void queryClient.invalidateQueries({ queryKey: leadSourcesQueryKey(tenantId) });
    },
  });
}

export function useUpdateLeadSource(tenantId: string) {
  const queryClient = useQueryClient();
  return useMutation<LeadSource, ApiHttpError, { id: string; body: LeadSourceUpdate }>({
    mutationFn: async ({ id, body }) =>
      unwrap(
        await apiClient.PATCH("/api/v1/t/{tenantId}/lead-sources/{id}", {
          params: { path: { tenantId, id } },
          body,
        }),
      ),
    onSuccess: (updated) => {
      queryClient.setQueryData<LeadSourceList>(leadSourcesQueryKey(tenantId), (prev) => {
        if (!prev) return prev;
        return {
          ...prev,
          items: prev.items
            .map((item) => (item.id === updated.id ? updated : item))
            .sort((a, b) => a.name.localeCompare(b.name)),
        };
      });
      void queryClient.invalidateQueries({ queryKey: leadSourcesQueryKey(tenantId) });
    },
  });
}
