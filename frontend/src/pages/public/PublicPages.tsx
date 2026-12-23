import { Link } from "react-router";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { useDocumentTitle } from "@/lib/use-document-title";

interface AuthShellProps {
  title: string;
  description: string;
  children?: React.ReactNode;
}

function AuthPlaceholderShell({ title, description, children }: AuthShellProps) {
  useDocumentTitle(title);

  return (
    <main className="min-h-screen bg-surface-muted text-ink flex items-center justify-center p-4">
      <Card className="w-full max-w-md">
        <CardHeader>
          <p className="text-xs font-semibold uppercase tracking-wide text-brand-600">Click 72 CRM</p>
          <CardTitle className="text-xl">{title}</CardTitle>
          <CardDescription>{description}</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {children}
          <div className="flex flex-wrap gap-2 border-t border-border pt-4 text-sm">
            <Button variant="outline" size="sm" asChild className="min-h-11">
              <Link to="/login">Login</Link>
            </Button>
            <Button variant="outline" size="sm" asChild className="min-h-11">
              <Link to="/register">Register</Link>
            </Button>
            <Button variant="outline" size="sm" asChild className="min-h-11">
              <Link to="/forgot-password">Forgot password</Link>
            </Button>
          </div>
        </CardContent>
      </Card>
    </main>
  );
}

export function AcceptInvitePage() {
  return (
    <AuthPlaceholderShell title="Accept invitation" description="Placeholder team invitation acceptance screen." />
  );
}
