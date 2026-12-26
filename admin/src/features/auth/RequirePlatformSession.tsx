import { Navigate, Outlet, useLocation } from "react-router";
import { ErrorState } from "@/components/states/ErrorState";
import { LoadingState } from "@/components/states/LoadingState";
import { buildAdminLoginRedirectUrl } from "@/features/auth/next-path";
import { usePlatformMe } from "@/features/auth/use-platform-me";
import { parseApiError } from "@/lib/api-error";
import { isPlatformIntentionalLogout } from "@/lib/query-client";

export function RequirePlatformSession() {
  const location = useLocation();
  const { authStatus, error, refetch } = usePlatformMe();

  if (authStatus === "loading") {
    return (
      <div className="mx-auto w-full max-w-5xl p-4 md:p-6">
        <LoadingState label="Checking staff session..." />
      </div>
    );
  }

  if (authStatus === "unauthenticated") {
    const target = isPlatformIntentionalLogout()
      ? "/login"
      : buildAdminLoginRedirectUrl(location.pathname, location.search);
    return <Navigate to={target} replace />;
  }

  if (authStatus === "mfa_required") {
    return <Navigate to={buildAdminLoginRedirectUrl(location.pathname, location.search)} replace />;
  }

  if (authStatus === "not_reachable") {
    const parsed = parseApiError(error);
    return (
      <div className="mx-auto w-full max-w-md p-4 md:p-6">
        <ErrorState
          message="We couldn't reach the admin service from this network."
          requestId={parsed.requestId}
          onRetry={() => void refetch()}
        />
      </div>
    );
  }

  if (authStatus === "error") {
    const parsed = parseApiError(error);
    return (
      <div className="mx-auto w-full max-w-md p-4 md:p-6">
        <ErrorState message={parsed.message} requestId={parsed.requestId} onRetry={() => void refetch()} />
      </div>
    );
  }

  return <Outlet />;
}
