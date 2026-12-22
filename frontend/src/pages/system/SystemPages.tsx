import { StatusPage } from "@/pages/system/StatusPage";

export function ForbiddenPage() {
  return <StatusPage code="403" title="Access denied" description="You do not have permission to view this page." />;
}

export function NotFoundPage() {
  return (
    <StatusPage
      code="404"
      title="Page not found"
      description="The page you are looking for does not exist or has been moved."
    />
  );
}

export function ErrorPage() {
  return (
    <StatusPage
      code="500"
      title="Something went wrong"
      description="An unexpected error occurred. Please try again in a moment."
    />
  );
}

export function MaintenancePage() {
  return (
    <StatusPage
      code="503"
      title="Scheduled maintenance"
      description="Click 72 CRM is undergoing brief maintenance and will be back shortly."
    />
  );
}
