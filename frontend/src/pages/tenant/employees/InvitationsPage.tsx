import { RotateCw, Trash2, UserPlus } from "lucide-react";
import { useState } from "react";
import { useParams } from "react-router";
import { EmptyState } from "@/components/states/EmptyState";
import { ErrorState } from "@/components/states/ErrorState";
import { LoadingState } from "@/components/states/LoadingState";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { showToast } from "@/components/ui/toast";
import { useCan, useCurrentMembership } from "@/features/auth/use-can";
import {
  formatBusinessDate,
  type Invitation,
  useInvitations,
  useResendInvitation,
  useRevokeInvitation,
} from "@/features/team/team-api";
import { useReadOnly } from "@/features/tenant/tenant-api";
import { ApiHttpError, parseApiError } from "@/lib/api-error";
import { useDocumentTitle } from "@/lib/use-document-title";
import { EmployeeStatusCard } from "./EmployeeStatusCard";
import { InviteDialog } from "./InviteDialog";

const ROLE_LABELS = {
  owner: "Owner",
  manager: "Manager",
  salesperson: "Salesperson",
} as const;

export function InvitationsPage() {
  useDocumentTitle("Invitations");

  const { tenantId = "" } = useParams();
  const canInvite = useCan("user.invite");
  const isReadOnly = useReadOnly();
  const currentMembership = useCurrentMembership();

  const invitationsQuery = useInvitations(tenantId, canInvite);
  const resendMutation = useResendInvitation(tenantId);
  const revokeMutation = useRevokeInvitation(tenantId);

  const [inviteOpen, setInviteOpen] = useState(false);
  const [resendingId, setResendingId] = useState<string | null>(null);
  const [revokeTarget, setRevokeTarget] = useState<Invitation | null>(null);
  const [rowError, setRowError] = useState<string | null>(null);

  if (!canInvite) {
    return (
      <EmployeeStatusCard
        code="403"
        title="Invitations unavailable"
        description="Only business owners can manage invitations. You can still view teams."
        actionLabel="View teams"
        actionTo={`/t/${tenantId}/employees/teams`}
      />
    );
  }

  if (invitationsQuery.isPending) {
    return <LoadingState label="Loading invitations..." />;
  }

  if (invitationsQuery.isError) {
    const parsed = parseApiError(invitationsQuery.error);
    return (
      <ErrorState
        message={parsed.message}
        requestId={parsed.requestId}
        onRetry={() => void invitationsQuery.refetch()}
      />
    );
  }

  const invitations = invitationsQuery.data?.items ?? [];
  const timezone = currentMembership?.timezone ?? "UTC";

  async function handleResend(invitation: Invitation) {
    setRowError(null);
    setResendingId(invitation.id);

    try {
      await resendMutation.mutateAsync(invitation.id);
      showToast({ message: `New invitation sent to ${invitation.email}.`, variant: "success" });
    } catch (err) {
      if (err instanceof ApiHttpError) {
        if (err.status === 403 && err.parsed.code === "TENANT_READ_ONLY") {
          return;
        }
        setRowError(err.parsed.message);
      } else {
        setRowError("Something went wrong. Please try again.");
      }
    } finally {
      setResendingId(null);
    }
  }

  async function handleConfirmRevoke() {
    if (!revokeTarget) return;
    setRowError(null);

    try {
      await revokeMutation.mutateAsync(revokeTarget.id);
      showToast({ message: `Invitation for ${revokeTarget.email} revoked.`, variant: "success" });
      setRevokeTarget(null);
    } catch (err) {
      setRevokeTarget(null);
      if (err instanceof ApiHttpError) {
        if (err.status === 403 && err.parsed.code === "TENANT_READ_ONLY") {
          return;
        }
        setRowError(err.parsed.message);
      } else {
        setRowError("Something went wrong. Please try again.");
      }
    }
  }

  function formatExpiry(expiresAt: string) {
    const past = new Date(expiresAt).getTime() <= Date.now();
    return past ? "Expired" : formatBusinessDate(expiresAt, timezone, true);
  }

  return (
    <div className="space-y-4">
      {rowError ? (
        <div role="alert" className="rounded-md border border-danger/30 bg-danger/10 px-3 py-2.5 text-sm text-danger">
          {rowError}
        </div>
      ) : null}

      {invitations.length === 0 ? (
        <EmptyState
          title="No open invitations"
          message="Invite a teammate by email to bring them into this business."
          actionLabel={!isReadOnly ? "Invite teammate" : undefined}
          onAction={!isReadOnly ? () => setInviteOpen(true) : undefined}
        />
      ) : (
        <>
          {/* Laptop / tablet table */}
          <Card className="hidden md:block overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-left text-sm">
                <thead className="border-b border-border bg-surface-muted/60 text-xs font-medium text-ink-muted">
                  <tr>
                    <th scope="col" className="px-4 py-3">
                      Email
                    </th>
                    <th scope="col" className="px-4 py-3">
                      Role
                    </th>
                    <th scope="col" className="px-4 py-3">
                      Team
                    </th>
                    <th scope="col" className="px-4 py-3">
                      Invited by
                    </th>
                    <th scope="col" className="px-4 py-3">
                      Expires
                    </th>
                    <th scope="col" className="px-4 py-3 text-right">
                      Actions
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {invitations.map((inv) => {
                    const expired = new Date(inv.expiresAt).getTime() <= Date.now();
                    const busy = resendingId === inv.id;
                    return (
                      <tr key={inv.id} className="hover:bg-surface-muted/40">
                        <td className="px-4 py-3 font-medium text-ink">{inv.email}</td>
                        <td className="px-4 py-3">{ROLE_LABELS[inv.role]}</td>
                        <td className="px-4 py-3 text-ink-muted">{inv.team?.name ?? "—"}</td>
                        <td className="px-4 py-3 text-ink-muted">{inv.invitedByName ?? "—"}</td>
                        <td className="px-4 py-3">
                          {expired ? (
                            <Badge variant="destructive">Expired</Badge>
                          ) : (
                            <span className="text-ink-muted">{formatExpiry(inv.expiresAt)}</span>
                          )}
                        </td>
                        <td className="px-4 py-3">
                          <div className="flex justify-end gap-2">
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              className="min-h-10"
                              disabled={isReadOnly || busy}
                              onClick={() => handleResend(inv)}
                            >
                              <RotateCw className="h-3.5 w-3.5" aria-hidden="true" />
                              <span>{busy ? "Sending…" : "Resend"}</span>
                            </Button>
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              className="min-h-10 text-danger hover:text-danger"
                              disabled={isReadOnly || busy}
                              onClick={() => setRevokeTarget(inv)}
                            >
                              <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                              <span>Revoke</span>
                            </Button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </Card>

          {/* Phone cards (< 768 px) */}
          <div className="space-y-3 md:hidden">
            {invitations.map((inv) => {
              const expired = new Date(inv.expiresAt).getTime() <= Date.now();
              const busy = resendingId === inv.id;
              return (
                <Card key={inv.id}>
                  <CardContent className="p-4 space-y-3">
                    <div className="space-y-1">
                      <p className="break-all font-medium text-ink">{inv.email}</p>
                      <div className="flex flex-wrap items-center gap-2 text-xs text-ink-muted">
                        <span className="font-medium text-ink">{ROLE_LABELS[inv.role]}</span>
                        {inv.team ? (
                          <>
                            <span>·</span>
                            <span>{inv.team.name}</span>
                          </>
                        ) : null}
                        {inv.invitedByName ? (
                          <>
                            <span>·</span>
                            <span>By {inv.invitedByName}</span>
                          </>
                        ) : null}
                      </div>
                      <p className="text-xs text-ink-muted">
                        Expires:{" "}
                        {expired ? (
                          <Badge variant="destructive" className="ml-1">
                            Expired
                          </Badge>
                        ) : (
                          formatExpiry(inv.expiresAt)
                        )}
                      </p>
                    </div>

                    <div className="flex flex-wrap gap-2">
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        className="min-h-11 flex-1"
                        disabled={isReadOnly || busy}
                        onClick={() => handleResend(inv)}
                      >
                        <RotateCw className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>{busy ? "Sending…" : "Resend"}</span>
                      </Button>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        className="min-h-11 flex-1 text-danger hover:text-danger"
                        disabled={isReadOnly || busy}
                        onClick={() => setRevokeTarget(inv)}
                      >
                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Revoke</span>
                      </Button>
                    </div>
                  </CardContent>
                </Card>
              );
            })}
          </div>

          <div className="flex justify-end pt-1">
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
        </>
      )}

      <InviteDialog open={inviteOpen} onOpenChange={setInviteOpen} />

      <Dialog open={revokeTarget !== null} onOpenChange={(open) => !open && setRevokeTarget(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Revoke invitation</DialogTitle>
            <DialogDescription>
              Revoke the invitation for {revokeTarget?.email}? Its link will stop working right away.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              className="min-h-11"
              disabled={revokeMutation.isPending}
              onClick={() => setRevokeTarget(null)}
            >
              Cancel
            </Button>
            <Button
              type="button"
              variant="destructive"
              className="min-h-11"
              disabled={revokeMutation.isPending || isReadOnly}
              onClick={handleConfirmRevoke}
            >
              {revokeMutation.isPending ? "Revoking…" : "Revoke"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
