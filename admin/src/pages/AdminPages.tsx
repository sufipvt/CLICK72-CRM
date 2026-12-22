import { useState } from "react";
import { Link, useParams } from "react-router";
import { EmptyState } from "@/components/states/EmptyState";
import { ErrorState } from "@/components/states/ErrorState";
import { LoadingState } from "@/components/states/LoadingState";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { useDocumentTitle } from "@/lib/use-document-title";
import { PlaceholderCard } from "@/pages/PlaceholderCard";

export function LoginPage() {
  useDocumentTitle("Staff sign in");

  return (
    <main className="min-h-screen bg-surface-muted text-ink flex items-center justify-center p-4">
      <Card className="w-full max-w-md">
        <CardHeader>
          <p className="text-xs font-semibold uppercase tracking-wide text-brand-600">Click 72 Platform Admin</p>
          <CardTitle className="text-xl">Staff sign in</CardTitle>
          <CardDescription>
            Placeholder staff authentication screen. Mandatory MFA will be wired in Phase 7.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <Button asChild className="min-h-11 w-full">
            <Link to="/overview">Open admin shell</Link>
          </Button>
        </CardContent>
      </Card>
    </main>
  );
}

export function OverviewPage() {
  const [retryCount, setRetryCount] = useState(0);

  return (
    <div className="mx-auto w-full max-w-5xl space-y-6">
      <PlaceholderCard
        title="Platform Overview"
        section="Summary"
        description="Aggregate tenant counts, subscription status, and platform health placeholder. No customer lead data is shown."
      />

      <section aria-label="Shared state component previews" className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <LoadingState label="Admin overview loading preview" />
        <EmptyState
          title="No active announcements"
          message="Published platform notices for businesses will appear here."
          actionLabel="Create announcement"
        />
        <ErrorState
          message="Unable to load platform metrics right now."
          requestId={`req_admin_0${retryCount}`}
          onRetry={() => setRetryCount((n) => n + 1)}
        />
      </section>
    </div>
  );
}

export function TenantsPage() {
  return (
    <PlaceholderCard
      title="Tenants"
      section="Directory"
      description="Businesses directory with metadata and aggregate usage counts only (no lead PII)."
    >
      <Button variant="outline" asChild className="min-h-11">
        <Link to="/tenants/demo-tenant">Inspect sample tenant</Link>
      </Button>
    </PlaceholderCard>
  );
}

export function TenantDetailPage() {
  const { tenantId = "demo-tenant" } = useParams();

  return (
    <PlaceholderCard
      title={`Tenant ${tenantId}`}
      section="Tenant Metadata"
      description="Subscription status, aggregate counts, and integration health placeholder (no lead data)."
    >
      <Button variant="outline" asChild className="min-h-11">
        <Link to="/tenants">Back to tenants</Link>
      </Button>
    </PlaceholderCard>
  );
}

export function SupportGrantsPage() {
  return (
    <PlaceholderCard
      title="Support Grants"
      section="Access Control"
      description="Time-boxed, owner-approved support access requests and active grant audit trail placeholder."
    />
  );
}

export function PlansPage() {
  return (
    <PlaceholderCard
      title="Plans"
      section="Billing"
      description="Subscription tiers, pricing, and feature limits configuration placeholder."
    />
  );
}

export function AnnouncementsPage() {
  return (
    <PlaceholderCard
      title="Announcements"
      section="Communications"
      description="System-wide customer workspace announcements placeholder."
    />
  );
}

export function HealthPage() {
  return (
    <PlaceholderCard
      title="Platform Health"
      section="Operations"
      description="BullMQ queue depth, reminder dispatch lag, and webhook failure rates placeholder."
    />
  );
}

export function FeatureFlagsPage() {
  return (
    <PlaceholderCard
      title="Feature Flags"
      section="Rollout"
      description="Global and per-tenant feature flag controls placeholder."
    />
  );
}

export function AuditLogPage() {
  return (
    <PlaceholderCard
      title="Platform Audit Log"
      section="Security"
      description="Immutable Click 72 staff action log placeholder."
    />
  );
}
