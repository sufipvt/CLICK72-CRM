import {
  Activity,
  Building2,
  CreditCard,
  Flag,
  KeyRound,
  LayoutDashboard,
  LogOut,
  Megaphone,
  Menu,
  ScrollText,
  ShieldAlert,
} from "lucide-react";
import { useState } from "react";
import { NavLink, Outlet } from "react-router";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { usePlatformLogoutMutation } from "@/features/auth/use-platform-auth";
import { type StaffRole, usePlatformMe } from "@/features/auth/use-platform-me";
import { cn } from "@/lib/utils";

interface AdminNavItem {
  label: string;
  to: string;
  icon: typeof LayoutDashboard;
}

const ADMIN_NAV: AdminNavItem[] = [
  { label: "Overview", to: "/overview", icon: LayoutDashboard },
  { label: "Tenants", to: "/tenants", icon: Building2 },
  { label: "Support Grants", to: "/support-grants", icon: KeyRound },
  { label: "Plans", to: "/plans", icon: CreditCard },
  { label: "Announcements", to: "/announcements", icon: Megaphone },
  { label: "Health", to: "/health", icon: Activity },
  { label: "Feature Flags", to: "/feature-flags", icon: Flag },
  { label: "Audit Log", to: "/audit-log", icon: ScrollText },
];

const ROLE_LABELS: Record<StaffRole, string> = {
  superadmin: "Super admin",
  support: "Support",
  billing_ops: "Billing",
};

function AdminNavLinks({ onNavigate }: { onNavigate?: () => void }) {
  return (
    <nav aria-label="Platform navigation" className="space-y-1">
      {ADMIN_NAV.map((item) => {
        const Icon = item.icon;
        return (
          <NavLink
            key={item.to}
            to={item.to}
            onClick={onNavigate}
            className={({ isActive }) =>
              cn(
                "flex min-h-11 items-center gap-3 rounded-md px-3 py-2 text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 focus-visible:ring-offset-2",
                isActive
                  ? "bg-brand-50 text-brand-600 font-semibold"
                  : "text-ink-muted hover:bg-surface-muted hover:text-ink",
              )
            }
          >
            <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span className="truncate">{item.label}</span>
          </NavLink>
        );
      })}
    </nav>
  );
}

export function AdminShell() {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const { staff } = usePlatformMe();
  const logoutMutation = usePlatformLogoutMutation();

  const roleLabel = staff ? ROLE_LABELS[staff.role] : "Staff";

  return (
    <div className="min-h-screen bg-surface-muted text-ink flex flex-col md:flex-row">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded-md focus:bg-brand-500 focus:px-4 focus:py-2 focus:text-sm focus:font-medium focus:text-white focus:outline-none focus:ring-2 focus:ring-brand-600 focus:ring-offset-2"
      >
        Skip to content
      </a>

      {/* Laptop sidebar */}
      <aside className="hidden md:flex md:w-60 md:shrink-0 md:flex-col border-r border-border bg-surface">
        <div className="flex h-16 items-center gap-2.5 border-b border-border px-5">
          <div className="flex h-8 w-8 items-center justify-center rounded-md bg-brand-500 text-white">
            <ShieldAlert className="h-4 w-4" aria-hidden="true" />
          </div>
          <div className="min-w-0">
            <p className="truncate text-sm font-semibold text-ink">Click 72 Admin</p>
            <p className="truncate text-xs text-ink-muted">Platform console</p>
          </div>
        </div>

        <div className="flex-1 p-3">
          <AdminNavLinks />
        </div>

        <div className="border-t border-border p-3">
          <Badge variant="secondary" className="w-full justify-center py-1">
            Staff Only · No Lead PII
          </Badge>
        </div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 flex min-h-16 items-center justify-between gap-2 border-b border-border bg-surface px-3 py-2 sm:px-4 md:px-6">
          <div className="flex min-w-0 items-center gap-2">
            <Sheet open={mobileMenuOpen} onOpenChange={setMobileMenuOpen}>
              <SheetTrigger asChild>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="md:hidden shrink-0"
                  aria-label="Open navigation menu"
                >
                  <Menu className="h-5 w-5" aria-hidden="true" />
                </Button>
              </SheetTrigger>
              <SheetContent side="left">
                <SheetHeader>
                  <SheetTitle>Click 72 Admin</SheetTitle>
                  <SheetDescription>Platform operations console</SheetDescription>
                </SheetHeader>
                <AdminNavLinks onNavigate={() => setMobileMenuOpen(false)} />
              </SheetContent>
            </Sheet>

            <span className="hidden truncate text-sm font-semibold text-ink sm:inline md:hidden">Click 72 Admin</span>
            <Badge variant="outline" className="hidden md:inline-flex">
              Internal Staff Console
            </Badge>
          </div>

          <div className="flex min-w-0 items-center gap-2">
            {staff ? (
              <div className="flex min-w-0 items-center gap-2">
                <span className="truncate text-xs font-medium text-ink sm:text-sm max-w-28 sm:max-w-48">
                  {staff.name}
                </span>
                <Badge variant="secondary" className="shrink-0">
                  {roleLabel}
                </Badge>
              </div>
            ) : null}

            <Button
              type="button"
              variant="outline"
              size="sm"
              className="min-h-11 shrink-0 gap-1.5 px-2.5 sm:px-3"
              disabled={logoutMutation.isPending}
              onClick={() => logoutMutation.mutate()}
            >
              <LogOut className="h-4 w-4" aria-hidden="true" />
              <span>{logoutMutation.isPending ? "Signing out…" : "Sign out"}</span>
            </Button>
          </div>
        </header>

        <main id="main-content" tabIndex={-1} className="min-w-0 flex-1 p-4 focus:outline-none md:p-6">
          <Outlet />
        </main>
      </div>
    </div>
  );
}
