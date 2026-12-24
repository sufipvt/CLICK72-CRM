import { UserPlus } from "lucide-react";
import { useState } from "react";
import { Link, useParams, useSearchParams } from "react-router";
import { EmptyState } from "@/components/states/EmptyState";
import { ErrorState } from "@/components/states/ErrorState";
import { LoadingState } from "@/components/states/LoadingState";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Select } from "@/components/ui/select";
import { useCan, useCurrentMembership } from "@/features/auth/use-can";
import { formatBusinessDate, type MemberRole, useMembersInfinite, useRoles, useTeams } from "@/features/team/team-api";
import { useReadOnly } from "@/features/tenant/tenant-api";
import { parseApiError } from "@/lib/api-error";
import { useDocumentTitle } from "@/lib/use-document-title";
import { EmployeeStatusCard } from "./EmployeeStatusCard";
import { InviteDialog } from "./InviteDialog";

const ROLE_LABELS: Record<MemberRole, string> = {
  owner: "Owner",
  manager: "Manager",
  salesperson: "Salesperson",
};

export function MembersPage() {
  useDocumentTitle("Employees");

  const { tenantId = "" } = useParams();
  const [searchParams, setSearchParams] = useSearchParams();
  const canViewMembers = useCan("user.view");
  const canInvite = useCan("user.invite");
  const isReadOnly = useReadOnly();
  const currentMembership = useCurrentMembership();
  const [inviteOpen, setInviteOpen] = useState(false);

  const rawRole = searchParams.get("role");
  const roleFilter: MemberRole | undefined =
    rawRole === "owner" || rawRole === "manager" || rawRole === "salesperson" ? rawRole : undefined;

  const rawStatus = searchParams.get("status");
  const statusFilter: "active" | "deactivated" = rawStatus === "deactivated" ? "deactivated" : "active";

  const teamFilter = searchParams.get("teamId") || undefined;

  const rolesQuery = useRoles(tenantId, canViewMembers);
  const teamsQuery = useTeams(tenantId, canViewMembers);
  const membersQuery = useMembersInfinite(
    tenantId,
    { role: roleFilter, status: statusFilter, teamId: teamFilter },
    canViewMembers,
  );

  if (!canViewMembers) {
    return (
      <div className="space-y-4">
        <EmployeeStatusCard
          code="403"
          title="Members list unavailable"
          description="Your role does not have permission to view employees. You can still view teams."
          actionLabel="View teams"
          actionTo={`/t/${tenantId}/employees/teams`}
        />
      </div>
    );
  }

  function updateFilter(key: "role" | "status" | "teamId", value: string) {
    const next = new URLSearchParams(searchParams);
    if (key === "status") {
      if (value === "active") {
        next.delete("status");
      } else {
        next.set("status", value);
      }
    } else if (value) {
      next.set(key, value);
    } else {
      next.delete(key);
    }
    setSearchParams(next);
  }

  if (membersQuery.isPending) {
    return <LoadingState label="Loading employees..." />;
  }

  if (membersQuery.isError) {
    const parsed = parseApiError(membersQuery.error);
    return (
      <ErrorState message={parsed.message} requestId={parsed.requestId} onRetry={() => void membersQuery.refetch()} />
    );
  }

  const members = membersQuery.data?.pages.flatMap((page) => page.items) ?? [];
  const roles = rolesQuery.data?.items ?? [];
  const teams = teamsQuery.data?.items ?? [];
  const timezone = currentMembership?.timezone ?? "UTC";
  const hasFilters = Boolean(roleFilter || statusFilter !== "active" || teamFilter);

  return (
    <div className="space-y-5">
      {/* Filters */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <div className="space-y-1">
          <label htmlFor="members-filter-status" className="text-xs font-medium text-ink-muted">
            Status
          </label>
          <Select
            id="members-filter-status"
            value={statusFilter}
            onChange={(e) => updateFilter("status", e.target.value)}
          >
            <option value="active">Active</option>
            <option value="deactivated">Deactivated</option>
          </Select>
        </div>

        <div className="space-y-1">
          <label htmlFor="members-filter-role" className="text-xs font-medium text-ink-muted">
            Role
          </label>
          <Select
            id="members-filter-role"
            value={roleFilter ?? ""}
            onChange={(e) => updateFilter("role", e.target.value)}
          >
            <option value="">All roles</option>
            {roles.map((r) => (
              <option key={r.key} value={r.key}>
                {r.name}
              </option>
            ))}
          </Select>
        </div>

        <div className="space-y-1">
          <label htmlFor="members-filter-team" className="text-xs font-medium text-ink-muted">
            Team
          </label>
          <Select
            id="members-filter-team"
            value={teamFilter ?? ""}
            onChange={(e) => updateFilter("teamId", e.target.value)}
          >
            <option value="">All teams</option>
            {teams.map((team) => (
              <option key={team.id} value={team.id}>
                {team.name}
              </option>
            ))}
          </Select>
        </div>
      </div>

      {members.length === 0 ? (
        hasFilters ? (
          <EmptyState
            title="No matching employees"
            message="No employees match the filters you selected."
            actionLabel="Clear filters"
            onAction={() => setSearchParams(new URLSearchParams())}
          />
        ) : (
          <EmptyState
            title="No one here yet"
            message="No one here yet. Invite your first teammate."
            actionLabel={canInvite && !isReadOnly ? "Invite teammate" : undefined}
            onAction={canInvite && !isReadOnly ? () => setInviteOpen(true) : undefined}
          />
        )
      ) : (
        <>
          {/* Laptop / tablet table */}
          <Card className="hidden md:block overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-left text-sm">
                <thead className="border-b border-border bg-surface-muted/60 text-xs font-medium text-ink-muted">
                  <tr>
                    <th scope="col" className="px-4 py-3">
                      Name
                    </th>
                    <th scope="col" className="px-4 py-3">
                      Email
                    </th>
                    <th scope="col" className="px-4 py-3">
                      Role
                    </th>
                    <th scope="col" className="px-4 py-3">
                      Teams
                    </th>
                    <th scope="col" className="px-4 py-3">
                      Status
                    </th>
                    <th scope="col" className="px-4 py-3">
                      Joined
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {members.map((member) => {
                    const label = member.displayName?.trim() || member.name;
                    return (
                      <tr key={member.membershipId} className="hover:bg-surface-muted/40">
                        <td className="px-4 py-3 font-medium text-ink">
                          <Link
                            to={`/t/${tenantId}/employees/${member.membershipId}`}
                            className="inline-flex min-h-9 items-center text-brand-600 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 rounded-sm"
                          >
                            {label}
                          </Link>
                        </td>
                        <td className="px-4 py-3 text-ink-muted">{member.email}</td>
                        <td className="px-4 py-3">{ROLE_LABELS[member.role]}</td>
                        <td className="px-4 py-3">
                          {member.teams.length === 0 ? (
                            <span className="text-ink-muted">—</span>
                          ) : (
                            <div className="flex flex-wrap gap-1.5">
                              {member.teams.map((t) => (
                                <Badge key={t.id} variant="outline" className="gap-1">
                                  <span>{t.name}</span>
                                  {t.isManager ? <span className="text-brand-600 font-semibold">(Manager)</span> : null}
                                </Badge>
                              ))}
                            </div>
                          )}
                        </td>
                        <td className="px-4 py-3">
                          <Badge variant={member.status === "active" ? "default" : "secondary"} className="capitalize">
                            {member.status}
                          </Badge>
                        </td>
                        <td className="px-4 py-3 text-ink-muted">{formatBusinessDate(member.joinedAt, timezone)}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </Card>

          {/* Phone cards (< 768 px) */}
          <div className="space-y-3 md:hidden">
            {members.map((member) => {
              const label = member.displayName?.trim() || member.name;
              return (
                <Card key={member.membershipId}>
                  <CardContent className="p-4 space-y-2.5">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <Link
                          to={`/t/${tenantId}/employees/${member.membershipId}`}
                          className="inline-flex min-h-11 items-center font-semibold text-brand-600 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 rounded-sm"
                        >
                          {label}
                        </Link>
                        <p className="truncate text-xs text-ink-muted">{member.email}</p>
                      </div>
                      <Badge variant={member.status === "active" ? "default" : "secondary"} className="capitalize">
                        {member.status}
                      </Badge>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 text-xs text-ink-muted">
                      <span className="font-medium text-ink">{ROLE_LABELS[member.role]}</span>
                      <span>·</span>
                      <span>Joined {formatBusinessDate(member.joinedAt, timezone)}</span>
                    </div>

                    {member.teams.length > 0 ? (
                      <div className="flex flex-wrap gap-1.5 pt-0.5">
                        {member.teams.map((t) => (
                          <Badge key={t.id} variant="outline" className="gap-1">
                            <span>{t.name}</span>
                            {t.isManager ? <span className="text-brand-600 font-semibold">(Manager)</span> : null}
                          </Badge>
                        ))}
                      </div>
                    ) : null}
                  </CardContent>
                </Card>
              );
            })}
          </div>

          {membersQuery.hasNextPage ? (
            <div className="flex justify-center">
              <Button
                type="button"
                variant="outline"
                className="min-h-11"
                disabled={membersQuery.isFetchingNextPage}
                onClick={() => void membersQuery.fetchNextPage()}
              >
                {membersQuery.isFetchingNextPage ? "Loading more…" : "Load more"}
              </Button>
            </div>
          ) : null}
        </>
      )}

      {canInvite ? (
        <>
          <InviteDialog open={inviteOpen} onOpenChange={setInviteOpen} />
          {members.length === 0 && hasFilters ? (
            <div className="flex justify-center">
              <Button
                type="button"
                variant="outline"
                className="min-h-11"
                disabled={isReadOnly}
                onClick={() => setInviteOpen(true)}
              >
                <UserPlus className="h-4 w-4" aria-hidden="true" />
                <span>Invite teammate</span>
              </Button>
            </div>
          ) : null}
        </>
      ) : null}
    </div>
  );
}
