import { Building2, ShieldAlert } from "lucide-react";
import { Link } from "react-router";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { useLogoutMutation } from "@/features/auth/use-auth";
import { useMe } from "@/features/auth/use-me";
import { useDocumentTitle } from "@/lib/use-document-title";

interface MfaSetupRequiredBlockProps {
  tenantId: string;
  businessName: string;
}

export function MfaSetupRequiredBlock({ tenantId, businessName }: MfaSetupRequiredBlockProps) {
  useDocumentTitle("Two-step login required");

  const { memberships } = useMe();
  const logoutMutation = useLogoutMutation();
  const otherBusinesses = memberships.filter((m) => m.tenantId !== tenantId);

  return (
    <main className="min-h-screen w-full overflow-x-hidden bg-surface-muted text-ink flex items-center justify-center p-4">
      <Card role="alert" className="w-full min-w-0 max-w-md">
        <CardHeader className="text-center">
          <div className="mx-auto mb-2 flex h-11 w-11 items-center justify-center rounded-full bg-warning/15 text-warning">
            <ShieldAlert className="h-5 w-5" aria-hidden="true" />
          </div>
          <CardTitle className="text-xl">Two-step login required</CardTitle>
          <CardDescription>{businessName} requires two-step login. Turn it on to continue.</CardDescription>
        </CardHeader>

        <CardContent className="space-y-4">
          <Button asChild className="min-h-11 w-full">
            <Link to={`/t/${tenantId}/profile?section=two-step`}>Turn on two-step login</Link>
          </Button>

          {otherBusinesses.length > 0 ? (
            <div className="space-y-2 border-t border-border pt-4">
              <p className="text-xs font-medium text-ink-muted">Switch to another business</p>
              <div className="space-y-2">
                {otherBusinesses.map((m) => (
                  <Link
                    key={m.tenantId}
                    to={`/t/${m.tenantId}/dashboard`}
                    className="flex min-h-11 items-center justify-between gap-2 rounded-md border border-border bg-surface px-3 py-2 text-sm hover:bg-surface-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500"
                  >
                    <span className="flex items-center gap-2 min-w-0">
                      <Building2 className="h-4 w-4 shrink-0 text-ink-muted" aria-hidden="true" />
                      <span className="truncate font-medium text-ink">{m.tenantName}</span>
                    </span>
                    <Badge variant="secondary" className="capitalize">
                      {m.role}
                    </Badge>
                  </Link>
                ))}
              </div>
            </div>
          ) : null}

          <div className="border-t border-border pt-3">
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
        </CardContent>
      </Card>
    </main>
  );
}
