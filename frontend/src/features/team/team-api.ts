import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiClient } from "@/api/client";
import type { components } from "@/api/schema";
import { unwrap } from "@/api/unwrap";
import { ME_QUERY_KEY } from "@/features/auth/use-me";
import { leadSourcesQueryKey } from "@/features/tenant/tenant-api";
import type { ApiHttpError } from "@/lib/api-error";

export type Member = components["schemas"]["Member"];
export type MemberList = components["schemas"]["MemberList"];
export type MemberUpdate = components["schemas"]["MemberUpdate"];
export type MemberRole = Member["role"];
export type MemberStatus = Member["status"];

export type Invitation = components["schemas"]["Invitation"];
export type InvitationList = components["schemas"]["InvitationList"];
export type InvitationCreate = components["schemas"]["InvitationCreate"];

export type Team = components["schemas"]["Team"];
export type TeamList = components["schemas"]["TeamList"];
export type TeamCreate = components["schemas"]["TeamCreate"];
export type TeamUpdate = components["schemas"]["TeamUpdate"];
export type TeamMembersReplace = components["schemas"]["TeamMembersReplace"];

export type Role = components["schemas"]["Role"];
export type RoleList = components["schemas"]["RoleList"];

export interface MemberFilters {
  role?: MemberRole;
  status?: "active" | "deactivated";
  teamId?: string;
}

export function membersRootKey(tenantId: string) {
  return ["tenant", tenantId, "members"] as const;
}

export function membersQueryKey(tenantId: string, filters: MemberFilters) {
  return ["tenant", tenantId, "members", filters] as const;
}

export function memberDetailQueryKey(tenantId: string, membershipId: string) {
  return ["tenant", tenantId, "member", membershipId] as const;
}

export function invitationsQueryKey(tenantId: string) {
  return ["tenant", tenantId, "invitations"] as const;
}

export function teamsQueryKey(tenantId: string) {
  return ["tenant", tenantId, "teams"] as const;
}

export function rolesQueryKey(tenantId: string) {
  return ["tenant", tenantId, "roles"] as const;
}

export function formatBusinessDate(iso: string | null | undefined, timeZone?: string, withTime = false): string {
  if (!iso) return "—";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "—";

  const options: Intl.DateTimeFormatOptions = withTime
    ? { dateStyle: "medium", timeStyle: "short", timeZone: timeZone || "UTC" }
    : { dateStyle: "medium", timeZone: timeZone || "UTC" };

  try {
    return new Intl.DateTimeFormat("en-IN", options).format(date);
  } catch {
    return new Intl.DateTimeFormat("en-IN", { ...options, timeZone: "UTC" }).format(date);
  }
}

export function useMembersInfinite(tenantId: string, filters: MemberFilters, enabled = true) {
  return useInfiniteQuery<MemberList, ApiHttpError>({
    queryKey: membersQueryKey(tenantId, filters),
    initialPageParam: undefined as string | undefined,
    queryFn: async ({ pageParam }) =>
      unwrap(
        await apiClient.GET("/api/v1/t/{tenantId}/members", {
          params: {
            path: { tenantId },
            query: {
              limit: 50,
              ...(filters.role ? { role: filters.role } : {}),
              ...(filters.status ? { status: filters.status } : {}),
              ...(filters.teamId ? { teamId: filters.teamId } : {}),
              ...(typeof pageParam === "string" ? { cursor: pageParam } : {}),
            },
          },
        }),
      ),
    getNextPageParam: (lastPage) => lastPage.nextCursor ?? undefined,
    enabled: Boolean(tenantId) && enabled,
  });
}

export function useActiveMembers(tenantId: string, enabled = true) {
  return useQuery<Member[], ApiHttpError>({
    queryKey: ["tenant", tenantId, "members", "all-active"],
    queryFn: async () => {
      const all: Member[] = [];
      let cursor: string | undefined;
      do {
        const page = unwrap(
          await apiClient.GET("/api/v1/t/{tenantId}/members", {
            params: {
              path: { tenantId },
              query: {
                status: "active",
                limit: 100,
                ...(cursor ? { cursor } : {}),
              },
            },
          }),
        );
        all.push(...page.items);
        cursor = page.nextCursor ?? undefined;
      } while (cursor);
      return all;
    },
    enabled: Boolean(tenantId) && enabled,
  });
}

export function useTeamMembers(tenantId: string, teamId: string, enabled = true) {
  return useQuery<Member[], ApiHttpError>({
    queryKey: ["tenant", tenantId, "members", "team", teamId],
    queryFn: async () => {
      const all: Member[] = [];
      let cursor: string | undefined;
      do {
        const page = unwrap(
          await apiClient.GET("/api/v1/t/{tenantId}/members", {
            params: {
              path: { tenantId },
              query: {
                teamId,
                limit: 100,
                ...(cursor ? { cursor } : {}),
              },
            },
          }),
        );
        all.push(...page.items);
        cursor = page.nextCursor ?? undefined;
      } while (cursor);
      return all;
    },
    enabled: Boolean(tenantId) && Boolean(teamId) && enabled,
  });
}

