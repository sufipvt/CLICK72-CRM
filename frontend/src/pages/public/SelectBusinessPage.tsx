import { Building2, ChevronRight } from "lucide-react";
import { Link, Navigate, useLocation } from "react-router";
import { ErrorState } from "@/components/states/ErrorState";
import { LoadingState } from "@/components/states/LoadingState";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { useLogoutMutation } from "@/features/auth/use-auth";
import { useMe } from "@/features/auth/use-me";
import { parseApiError } from "@/lib/api-error";
import { useDocumentTitle } from "@/lib/use-document-title";

export function SelectBusinessPage() {
  useDocumentTitle("Choose a business");

  const location = useLocation();
  const { authStatus, user, memberships, error, refetch } = useMe();
  const logoutMutation = useLogoutMutation();

  if (authStatus === "loading") {
    return (
      <main className="min-h-screen bg-surface-muted text-ink flex items-center justify-center p-4">
        <div className="w-full max-w-md">
          <LoadingState label="Loading your businesses..." />
        </div>
      </main>
    );
  }

  if (authStatus === "unauthenticated" || authStatus === "mfa_required") {
    return <Navigate to="/login" replace />;
  }

  if (authStatus === "error") {
    const parsed = parseApiError(error);
    return (
      <main className="min-h-screen bg-surface-muted text-ink flex items-center justify-center p-4">
        <div className="w-full max-w-md">
          <ErrorState message={parsed.message} requestId={parsed.requestId} onRetry={() => void refetch()} />
        </div>
      </main>
    );
  }

  if (memberships.length === 1) {
    return <Navigate to={`/t/${memberships[0].tenantId}/dashboard`} replace />;
  }

  return (
    <main className="min-h-screen bg-surface-muted text-ink flex items-center justify-center p-4">
      <Card className="w-full max-w-md">
        <CardHeader>
          <p className="text-xs font-semibold uppercase tracking-wide text-brand-600">Click 72 CRM</p>
          <CardTitle className="text-xl">Choose a business</CardTitle>
          <CardDescription>
            {user ? `Signed in as ${user.name} (${user.email})` : "Select a workspace to open."}
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {memberships.length === 0 ? (
            <div className="space-y-4">
              <p className="text-sm text-ink-muted">You&apos;re not part of any business yet.</p>
              <Button
                type="button"
                variant="outline"
                className="min-h-11 w-full"
                disabled={logoutMutation.isPending}
                onClick={() => logoutMutation.mutate()}
              >
                {logoutMutation.isPending ? "Signing out…" : "Sign out"}
              </Button>
            </div>
          ) : (
            <div className="space-y-2">
              {memberships.map((m) => (
                <Link
                  key={m.tenantId}
                  to={`/t/${m.tenantId}/dashboard`}
                  state={location.state}
                  className="flex min-h-14 items-center justify-between gap-3 rounded-md border border-border bg-surface px-3.5 py-2.5 transition-colors hover:bg-surface-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 focus-visible:ring-offset-2"
                >
                  <div className="flex min-w-0 items-center gap-3">
                    <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md bg-brand-50 text-brand-600">
                      <Building2 className="h-4 w-4" aria-hidden="true" />
                    </div>
                    <div className="min-w-0">
                      <p className="truncate text-sm font-semibold text-ink">{m.tenantName}</p>
                      <Badge variant="secondary" className="mt-1 capitalize">
                        {m.role}
                      </Badge>
                    </div>
                  </div>
                  <ChevronRight className="h-4 w-4 shrink-0 text-ink-muted" aria-hidden="true" />
                </Link>
              ))}
              <div className="border-t border-border pt-3">
                <Button
                  type="button"
                  variant="ghost"
                  className="min-h-11 w-full"
                  disabled={logoutMutation.isPending}
                  onClick={() => logoutMutation.mutate()}
                >
                  {logoutMutation.isPending ? "Signing out…" : "Sign out"}
                </Button>
              </div>
            </div>
          )}
        </CardContent>
      </Card>
    </main>
  );
}
