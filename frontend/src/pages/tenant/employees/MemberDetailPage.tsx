import { ArrowLeft } from "lucide-react";
import { useEffect, useState } from "react";
import { Link, useParams } from "react-router";
import { ErrorState } from "@/components/states/ErrorState";
import { LoadingState } from "@/components/states/LoadingState";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { showToast } from "@/components/ui/toast";
import { isStepUpCancelled, useStepUp } from "@/features/auth/StepUpContext";
import { useCan, useCurrentMembership } from "@/features/auth/use-can";
import { useMe } from "@/features/auth/use-me";
import {
  formatBusinessDate,
  type MemberRole,
  useDeactivateMember,
  useMember,
  useReactivateMember,
  useTeams,
  useUpdateMember,
} from "@/features/team/team-api";
import { useReadOnly } from "@/features/tenant/tenant-api";
import { ApiHttpError, parseApiError } from "@/lib/api-error";
import { useDocumentTitle } from "@/lib/use-document-title";
import { EmployeeStatusCard } from "./EmployeeStatusCard";

const ROLE_LABELS: Record<MemberRole, string> = {
  owner: "Owner",
  manager: "Manager",
  salesperson: "Salesperson",
};

function sameIdSet(a: string[], b: string[]): boolean {
  if (a.length !== b.length) return false;
  const setA = new Set(a);
  return b.every((id) => setA.has(id));
}

