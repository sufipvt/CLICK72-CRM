import { ChevronDown, ChevronRight, Pencil, Plus, Users } from "lucide-react";
import { useState } from "react";
import { Link, useParams } from "react-router";
import { EmptyState } from "@/components/states/EmptyState";
import { ErrorState } from "@/components/states/ErrorState";
import { LoadingState } from "@/components/states/LoadingState";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { showToast } from "@/components/ui/toast";
import { useCan } from "@/features/auth/use-can";
import { type Team, useRenameTeam, useTeamMembers, useTeams } from "@/features/team/team-api";
import { useReadOnly } from "@/features/tenant/tenant-api";
import { ApiHttpError, parseApiError } from "@/lib/api-error";
import { useDocumentTitle } from "@/lib/use-document-title";
import { EditTeamMembersDialog, NewTeamDialog } from "./TeamDialogs";

function ExpandedTeamMembers({ tenantId, team }: { tenantId: string; team: Team }) {
  const canViewMembers = useCan("user.view");
  const membersQuery = useTeamMembers(tenantId, team.id, canViewMembers);

  if (!canViewMembers) {
    return (
      <p className="text-xs text-ink-muted">
        {team.memberCount} {team.memberCount === 1 ? "member" : "members"} in this team.
      </p>
    );
  }

  if (membersQuery.isPending) {
    return <p className="text-xs text-ink-muted">Loading team members…</p>;
  }

  if (membersQuery.isError) {
    return <p className="text-xs text-danger">{parseApiError(membersQuery.error).message}</p>;
  }

  const members = membersQuery.data ?? [];
  if (members.length === 0) {
    return <p className="text-xs text-ink-muted">No members in this team yet.</p>;
  }

  return (
    <div className="flex flex-wrap gap-2">
      {members.map((member) => {
        const entry = member.teams.find((t) => t.id === team.id);
        const label = member.displayName?.trim() || member.name;
        return (
          <Link
            key={member.membershipId}
            to={`/t/${tenantId}/employees/${member.membershipId}`}
            className="inline-flex min-h-9 items-center gap-1.5 rounded-md border border-border bg-surface-muted/50 px-2.5 py-1 text-xs font-medium text-ink hover:border-brand-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500"
          >
            <span>{label}</span>
            {entry?.isManager ? <span className="text-brand-600">(Manager)</span> : null}
          </Link>
        );
      })}
    </div>
  );
}