export function useMember(tenantId: string, membershipId: string) {
  return useQuery<Member, ApiHttpError>({
    queryKey: memberDetailQueryKey(tenantId, membershipId),
    queryFn: async () =>
      unwrap(
        await apiClient.GET("/api/v1/t/{tenantId}/members/{id}", {
          params: { path: { tenantId, id: membershipId } },
        }),
      ),
    enabled: Boolean(tenantId) && Boolean(membershipId),
  });
}

export function useUpdateMember(tenantId: string, membershipId: string, currentUserId?: string) {
  const queryClient = useQueryClient();
  return useMutation<Member, ApiHttpError, MemberUpdate>({
    mutationFn: async (body) =>
      unwrap(
        await apiClient.PATCH("/api/v1/t/{tenantId}/members/{id}", {
          params: { path: { tenantId, id: membershipId } },
          body,
        }),
      ),
    onSuccess: (updated) => {
      queryClient.setQueryData(memberDetailQueryKey(tenantId, membershipId), updated);
      void queryClient.invalidateQueries({ queryKey: membersRootKey(tenantId) });
      void queryClient.invalidateQueries({ queryKey: teamsQueryKey(tenantId) });
      void queryClient.invalidateQueries({ queryKey: leadSourcesQueryKey(tenantId) });
      if (currentUserId && updated.userId === currentUserId) {
        void queryClient.invalidateQueries({ queryKey: ME_QUERY_KEY });
      }
    },
  });
}

export function useDeactivateMember(tenantId: string, membershipId: string) {
  const queryClient = useQueryClient();
  return useMutation<Member, ApiHttpError, void>({
    mutationFn: async () =>
      unwrap(
        await apiClient.POST("/api/v1/t/{tenantId}/members/{id}/deactivate", {
          params: { path: { tenantId, id: membershipId } },
          body: { handoverUserId: null },
        }),
      ),
    onSuccess: (updated) => {
      queryClient.setQueryData(memberDetailQueryKey(tenantId, membershipId), updated);
      void queryClient.invalidateQueries({ queryKey: membersRootKey(tenantId) });
      void queryClient.invalidateQueries({ queryKey: teamsQueryKey(tenantId) });
      void queryClient.invalidateQueries({ queryKey: leadSourcesQueryKey(tenantId) });
    },
  });
}

export function useReactivateMember(tenantId: string, membershipId: string) {
  const queryClient = useQueryClient();
  return useMutation<Member, ApiHttpError, void>({
    mutationFn: async () =>
      unwrap(
        await apiClient.POST("/api/v1/t/{tenantId}/members/{id}/reactivate", {
          params: { path: { tenantId, id: membershipId } },
        }),
      ),
    onSuccess: (updated) => {
      queryClient.setQueryData(memberDetailQueryKey(tenantId, membershipId), updated);
      void queryClient.invalidateQueries({ queryKey: membersRootKey(tenantId) });
      void queryClient.invalidateQueries({ queryKey: teamsQueryKey(tenantId) });
      void queryClient.invalidateQueries({ queryKey: leadSourcesQueryKey(tenantId) });
    },
  });
}

export function useInvitations(tenantId: string, enabled = true) {
  return useQuery<InvitationList, ApiHttpError>({
    queryKey: invitationsQueryKey(tenantId),
    queryFn: async () =>
      unwrap(
        await apiClient.GET("/api/v1/t/{tenantId}/invitations", {
          params: { path: { tenantId } },
        }),
      ),
    enabled: Boolean(tenantId) && enabled,
  });
}

export function useInviteMember(tenantId: string) {
  const queryClient = useQueryClient();
  return useMutation<Invitation, ApiHttpError, { body: InvitationCreate; idempotencyKey: string }>({
    mutationFn: async ({ body, idempotencyKey }) =>
      unwrap(
        await apiClient.POST("/api/v1/t/{tenantId}/invitations", {
          params: { path: { tenantId } },
          headers: { "Idempotency-Key": idempotencyKey },
          body,
        }),
      ),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: invitationsQueryKey(tenantId) });
    },
  });
}

export function useResendInvitation(tenantId: string) {
  const queryClient = useQueryClient();
  return useMutation<Invitation, ApiHttpError, string>({
    mutationFn: async (invitationId) =>
      unwrap(
        await apiClient.POST("/api/v1/t/{tenantId}/invitations/{id}/resend", {
          params: { path: { tenantId, id: invitationId } },
        }),
      ),
    onSuccess: (replacement, oldId) => {
      queryClient.setQueryData<InvitationList>(invitationsQueryKey(tenantId), (prev) => {
        if (!prev) return { items: [replacement], nextCursor: null };
        const replaced = prev.items.some((item) => item.id === oldId);
        return {
          ...prev,
          items: replaced
            ? prev.items.map((item) => (item.id === oldId ? replacement : item))
            : [replacement, ...prev.items],
        };
      });
      void queryClient.invalidateQueries({ queryKey: invitationsQueryKey(tenantId) });
    },
  });
}

