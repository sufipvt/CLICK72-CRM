import { useState } from "react";
import { useParams } from "react-router";
import { EmptyState } from "@/components/states/EmptyState";
import { ErrorState } from "@/components/states/ErrorState";
import { LoadingState } from "@/components/states/LoadingState";
import { PlaceholderCard } from "@/pages/PlaceholderCard";

export function DashboardPage() {
  const { tenantId = "demo" } = useParams();
  const [retryCount, setRetryCount] = useState(0);

  return (
    <div className="mx-auto w-full max-w-5xl space-y-6">
      <PlaceholderCard
        title="Dashboard"
        section={`Workspace · ${tenantId}`}
        description="Placeholder dashboard for owners, managers, and salespeople. Below are the shared state components for review."
      />

      <section aria-label="Shared state component previews" className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <LoadingState label="Dashboard loading preview" />
        <EmptyState
          title="No leads assigned yet"
          message="New leads captured or created in this workspace will appear here."
          actionLabel="Add lead"
        />
        <ErrorState
          message="Unable to load summary metrics right now."
          requestId={`req_preview_0${retryCount}`}
          onRetry={() => setRetryCount((n) => n + 1)}
        />
      </section>
    </div>
  );
}
