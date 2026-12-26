import { Monitor } from "lucide-react";
import { useState } from "react";
import { useNavigate } from "react-router";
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
import { showToast } from "@/components/ui/toast";
import { useCurrentMembership } from "@/features/auth/use-can";
import {
  formatRelativeTime,
  formatUserAgent,
  type Session,
  useRevokeSessionMutation,
  useSessionsQuery,
  useSignOutOtherSessionsMutation,
} from "@/features/auth/use-security";
import { formatBusinessDate } from "@/features/team/team-api";
import { ApiHttpError, parseApiError } from "@/lib/api-error";

export function DevicesSection() {
  const navigate = useNavigate();
  const currentMembership = useCurrentMembership();
  const timezone = currentMembership?.timezone ?? "UTC";

  const sessionsQuery = useSessionsQuery();
  const revokeMutation = useRevokeSessionMutation();
  const signOutOthersMutation = useSignOutOtherSessionsMutation();

  const [pendingSessionId, setPendingSessionId] = useState<string | null>(null);
  const [confirmOthersOpen, setConfirmOthersOpen] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  if (sessionsQuery.isPending) {
    return <LoadingState label="Loading signed-in devices..." />;
  }

  if (sessionsQuery.isError) {
    const parsed = parseApiError(sessionsQuery.error);
    return (
      <ErrorState message={parsed.message} requestId={parsed.requestId} onRetry={() => void sessionsQuery.refetch()} />
    );
  }

  const sessions = [...(sessionsQuery.data?.items ?? [])].sort((a, b) => Number(b.current) - Number(a.current));
  const otherSessionsCount = sessions.filter((s) => !s.current).length;

  async function handleSignOutOne(session: Session) {
    setActionError(null);
    setPendingSessionId(session.id);

    try {
      await revokeMutation.mutateAsync({ id: session.id, isCurrent: session.current });
      if (session.current) {
        navigate("/login", { replace: true });
        return;
      }
      showToast({ message: "Device signed out.", variant: "success" });
    } catch (err) {
      if (err instanceof ApiHttpError) {
        setActionError(err.parsed.message);
      } else {
        setActionError("Something went wrong. Please try again.");
      }
    } finally {
      setPendingSessionId(null);
    }
  }

  async function handleConfirmSignOutOthers() {
    setActionError(null);
    try {
      const res = await signOutOthersMutation.mutateAsync();
      setConfirmOthersOpen(false);
      showToast({
        message: res.signedOut === 1 ? "Signed out 1 device." : `Signed out ${res.signedOut} devices.`,
        variant: "success",
      });
    } catch (err) {
      setConfirmOthersOpen(false);
      if (err instanceof ApiHttpError) {
        setActionError(err.parsed.message);
      } else {
        setActionError("Something went wrong. Please try again.");
      }
    }
  }

  return (
    <Card>
      <CardHeader>
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div>
            <CardTitle>Devices ({sessions.length})</CardTitle>
            <CardDescription>Browsers and sessions currently signed into your account.</CardDescription>
          </div>
          {otherSessionsCount > 0 ? (
            <Button
              type="button"
              variant="outline"
              className="min-h-11 self-start"
              disabled={signOutOthersMutation.isPending}
              onClick={() => setConfirmOthersOpen(true)}
            >
              Sign out all other devices
            </Button>
          ) : null}
        </div>
      </CardHeader>

      <CardContent className="space-y-4">
        {actionError ? (
          <div role="alert" className="rounded-md border border-danger/30 bg-danger/10 px-3 py-2.5 text-sm text-danger">
            {actionError}
          </div>
        ) : null}

        <div className="divide-y divide-border rounded-md border border-border">
          {sessions.map((session) => {
            const busy = pendingSessionId === session.id;
            return (
              <div key={session.id} className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between">
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <Monitor className="h-4 w-4 shrink-0 text-ink-muted" aria-hidden="true" />
                    <span className="font-medium text-ink break-words">{formatUserAgent(session.userAgent)}</span>
                    {session.current ? <Badge>This device</Badge> : null}
                  </div>
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-ink-muted">
                    <span>Network: {session.ip ?? "Unknown"}</span>
                    <span>Last active: {formatRelativeTime(session.lastSeenAt)}</span>
                    <span>Signed in: {formatBusinessDate(session.createdAt, timezone, true)}</span>
                  </div>
                </div>

                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="min-h-11 self-start sm:self-center"
                  disabled={busy || signOutOthersMutation.isPending}
                  onClick={() => handleSignOutOne(session)}
                >
                  {busy ? "Signing out…" : "Sign out"}
                </Button>
              </div>
            );
          })}
        </div>

        <Dialog
          open={confirmOthersOpen}
          onOpenChange={(open) => !signOutOthersMutation.isPending && setConfirmOthersOpen(open)}
        >
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Sign out all other devices</DialogTitle>
              <DialogDescription>
                This browser stays signed in. All {otherSessionsCount} other{" "}
                {otherSessionsCount === 1 ? "session" : "sessions"} will end right away.
              </DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                className="min-h-11"
                disabled={signOutOthersMutation.isPending}
                onClick={() => setConfirmOthersOpen(false)}
              >
                Cancel
              </Button>
              <Button
                type="button"
                variant="destructive"
                className="min-h-11"
                disabled={signOutOthersMutation.isPending}
                onClick={handleConfirmSignOutOthers}
              >
                {signOutOthersMutation.isPending ? "Signing out…" : "Sign out all other devices"}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </CardContent>
    </Card>
  );
}