export function TeamsPage() {
  useDocumentTitle("Teams");

  const { tenantId = "" } = useParams();
  const canManageTeams = useCan("team.manage");
  const isReadOnly = useReadOnly();

  const teamsQuery = useTeams(tenantId);
  const renameMutation = useRenameTeam(tenantId);

  const [newTeamOpen, setNewTeamOpen] = useState(false);
  const [editMembersTeam, setEditMembersTeam] = useState<Team | null>(null);
  const [expandedTeamId, setExpandedTeamId] = useState<string | null>(null);
  const [editingTeamId, setEditingTeamId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState("");
  const [renameError, setRenameError] = useState<string | null>(null);

  if (teamsQuery.isPending) {
    return <LoadingState label="Loading teams..." />;
  }

  if (teamsQuery.isError) {
    const parsed = parseApiError(teamsQuery.error);
    return (
      <ErrorState message={parsed.message} requestId={parsed.requestId} onRetry={() => void teamsQuery.refetch()} />
    );
  }

  const teams = teamsQuery.data?.items ?? [];

  function startRename(team: Team) {
    setEditingTeamId(team.id);
    setRenameDraft(team.name);
    setRenameError(null);
  }

  async function saveRename(team: Team) {
    const trimmed = renameDraft.trim();
    if (!trimmed) {
      setRenameError("Enter a team name.");
      return;
    }
    if (trimmed === team.name) {
      setEditingTeamId(null);
      setRenameError(null);
      return;
    }

    setRenameError(null);
    try {
      await renameMutation.mutateAsync({ id: team.id, body: { name: trimmed } });
      setEditingTeamId(null);
      showToast({ message: "Team renamed.", variant: "success" });
    } catch (err) {
      if (err instanceof ApiHttpError) {
        if (err.status === 403 && err.parsed.code === "TENANT_READ_ONLY") {
          setEditingTeamId(null);
          return;
        }
        setRenameError(err.parsed.message);
      } else {
        setRenameError("Something went wrong. Please try again.");
      }
    }
  }

  return (
    <div className="space-y-5">
      {canManageTeams ? (
        <div className="flex justify-end">
          <Button type="button" className="min-h-11" disabled={isReadOnly} onClick={() => setNewTeamOpen(true)}>
            <Plus className="h-4 w-4" aria-hidden="true" />
            <span>New team</span>
          </Button>
        </div>
      ) : null}

      {teams.length === 0 ? (
        <EmptyState
          title="No teams yet"
          message="Create a team to group salespeople and assign managers."
          actionLabel={canManageTeams && !isReadOnly ? "New team" : undefined}
          onAction={canManageTeams && !isReadOnly ? () => setNewTeamOpen(true) : undefined}
        />
      ) : (
        <Card>
          <CardHeader>
            <CardTitle>Teams ({teams.length})</CardTitle>
            <CardDescription>Click a team name to view its members.</CardDescription>
          </CardHeader>
          <CardContent className="divide-y divide-border p-0">
            {teams.map((team) => {
              const isExpanded = expandedTeamId === team.id;
              const isEditing = editingTeamId === team.id;

              return (
                <div key={team.id} className="px-5 py-4 space-y-3">
                  <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                    {isEditing ? (
                      <div className="flex-1 space-y-1.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <Input
                            aria-label="Team name"
                            value={renameDraft}
                            maxLength={80}
                            disabled={isReadOnly || renameMutation.isPending}
                            onChange={(e) => setRenameDraft(e.target.value)}
                            aria-invalid={renameError ? "true" : "false"}
                            aria-describedby={renameError ? `rename-error-${team.id}` : undefined}
                            className="min-h-11 max-w-xs"
                          />
                          <Button
                            type="button"
                            size="sm"
                            className="min-h-11"
                            disabled={isReadOnly || renameMutation.isPending}
                            onClick={() => saveRename(team)}
                          >
                            {renameMutation.isPending ? "Saving…" : "Save"}
                          </Button>
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            className="min-h-11"
                            disabled={renameMutation.isPending}
                            onClick={() => {
                              setEditingTeamId(null);
                              setRenameError(null);
                            }}
                          >
                            Cancel
                          </Button>
                        </div>
                        {renameError ? (
                          <p id={`rename-error-${team.id}`} className="text-xs font-medium text-danger">
                            {renameError}
                          </p>
                        ) : null}
                      </div>
                    ) : (
                      <div className="flex items-center gap-2 min-w-0">
                        <button
                          type="button"
                          aria-expanded={isExpanded}
                          onClick={() => setExpandedTeamId((prev) => (prev === team.id ? null : team.id))}
                          className="inline-flex min-h-11 items-center gap-2 rounded-md px-1.5 text-left font-medium text-ink hover:text-brand-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 cursor-pointer"
                        >
                          {isExpanded ? (
                            <ChevronDown className="h-4 w-4 shrink-0 text-ink-muted" aria-hidden="true" />
                          ) : (
                            <ChevronRight className="h-4 w-4 shrink-0 text-ink-muted" aria-hidden="true" />
                          )}
                          <span className="truncate">{team.name}</span>
                        </button>
                        <Badge variant="secondary">
                          {team.memberCount} {team.memberCount === 1 ? "member" : "members"}
                        </Badge>
                      </div>
                    )}

                    {canManageTeams && !isEditing ? (
                      <div className="flex flex-wrap gap-2">
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          className="min-h-11"
                          disabled={isReadOnly}
                          onClick={() => startRename(team)}
                        >
                          <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Rename</span>
                        </Button>
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          className="min-h-11"
                          disabled={isReadOnly}
                          onClick={() => setEditMembersTeam(team)}
                        >
                          <Users className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Edit members</span>
                        </Button>
                      </div>
                    ) : null}
                  </div>

                  {isExpanded ? (
                    <div className="pl-6">
                      <ExpandedTeamMembers tenantId={tenantId} team={team} />
                    </div>
                  ) : null}
                </div>
              );
            })}
          </CardContent>
        </Card>
      )}

      {canManageTeams ? (
        <>
          <NewTeamDialog tenantId={tenantId} open={newTeamOpen} onOpenChange={setNewTeamOpen} />
          <EditTeamMembersDialog
            tenantId={tenantId}
            team={editMembersTeam}
            onOpenChange={(open) => !open && setEditMembersTeam(null)}
          />
        </>
      ) : null}
    </div>
  );
}