export function MemberDetailPage() {
  const { tenantId = "", membershipId = "" } = useParams();
  const canViewMembers = useCan("user.view");
  const canChangeRole = useCan("user.change_role");
  const canDeactivate = useCan("user.deactivate");
  const isReadOnly = useReadOnly();
  const { user: currentUser } = useMe();
  const currentMembership = useCurrentMembership();
  const { withStepUp } = useStepUp();

  const memberQuery = useMember(tenantId, membershipId);
  const teamsQuery = useTeams(tenantId, canChangeRole);
  const updateMutation = useUpdateMember(tenantId, membershipId, currentUser?.id);
  const deactivateMutation = useDeactivateMember(tenantId, membershipId);
  const reactivateMutation = useReactivateMember(tenantId, membershipId);

  const member = memberQuery.data;
  const displayName = member ? member.displayName?.trim() || member.name : undefined;
  useDocumentTitle(displayName ? `${displayName} · Employees` : "Employees");

  const [selectedRole, setSelectedRole] = useState<"" | "manager" | "salesperson">("");
  const [selectedTeamIds, setSelectedTeamIds] = useState<string[]>([]);
  const [actionError, setActionError] = useState<string | null>(null);
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [confirmKind, setConfirmKind] = useState<"deactivate" | "reactivate" | null>(null);
  const [dialogError, setDialogError] = useState<string | null>(null);

  useEffect(() => {
    if (!member) return;
    setSelectedRole(member.role === "owner" ? "" : member.role);
    setSelectedTeamIds(member.teams.map((t) => t.id));
    setActionError(null);
    setFieldError(null);
  }, [member]);

  if (!canViewMembers) {
    return (
      <EmployeeStatusCard
        code="403"
        title="Member details unavailable"
        description="Your role does not have permission to view employees."
        actionLabel="View teams"
        actionTo={`/t/${tenantId}/employees/teams`}
      />
    );
  }

  if (memberQuery.isPending) {
    return <LoadingState label="Loading member details..." />;
  }

  if (memberQuery.isError) {
    if (memberQuery.error instanceof ApiHttpError && memberQuery.error.status === 404) {
      return (
        <EmployeeStatusCard
          code="404"
          title="Member not found"
          description="This team member does not exist or is outside your access scope."
          actionLabel="Back to employees"
          actionTo={`/t/${tenantId}/employees`}
        />
      );
    }
    const parsed = parseApiError(memberQuery.error);
    return (
      <ErrorState message={parsed.message} requestId={parsed.requestId} onRetry={() => void memberQuery.refetch()} />
    );
  }

  if (!member) return null;

  const memberName = member.displayName?.trim() || member.name;
  const isSelf = Boolean(currentUser?.id && member.userId === currentUser.id);
  const timezone = currentMembership?.timezone ?? "UTC";
  const allTeams = teamsQuery.data?.items ?? [];

  const originalTeamIds = member.teams.map((t) => t.id);
  const roleChanged =
    member.role === "owner" ? selectedRole !== "" : selectedRole !== "" && selectedRole !== member.role;
  const teamsChanged = !sameIdSet(selectedTeamIds, originalTeamIds);
  const hasEdits = roleChanged || teamsChanged;

  function toggleTeam(teamId: string) {
    setSelectedTeamIds((prev) => (prev.includes(teamId) ? prev.filter((id) => id !== teamId) : [...prev, teamId]));
  }

  async function handleSaveEdits() {
    if (!hasEdits || !member) return;
    setActionError(null);
    setFieldError(null);

    try {
      await withStepUp(() =>
        updateMutation.mutateAsync({
          ...(roleChanged && selectedRole ? { roleKey: selectedRole } : {}),
          ...(teamsChanged ? { teamIds: selectedTeamIds } : {}),
        }),
      );
      showToast({ message: "Member updated.", variant: "success" });
    } catch (err) {
      if (isStepUpCancelled(err)) return;
      if (err instanceof ApiHttpError) {
        if (err.status === 403 && err.parsed.code === "TENANT_READ_ONLY") {
          return;
        }
        if (err.status === 422 && err.parsed.fieldList.length > 0) {
          setFieldError(err.parsed.fieldList[0]?.message ?? err.parsed.message);
          return;
        }
        setActionError(err.parsed.message);
        return;
      }
      setActionError("Something went wrong. Please try again.");
    }
  }

  async function handleConfirmStatusChange() {
    if (!confirmKind || !member) return;
    setDialogError(null);

    try {
      if (confirmKind === "deactivate") {
        await withStepUp(() => deactivateMutation.mutateAsync());
        showToast({ message: `${memberName} was deactivated.`, variant: "success" });
      } else {
        await withStepUp(() => reactivateMutation.mutateAsync());
        showToast({ message: `${memberName} was reactivated.`, variant: "success" });
      }
      setConfirmKind(null);
    } catch (err) {
      if (isStepUpCancelled(err)) {
        setConfirmKind(null);
        return;
      }
      if (err instanceof ApiHttpError) {
        if (err.status === 403 && err.parsed.code === "TENANT_READ_ONLY") {
          setConfirmKind(null);
          return;
        }
        setDialogError(err.parsed.message);
        return;
      }
      setDialogError("Something went wrong. Please try again.");
    }
  }

  const statusChanging = deactivateMutation.isPending || reactivateMutation.isPending;

  return (
    <div className="space-y-6">
      <div>
        <Button variant="ghost" size="sm" asChild className="min-h-11 px-2">
          <Link to={`/t/${tenantId}/employees`}>
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            <span>All employees</span>
          </Link>
        </Button>
      </div>

      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="space-y-1">
              <CardTitle className="text-xl">{memberName}</CardTitle>
              <CardDescription>{member.email}</CardDescription>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Badge variant="outline">{ROLE_LABELS[member.role]}</Badge>
              <Badge variant={member.status === "active" ? "default" : "secondary"} className="capitalize">
                {member.status}
              </Badge>
            </div>
          </div>
        </CardHeader>
        <CardContent className="grid grid-cols-1 gap-4 text-sm sm:grid-cols-2">
          <div>
            <p className="text-xs font-medium text-ink-muted">Joined</p>
            <p className="mt-1 text-ink">{formatBusinessDate(member.joinedAt, timezone)}</p>
          </div>
          <div>
            <p className="text-xs font-medium text-ink-muted">Teams</p>
            <div className="mt-1 flex flex-wrap gap-1.5">
              {member.teams.length === 0 ? (
                <span className="text-ink-muted">No teams</span>
              ) : (
                member.teams.map((t) => (
                  <Badge key={t.id} variant="outline" className="gap-1">
                    <span>{t.name}</span>
                    {t.isManager ? <span className="text-brand-600 font-semibold">(Manager)</span> : null}
                  </Badge>
                ))
              )}
            </div>
          </div>
        </CardContent>
      </Card>

      {canChangeRole && !isSelf ? (
        <Card>
          <CardHeader>
            <CardTitle>Role and teams</CardTitle>
            <CardDescription>
              Update this member&apos;s role or assigned teams. Manager tags on kept teams remain intact.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-5">
            {actionError ? (
              <div
                role="alert"
                className="rounded-md border border-danger/30 bg-danger/10 px-3 py-2.5 text-sm text-danger"
              >
                {actionError}
              </div>
            ) : null}

            {fieldError ? (
              <div
                role="alert"
                className="rounded-md border border-danger/30 bg-danger/10 px-3 py-2.5 text-sm text-danger"
              >
                {fieldError}
              </div>
            ) : null}

            <div className="space-y-1.5 max-w-xs">
              <Label htmlFor="member-role-select">Role</Label>
              <Select
                id="member-role-select"
                value={selectedRole}
                disabled={isReadOnly || updateMutation.isPending}
                onChange={(e) => setSelectedRole(e.target.value as "" | "manager" | "salesperson")}
              >
                {member.role === "owner" ? (
                  <option value="" disabled>
                    Owner (keep current)
                  </option>
                ) : null}
                <option value="manager">Manager</option>
                <option value="salesperson">Salesperson</option>
              </Select>
            </div>

            <div className="space-y-2">
              <Label>Teams</Label>
              {member.status !== "active" ? (
                <p className="text-xs text-ink-muted">
                  Deactivated members cannot belong to teams. Reactivate them first.
                </p>
              ) : allTeams.length === 0 ? (
                <p className="text-xs text-ink-muted">No teams created yet.</p>
              ) : (
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  {allTeams.map((team) => {
                    const checked = selectedTeamIds.includes(team.id);
                    return (
                      <label
                        key={team.id}
                        className="flex min-h-11 items-center gap-2.5 rounded-md border border-border px-3 py-2 text-sm cursor-pointer hover:bg-surface-muted/60"
                      >
                        <input
                          type="checkbox"
                          className="h-4 w-4 rounded border-border accent-brand-500"
                          checked={checked}
                          disabled={isReadOnly || updateMutation.isPending || member.status !== "active"}
                          onChange={() => toggleTeam(team.id)}
                        />
                        <span className="truncate text-ink">{team.name}</span>
                      </label>
                    );
                  })}
                </div>
              )}
            </div>

            <div className="flex justify-end">
              <Button
                type="button"
                className="min-h-11"
                disabled={!hasEdits || isReadOnly || updateMutation.isPending}
                onClick={handleSaveEdits}
              >
                {updateMutation.isPending ? "Saving…" : "Save changes"}
              </Button>
            </div>
          </CardContent>
        </Card>
      ) : null}

      {canDeactivate && !isSelf ? (
        <Card>
          <CardHeader>
            <CardTitle>Workspace access</CardTitle>
            <CardDescription>
              {member.status === "active"
                ? "Remove this person's access to this business immediately."
                : "Restore this person's access to the business."}
            </CardDescription>
          </CardHeader>
          <CardContent>
            {member.status === "active" ? (
              <Button
                type="button"
                variant="destructive"
                className="min-h-11"
                disabled={isReadOnly}
                onClick={() => {
                  setDialogError(null);
                  setConfirmKind("deactivate");
                }}
              >
                Deactivate {memberName}
              </Button>
            ) : (
              <Button
                type="button"
                className="min-h-11"
                disabled={isReadOnly}
                onClick={() => {
                  setDialogError(null);
                  setConfirmKind("reactivate");
                }}
              >
                Reactivate {memberName}
              </Button>
            )}
          </CardContent>
        </Card>
      ) : null}

      <Dialog open={confirmKind !== null} onOpenChange={(open) => !open && setConfirmKind(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{confirmKind === "deactivate" ? "Deactivate member" : "Reactivate member"}</DialogTitle>
            <DialogDescription>
              {confirmKind === "deactivate"
                ? `Deactivate ${memberName}? They lose access to this business straight away. Their other businesses aren't affected.`
                : `Reactivate ${memberName}? They come back as ${ROLE_LABELS[member.role]}, in no team.`}
            </DialogDescription>
          </DialogHeader>

          {dialogError ? (
            <div
              role="alert"
              className="rounded-md border border-danger/30 bg-danger/10 px-3 py-2.5 text-sm text-danger"
            >
              {dialogError}
            </div>
          ) : null}

          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              className="min-h-11"
              disabled={statusChanging}
              onClick={() => setConfirmKind(null)}
            >
              Cancel
            </Button>
            <Button
              type="button"
              variant={confirmKind === "deactivate" ? "destructive" : "default"}
              className="min-h-11"
              disabled={statusChanging || isReadOnly}
              onClick={handleConfirmStatusChange}
            >
              {statusChanging
                ? confirmKind === "deactivate"
                  ? "Deactivating…"
                  : "Reactivating…"
                : confirmKind === "deactivate"
                  ? "Deactivate"
                  : "Reactivate"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
