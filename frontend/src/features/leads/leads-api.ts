import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiClient } from "@/api/client";
import type { components } from "@/api/schema";
import { unwrap } from "@/api/unwrap";
import { ApiHttpError } from "@/lib/api-error";

export type Lead = components["schemas"]["Lead"];
export type LeadCreateRequest = components["schemas"]["LeadCreateRequest"];
export type DuplicateLeadSummary = components["schemas"]["DuplicateLeadSummary"];
export type LeadStatus = Lead["status"];

const VALID_LEAD_STATUSES = new Set<string>(["new", "pending", "won", "lost"]);

export function leadQueryKey(tenantId: string, leadId: string) {
  return ["tenant", tenantId, "leads", leadId] as const;
}

export function useLead(tenantId: string, leadId: string) {
  return useQuery<Lead, ApiHttpError>({
    queryKey: leadQueryKey(tenantId, leadId),
    queryFn: async () =>
      unwrap(
        await apiClient.GET("/api/v1/t/{tenantId}/leads/{id}", {
          params: { path: { tenantId, id: leadId } },
        }),
      ),
    enabled: Boolean(tenantId) && Boolean(leadId),
  });
}

export function useCreateLead(tenantId: string) {
  const queryClient = useQueryClient();
  return useMutation<Lead, ApiHttpError, { body: LeadCreateRequest; idempotencyKey: string }>({
    mutationFn: async ({ body, idempotencyKey }) =>
      unwrap(
        await apiClient.POST("/api/v1/t/{tenantId}/leads", {
          params: { path: { tenantId } },
          headers: { "Idempotency-Key": idempotencyKey },
          body,
        }),
      ),
    onSuccess: (created) => {
      queryClient.setQueryData(leadQueryKey(tenantId, created.id), created);
    },
  });
}

export function getDuplicateLead(err: unknown): DuplicateLeadSummary | undefined {
  if (!(err instanceof ApiHttpError)) return undefined;
  if (err.status !== 409 || err.parsed.code !== "DUPLICATE_LEAD") return undefined;
  if (typeof err.body !== "object" || err.body === null || !("error" in err.body)) return undefined;

  const envelope = (err.body as { error?: unknown }).error;
  if (typeof envelope !== "object" || envelope === null || !("existing" in envelope)) return undefined;

  const existing = (envelope as { existing?: unknown }).existing;
  if (typeof existing !== "object" || existing === null) return undefined;

  const raw = existing as Record<string, unknown>;
  if (
    typeof raw.id !== "string" ||
    typeof raw.leadNumber !== "number" ||
    typeof raw.displayNumber !== "string" ||
    typeof raw.customerName !== "string" ||
    typeof raw.status !== "string" ||
    !VALID_LEAD_STATUSES.has(raw.status) ||
    (raw.assigneeName !== null && typeof raw.assigneeName !== "string")
  ) {
    return undefined;
  }

  return {
    id: raw.id,
    leadNumber: raw.leadNumber,
    displayNumber: raw.displayNumber,
    customerName: raw.customerName,
    status: raw.status as DuplicateLeadSummary["status"],
    assigneeName: raw.assigneeName as string | null,
  };
}
