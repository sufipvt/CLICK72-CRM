import { Link, useParams } from "react-router";
import { Button } from "@/components/ui/button";
import { useCan } from "@/features/auth/use-can";
import { PlaceholderCard } from "@/pages/PlaceholderCard";

export function LeadsPage() {
  const { tenantId = "demo" } = useParams();
  const canCreateLead = useCan("lead.create");
  return (
    <PlaceholderCard title="Leads" section="Leads" description="Central lead database list placeholder.">
      {canCreateLead ? (
        <div className="flex flex-wrap gap-3">
          <Button asChild className="min-h-11">
            <Link to={`/t/${tenantId}/leads/new`}>Add lead</Link>
          </Button>
        </div>
      ) : null}
    </PlaceholderCard>
  );
}

export function FollowUpsPage() {
  return (
    <PlaceholderCard
      title="Follow-ups"
      section="Follow-ups"
      description="Today, overdue, upcoming, completed, and calendar follow-up views placeholder."
    />
  );
}

export function ReportsPage() {
  return (
    <PlaceholderCard
      title="Reports"
      section="Analytics"
      description="Conversion, source, employee, follow-up, and call reports placeholder."
    />
  );
}

export function IntegrationsPage() {
  return (
    <PlaceholderCard
      title="Integrations"
      section="Lead Capture"
      description="Website, Google Ads, Zapier/Pabbly webhooks, and delivery logs placeholder."
    />
  );
}

export function NotificationsPage() {
  return (
    <PlaceholderCard
      title="Notifications"
      section="Inbox"
      description="In-app follow-up reminders and assignment alerts placeholder."
    />
  );
}
