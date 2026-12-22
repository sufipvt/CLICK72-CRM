import { StatusPage } from "@/pages/StatusPage";

export function ForbiddenPage() {
  return (
    <StatusPage
      code="403"
      title="Access denied"
      description="Your staff account does not have permission to view this page."
    />
  );
}

export function NotFoundPage() {
  return <StatusPage code="404" title="Page not found" description="The admin page you requested does not exist." />;
}

export function ErrorPage() {
  return (
    <StatusPage
      code="500"
      title="Something went wrong"
      description="An unexpected error occurred in the admin console."
    />
  );
}
