import { Navigate, Outlet, useLocation, useParams } from "react-router";
import { ErrorState } from "@/components/states/ErrorState";
import { LoadingState } from "@/components/states/LoadingState";
import { buildLoginRedirectUrl, sanitizeNextPath } from "@/features/auth/next-path";
import { type MeMembership, useMe } from "@/features/auth/use-me";
import { parseApiError } from "@/lib/api-error";
import { isIntentionalLogout } from "@/lib/query-client";
import { StatusPage } from "@/pages/system/StatusPage";

export function resolvePostLoginPath(memberships: MeMembership[], nextParam?: string | null): string {
  const safeNext = sanitizeNextPath(nextParam);
  if (safeNext) return safeNext;

  if (memberships.length === 1) {
    return `/t/${memberships[0].tenantId}/dashboard`;
  }
  return "/select-business";
}

export function RequireTenantAccess() {
  const { tenantId } = useParams();
  const location = useLocation();
  const { authStatus, memberships, error, refetch } = useMe();

  if (authStatus === "loading") {
    return (
      <div className="mx-auto w-full max-w-5xl p-4 md:p-6">
        <LoadingState label="Checking workspace access..." />
      </div>
    );
  }

  if (authStatus === "unauthenticated") {
    const target = isIntentionalLogout() ? "/login" : buildLoginRedirectUrl(location.pathname, location.search);
    return <Navigate to={target} replace />;
  }

  if (authStatus === "mfa_required") {
    return <Navigate to={buildLoginRedirectUrl(location.pathname, location.search)} replace />;
  }

  if (authStatus === "error") {
    const parsed = parseApiError(error);
    return (
      <div className="mx-auto w-full max-w-md p-4 md:p-6">
        <ErrorState message={parsed.message} requestId={parsed.requestId} onRetry={() => void refetch()} />
      </div>
    );
  }

  const hasMembership = Boolean(tenantId && memberships.some((m) => m.tenantId === tenantId));
  if (!hasMembership) {
    return (
      <StatusPage
        code="404"
        title="Page not found"
        description="The page you are looking for does not exist or has been moved."
      />
    );
  }

  return <Outlet />;
}

export function HomeRedirect() {
  const { authStatus, memberships, error, refetch } = useMe();

  if (authStatus === "loading") {
    return (
      <div className="mx-auto w-full max-w-5xl p-4 md:p-6">
        <LoadingState label="Loading session..." />
      </div>
    );
  }

  if (authStatus === "unauthenticated" || authStatus === "mfa_required") {
    return <Navigate to="/login" replace />;
  }

  if (authStatus === "error") {
    const parsed = parseApiError(error);
    return (
      <div className="mx-auto w-full max-w-md p-4 md:p-6">
        <ErrorState message={parsed.message} requestId={parsed.requestId} onRetry={() => void refetch()} />
      </div>
    );
  }

  return <Navigate to={resolvePostLoginPath(memberships)} replace />;
}