export function useRevokeInvitation(tenantId: string) {
  const queryClient = useQueryClient();
  return useMutation<void, ApiHttpError, string>({
    mutationFn: async (invitationId) => {
      unwrap(
        await apiClient.POST("/api/v1/t/{tenantId}/invitations/{id}/revoke", {
          params: { path: { tenantId, id: invitationId } },
        }),
      );
    },
    onSuccess: (_data, invitationId) => {
      queryClient.setQueryData<InvitationList>(invitationsQueryKey(tenantId), (prev) => {
        if (!prev) return prev;
        return {
          ...prev,
          items: prev.items.filter((item) => item.id !== invitationId),
        };
      });
      void queryClient.invalidateQueries({ queryKey: invitationsQueryKey(tenantId) });
    },
  });
}

export function useTeams(tenantId: string, enabled = true) {
  return useQuery<TeamList, ApiHttpError>({
    queryKey: teamsQueryKey(tenantId),
    queryFn: async () =>
      unwrap(
        await apiClient.GET("/api/v1/t/{tenantId}/teams", {
          params: { path: { tenantId } },
        }),
      ),
    enabled: Boolean(tenantId) && enabled,
  });
}

export function useCreateTeam(tenantId: string) {
  const queryClient = useQueryClient();
  return useMutation<Team, ApiHttpError, { body: TeamCreate; idempotencyKey: string }>({
    mutationFn: async ({ body, idempotencyKey }) =>
      unwrap(
        await apiClient.POST("/api/v1/t/{tenantId}/teams", {
          params: { path: { tenantId } },
          headers: { "Idempotency-Key": idempotencyKey },
          body,
        }),
      ),
    onSuccess: (created) => {
      queryClient.setQueryData<TeamList>(teamsQueryKey(tenantId), (prev) => {
        if (!prev) return { items: [created], nextCursor: null };
        const exists = prev.items.some((item) => item.id === created.id);
        const items = exists
          ? prev.items.map((item) => (item.id === created.id ? created : item))
          : [...prev.items, created];
        return { ...prev, items: [...items].sort((a, b) => a.name.localeCompare(b.name)) };
      });
      void queryClient.invalidateQueries({ queryKey: teamsQueryKey(tenantId) });
    },
  });
}

export function useRenameTeam(tenantId: string) {
  const queryClient = useQueryClient();
  return useMutation<Team, ApiHttpError, { id: string; body: TeamUpdate }>({
    mutationFn: async ({ id, body }) =>
      unwrap(
        await apiClient.PATCH("/api/v1/t/{tenantId}/teams/{id}", {
          params: { path: { tenantId, id } },
          body,
        }),
      ),
    onSuccess: (updated) => {
      queryClient.setQueryData<TeamList>(teamsQueryKey(tenantId), (prev) => {
        if (!prev) return prev;
        return {
          ...prev,
          items: prev.items
            .map((item) => (item.id === updated.id ? updated : item))
            .sort((a, b) => a.name.localeCompare(b.name)),
        };
      });
      void queryClient.invalidateQueries({ queryKey: teamsQueryKey(tenantId) });
      void queryClient.invalidateQueries({ queryKey: membersRootKey(tenantId) });
      void queryClient.invalidateQueries({ queryKey: ["tenant", tenantId, "member"] });
      void queryClient.invalidateQueries({ queryKey: leadSourcesQueryKey(tenantId) });
    },
  });
}

export function useReplaceTeamMembers(tenantId: string) {
  const queryClient = useQueryClient();
  return useMutation<Team, ApiHttpError, { id: string; body: TeamMembersReplace }>({
    mutationFn: async ({ id, body }) =>
      unwrap(
        await apiClient.PUT("/api/v1/t/{tenantId}/teams/{id}/members", {
          params: { path: { tenantId, id } },
          body,
        }),
      ),
    onSuccess: (updated) => {
      queryClient.setQueryData<TeamList>(teamsQueryKey(tenantId), (prev) => {
        if (!prev) return prev;
        return {
          ...prev,
          items: prev.items.map((item) => (item.id === updated.id ? updated : item)),
        };
      });
      void queryClient.invalidateQueries({ queryKey: teamsQueryKey(tenantId) });
      void queryClient.invalidateQueries({ queryKey: membersRootKey(tenantId) });
      void queryClient.invalidateQueries({ queryKey: ["tenant", tenantId, "member"] });
      void queryClient.invalidateQueries({ queryKey: leadSourcesQueryKey(tenantId) });
      void queryClient.invalidateQueries({ queryKey: ME_QUERY_KEY });
    },
  });
}

export function useRoles(tenantId: string, enabled = true) {
  return useQuery<RoleList, ApiHttpError>({
    queryKey: rolesQueryKey(tenantId),
    queryFn: async () =>
      unwrap(
        await apiClient.GET("/api/v1/t/{tenantId}/roles", {
          params: { path: { tenantId } },
        }),
      ),
    enabled: Boolean(tenantId) && enabled,
    staleTime: 5 * 60_000,
  });
}
