import { Ban } from "lucide-react";
import { Link } from "react-router";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { useLogoutMutation } from "@/features/auth/use-auth";
import { useMe } from "@/features/auth/use-me";
import { useDocumentTitle } from "@/lib/use-document-title";

export interface SuspendedBlockProps {
  message: string;
}

export function SuspendedBlock({ message }: SuspendedBlockProps) {
  useDocumentTitle("Business suspended");

  const { memberships } = useMe();
  const logoutMutation = useLogoutMutation();

  return (
    <main className="min-h-screen bg-surface-muted text-ink flex items-center justify-center p-4">
      <Card role="alert" className="w-full max-w-md border-danger/30 text-center">
        <CardHeader className="items-center">
          <div className="mb-2 flex h-12 w-12 items-center justify-center rounded-full bg-danger/10 text-danger">
            <Ban className="h-6 w-6" aria-hidden="true" />
          </div>
          <CardTitle className="text-xl">Business account suspended</CardTitle>
          <CardDescription>{message}</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          {memberships.length > 1 ? (
            <Button asChild className="min-h-11 w-full">
              <Link to="/select-business">Switch business</Link>
            </Button>
          ) : null}
          <Button
            type="button"
            variant="outline"
            className="min-h-11 w-full"
            disabled={logoutMutation.isPending}
            onClick={() => logoutMutation.mutate()}
          >
            {logoutMutation.isPending ? "Signing out…" : "Sign out"}
          </Button>
        </CardContent>
      </Card>
    </main>
  );
}
