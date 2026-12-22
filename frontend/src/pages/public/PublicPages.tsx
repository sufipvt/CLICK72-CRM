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

export function LoginPage() {
  return (
    <AuthPlaceholderShell
      title="Sign in"
      description="Placeholder login screen. Authentication endpoints will be wired after Phase 1."
    >
      <div className="flex flex-col gap-2">
        <Button asChild className="min-h-11 w-full">
          <Link to="/t/demo/dashboard">Open workspace shell</Link>
        </Button>
      </div>
    </AuthPlaceholderShell>
  );
}

export function RegisterPage() {
  return <AuthPlaceholderShell title="Create account" description="Placeholder business registration screen." />;
}

export function VerifyEmailPage() {
  return (
    <AuthPlaceholderShell title="Verify email" description="Placeholder email verification confirmation screen." />
  );
}

export function ForgotPasswordPage() {
  return <AuthPlaceholderShell title="Forgot password" description="Placeholder password recovery request screen." />;
}

export function ResetPasswordPage() {
  return <AuthPlaceholderShell title="Reset password" description="Placeholder password reset form screen." />;
}

export function AcceptInvitePage() {
  return (
    <AuthPlaceholderShell title="Accept invitation" description="Placeholder team invitation acceptance screen." />
  );
}
