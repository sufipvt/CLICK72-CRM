import { isRouteErrorResponse, useRouteError } from "react-router";
import { ErrorState } from "@/components/states/ErrorState";
import { parseApiError } from "@/lib/api-error";
import { useDocumentTitle } from "@/lib/use-document-title";
import { StatusPage } from "@/pages/system/StatusPage";

export function RouteErrorBoundary() {
  const error = useRouteError();
  useDocumentTitle("Error");

  if (isRouteErrorResponse(error) && error.status === 404) {
    return (
      <StatusPage
        code="404"
        title="Page not found"
        description="The page you are looking for does not exist or has been moved."
      />
    );
  }

  const parsed = parseApiError(error);
  return (
    <main className="min-h-screen bg-surface-muted text-ink flex items-center justify-center p-4">
      <div className="w-full max-w-md">
        <ErrorState message={parsed.message} requestId={parsed.requestId} onRetry={() => window.location.reload()} />
      </div>
    </main>
  );
}
