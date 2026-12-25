import { UserPlus } from "lucide-react";
import { useState } from "react";
import { NavLink, Outlet, useParams } from "react-router";
import { Button } from "@/components/ui/button";
import { useCan } from "@/features/auth/use-can";
import { useReadOnly } from "@/features/tenant/tenant-api";
import { cn } from "@/lib/utils";
import { InviteDialog } from "./InviteDialog";

export function EmployeesLayout() {
  const { tenantId = "" } = useParams();
  const canViewMembers = useCan("user.view");
  const canInvite = useCan("user.invite");
  const isReadOnly = useReadOnly();
  const [inviteOpen, setInviteOpen] = useState(false);

  const tabs = [
    { label: "Members", to: `/t/${tenantId}/employees`, end: true, visible: canViewMembers },
    { label: "Invitations", to: `/t/${tenantId}/employees/invitations`, end: false, visible: canInvite },
    { label: "Teams", to: `/t/${tenantId}/employees/teams`, end: false, visible: true },
  ].filter((tab) => tab.visible);

  return (
    <div className="mx-auto w-full max-w-5xl space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="space-y-1">
          <h1 className="text-2xl font-semibold tracking-tight text-ink">Employees</h1>
          <p className="text-sm text-ink-muted">Manage workspace members, invitations, roles, and teams.</p>
        </div>

        {canInvite ? (
          <Button
            type="button"
            className="min-h-11 self-start"
            disabled={isReadOnly}
            onClick={() => setInviteOpen(true)}
          >
            <UserPlus className="h-4 w-4" aria-hidden="true" />
            <span>Invite teammate</span>
          </Button>
        ) : null}
      </div>

      <nav aria-label="Team sections" className="flex flex-wrap gap-1 border-b border-border">
        {tabs.map((tab) => (
          <NavLink
            key={tab.to}
            to={tab.to}
            end={tab.end}
            className={({ isActive }) =>
              cn(
                "inline-flex min-h-11 items-center border-b-2 px-3 py-2 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 rounded-t-sm",
                isActive ? "border-brand-500 text-brand-600" : "border-transparent text-ink-muted hover:text-ink",
              )
            }
          >
            {tab.label}
          </NavLink>
        ))}
      </nav>

      <Outlet />

      {canInvite ? <InviteDialog open={inviteOpen} onOpenChange={setInviteOpen} /> : null}
    </div>
  );
}
