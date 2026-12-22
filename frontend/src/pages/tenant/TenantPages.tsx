import { Link, useParams } from "react-router";
import { Button } from "@/components/ui/button";
import { PlaceholderCard } from "@/pages/PlaceholderCard";

export function LeadsPage() {
  const { tenantId = "demo" } = useParams();
  return (
    <PlaceholderCard title="Leads" section="Leads" description="Central lead database list placeholder.">
      <div className="flex flex-wrap gap-3">
        <Button asChild className="min-h-11">
          <Link to={`/t/${tenantId}/leads/new`}>New lead</Link>
        </Button>
        <Button variant="outline" asChild className="min-h-11">
          <Link to={`/t/${tenantId}/leads/lead-101`}>View sample lead</Link>
        </Button>
      </div>
    </PlaceholderCard>
  );
}

export function LeadNewPage() {
  const { tenantId = "demo" } = useParams();
  return (
    <PlaceholderCard title="New Lead" section="Leads" description="Manual lead entry form placeholder.">
      <Button variant="outline" asChild className="min-h-11">
        <Link to={`/t/${tenantId}/leads`}>Back to leads</Link>
      </Button>
    </PlaceholderCard>
  );
}

export function LeadDetailPage() {
  const { tenantId = "demo", leadId = "lead-101" } = useParams();
  return (
    <PlaceholderCard
      title={`Lead ${leadId}`}
      section="Lead Detail"
      description="Lead profile, activity timeline, follow-ups, and enquiries placeholder."
    >
      <Button variant="outline" asChild className="min-h-11">
        <Link to={`/t/${tenantId}/leads`}>Back to leads</Link>
      </Button>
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

export function EmployeesPage() {
  return (
    <PlaceholderCard
      title="Employees"
      section="Team"
      description="Workspace members, invitations, roles, and teams management placeholder."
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

export function SettingsPage() {
  return (
    <PlaceholderCard
      title="Settings"
      section="Workspace"
      description="Business profile, timezone, lead sources, lost reasons, and security settings placeholder."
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

export function ProfilePage() {
  return (
    <PlaceholderCard
      title="Profile"
      section="Account"
      description="Personal details, password change, MFA setup, and active sessions placeholder."
    />
  );
}
