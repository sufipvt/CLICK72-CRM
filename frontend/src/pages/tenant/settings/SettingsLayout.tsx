import { NavLink, Outlet, useParams } from "react-router";
import { Badge } from "@/components/ui/badge";
import { useCan } from "@/features/auth/use-can";
import { cn } from "@/lib/utils";

export function SettingsLayout() {
  const { tenantId = "" } = useParams();
  const canManage = useCan("settings.manage");

  const tabs = [
    { label: "Business", to: `/t/${tenantId}/settings`, end: true },
    { label: "Lead sources", to: `/t/${tenantId}/settings/lead-sources`, end: false },
    { label: "Lost reasons", to: `/t/${tenantId}/settings/lost-reasons`, end: false },
  ];

  return (
    <div className="mx-auto w-full max-w-4xl space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-ink">Settings</h1>
          <p className="mt-1 text-sm text-ink-muted">Business profile, defaults, lead sources, and lost reasons.</p>
        </div>
        {!canManage ? <Badge variant="secondary">View only</Badge> : null}
      </div>

      <nav aria-label="Settings tabs" className="flex flex-wrap gap-1 border-b border-border pb-px">
        {tabs.map((tab) => (
          <NavLink
            key={tab.to}
            to={tab.to}
            end={tab.end}
            className={({ isActive }) =>
              cn(
                "inline-flex min-h-11 items-center border-b-2 px-4 py-2 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 rounded-t-md",
                isActive
                  ? "border-brand-500 text-brand-600"
                  : "border-transparent text-ink-muted hover:text-ink hover:border-border",
              )
            }
          >
            {tab.label}
          </NavLink>
        ))}
      </nav>

      <Outlet />
    </div>
  );
}
