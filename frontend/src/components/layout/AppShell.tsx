import {
  BarChart3,
  Bell,
  Building2,
  CalendarClock,
  ChevronDown,
  LayoutDashboard,
  LogOut,
  MoreHorizontal,
  Plug,
  Search,
  Settings,
  UserCircle,
  Users,
  UsersRound,
} from "lucide-react";
import { useEffect, useState } from "react";
import { Link, NavLink, Outlet, useLocation, useParams } from "react-router";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { LowRecoveryCodesBanner, UnverifiedEmailBanner } from "@/features/auth/account-ui";
import { useLogoutMutation } from "@/features/auth/use-auth";
import { useCan, useCurrentMembership } from "@/features/auth/use-can";
import { useMe } from "@/features/auth/use-me";
import { MfaSetupRequiredBlock } from "@/features/tenant/MfaSetupRequiredBlock";
import { SuspendedBlock } from "@/features/tenant/SuspendedBlock";
import { TenantReadOnlyContext, useTenantProfile } from "@/features/tenant/tenant-api";
import { ApiHttpError } from "@/lib/api-error";
import { registerMfaSetupRequiredHandler, registerTenantSuspendedHandler } from "@/lib/query-client";
import { cn } from "@/lib/utils";
import { StatusPage } from "@/pages/system/StatusPage";

interface NavItem {
  label: string;
  to: string;
  icon: typeof LayoutDashboard;
  visible: boolean;
}

const TENANT_SWITCH_SAFE_PATHS = new Set([
  "/dashboard",
  "/leads",
  "/leads/new",
  "/follow-ups",
  "/employees",
  "/reports",
  "/integrations",
  "/settings",
  "/settings/lead-sources",
  "/settings/lost-reasons",
  "/notifications",
  "/profile",
]);

function getBusinessSwitchTarget(pathname: string, currentTenantId: string, nextTenantId: string): string {
  const prefix = `/t/${currentTenantId}`;
  const subPath = pathname.startsWith(prefix) ? pathname.slice(prefix.length) : "/dashboard";
  const targetSub = TENANT_SWITCH_SAFE_PATHS.has(subPath) ? subPath : "/dashboard";
  return `/t/${nextTenantId}${targetSub}`;
}

export function AppShell() {
  const { tenantId = "" } = useParams();
  const location = useLocation();
  const [moreOpen, setMoreOpen] = useState(false);
  const [suspendedState, setSuspendedState] = useState<{ tenantId: string; message: string } | null>(null);
  const [mfaSetupRequiredTenantId, setMfaSetupRequiredTenantId] = useState<string | null>(null);
  const [dismissedRecoveryBanner, setDismissedRecoveryBanner] = useState(false);

  const stateRecoveryLeft = (location.state as { recoveryCodesLeft?: unknown } | null)?.recoveryCodesLeft;
  const recoveryCodesLeft = typeof stateRecoveryLeft === "number" && stateRecoveryLeft <= 3 ? stateRecoveryLeft : null;

  const { user, memberships } = useMe();
  const currentMembership = useCurrentMembership();
  const tenantProfileQuery = useTenantProfile(tenantId);
  const logoutMutation = useLogoutMutation();

  useEffect(() => {
    return registerTenantSuspendedHandler((message) => {
      setSuspendedState({ tenantId, message });
    });
  }, [tenantId]);

  useEffect(() => {
    return registerMfaSetupRequiredHandler(() => {
      setMfaSetupRequiredTenantId(tenantId);
    });
  }, [tenantId]);

  useEffect(() => {
    if (user?.mfaEnabled) {
      setMfaSetupRequiredTenantId(null);
    }
  }, [user?.mfaEnabled]);

  const canViewUsers = useCan("user.view");
  const canViewReports = useCan("report.view");
  const canManageIntegrations = useCan("integration.manage");
  const canManageSettings = useCan("settings.manage");

  const tenantError = tenantProfileQuery.error;
  if (
    (suspendedState && suspendedState.tenantId === tenantId) ||
    (tenantError instanceof ApiHttpError &&
      tenantError.status === 403 &&
      tenantError.parsed.code === "TENANT_SUSPENDED")
  ) {
    const message =
      suspendedState?.tenantId === tenantId
        ? suspendedState.message
        : tenantError instanceof ApiHttpError
          ? tenantError.parsed.message
          : "This business account has been suspended.";
    return <SuspendedBlock message={message} />;
  }

  const isProfileRoute = location.pathname === `/t/${tenantId}/profile`;
  const isMfaSetupRequired =
    !isProfileRoute &&
    !user?.mfaEnabled &&
    (mfaSetupRequiredTenantId === tenantId ||
      (tenantError instanceof ApiHttpError &&
        tenantError.status === 403 &&
        tenantError.parsed.code === "MFA_SETUP_REQUIRED"));

  if (isMfaSetupRequired) {
    return (
      <MfaSetupRequiredBlock tenantId={tenantId} businessName={currentMembership?.tenantName ?? "This business"} />
    );
  }

  if (tenantError instanceof ApiHttpError && tenantError.status === 404) {
    return (
      <StatusPage
        code="404"
        title="Page not found"
        description="The page you are looking for does not exist or has been moved."
      />
    );
  }

  const primaryNav: NavItem[] = [
    { label: "Dashboard", to: `/t/${tenantId}/dashboard`, icon: LayoutDashboard, visible: true },
    { label: "Leads", to: `/t/${tenantId}/leads`, icon: Users, visible: true },
    { label: "Follow-ups", to: `/t/${tenantId}/follow-ups`, icon: CalendarClock, visible: true },
    { label: "Employees", to: `/t/${tenantId}/employees`, icon: UsersRound, visible: canViewUsers },
    { label: "Reports", to: `/t/${tenantId}/reports`, icon: BarChart3, visible: canViewReports },
    { label: "Integrations", to: `/t/${tenantId}/integrations`, icon: Plug, visible: canManageIntegrations },
    { label: "Settings", to: `/t/${tenantId}/settings`, icon: Settings, visible: canManageSettings },
  ].filter((item) => item.visible);

  const mobileBarItems = primaryNav.slice(0, 3);
  const moreSheetItems: NavItem[] = [
    ...primaryNav.slice(3),
    { label: "Notifications", to: `/t/${tenantId}/notifications`, icon: Bell, visible: true },
    { label: "Profile", to: `/t/${tenantId}/profile`, icon: UserCircle, visible: true },
  ];

  const isMoreRouteActive = moreSheetItems.some((item) => location.pathname.startsWith(item.to));
  const workspaceName = tenantProfileQuery.data?.name ?? currentMembership?.tenantName ?? tenantId;
  const isReadOnly = tenantProfileQuery.data?.status === "read_only";

  return (
    <TenantReadOnlyContext.Provider value={isReadOnly}>
      <div className="min-h-screen bg-surface-muted text-ink flex flex-col md:flex-row">
        <a
          href="#main-content"
          className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded-md focus:bg-brand-500 focus:px-4 focus:py-2 focus:text-sm focus:font-medium focus:text-white focus:outline-none focus:ring-2 focus:ring-brand-600 focus:ring-offset-2"
        >
          Skip to content
        </a>

        {/* Laptop left sidebar */}
        <aside
          aria-label="Primary navigation"
          className="hidden md:flex md:w-60 md:shrink-0 md:flex-col border-r border-border bg-surface"
        >
          <div className="flex h-16 items-center gap-2.5 border-b border-border px-5">
            <div className="flex h-8 w-8 items-center justify-center rounded-md bg-brand-500 text-sm font-bold text-white">
              C72
            </div>
            <div className="min-w-0">
              <p className="truncate text-sm font-semibold text-ink">Click 72 CRM</p>
              <p className="truncate text-xs text-ink-muted">{workspaceName}</p>
            </div>
          </div>

          <nav className="flex-1 space-y-1 p-3">
            {primaryNav.map((item) => {
              const Icon = item.icon;
              return (
                <NavLink
                  key={item.to}
                  to={item.to}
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

          <div className="border-t border-border p-3">
            <Badge variant="secondary" className="w-full justify-center py-1 capitalize">
              {currentMembership?.role ?? "member"}
            </Badge>
          </div>
        </aside>

        {/* Main column */}
        <div className="flex min-w-0 flex-1 flex-col">
          {/* Top bar */}
          <header className="sticky top-0 z-30 flex h-16 items-center justify-between gap-2 border-b border-border bg-surface px-3 sm:px-4 md:px-6">
            <div className="flex min-w-0 flex-1 items-center gap-2">
              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-brand-500 text-xs font-bold text-white md:hidden">
                C72
              </span>

              <div className="relative hidden sm:block sm:max-w-xs sm:flex-1">
                <Search
                  className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-muted"
                  aria-hidden="true"
                />
                <Input
                  id="global-lead-search"
                  name="q"
                  type="search"
                  aria-label="Search leads"
                  placeholder="Search leads (placeholder)..."
                  className="pl-9"
                />
              </div>

              {memberships.length > 1 ? (
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button
                      type="button"
                      variant="outline"
                      className="min-h-11 max-w-48 justify-between gap-1.5 px-2.5 sm:px-3"
                      aria-label="Select business"
                    >
                      <Building2 className="h-4 w-4 shrink-0 text-ink-muted" aria-hidden="true" />
                      <span className="truncate text-xs sm:text-sm">{workspaceName}</span>
                      <ChevronDown className="h-3.5 w-3.5 shrink-0 text-ink-muted" aria-hidden="true" />
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="start">
                    <DropdownMenuLabel>Switch business</DropdownMenuLabel>
                    <DropdownMenuSeparator />
                    {memberships.map((m) => (
                      <DropdownMenuItem key={m.tenantId} asChild>
                        <Link to={getBusinessSwitchTarget(location.pathname, tenantId, m.tenantId)}>
                          <span className="truncate">{m.tenantName}</span>
                        </Link>
                      </DropdownMenuItem>
                    ))}
                  </DropdownMenuContent>
                </DropdownMenu>
              ) : (
                <span className="truncate text-sm font-medium text-ink md:hidden">{workspaceName}</span>
              )}
            </div>

            <div className="flex shrink-0 items-center gap-1 sm:gap-2">
              <Button variant="ghost" size="icon" asChild className="sm:hidden">
                <Link to={`/t/${tenantId}/leads`} aria-label="Search leads">
                  <Search className="h-5 w-5" aria-hidden="true" />
                </Link>
              </Button>

              <Button variant="ghost" size="icon" asChild>
                <Link to={`/t/${tenantId}/notifications`} aria-label="Notifications">
                  <Bell className="h-5 w-5" aria-hidden="true" />
                </Link>
              </Button>

              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button
                    type="button"
                    variant="ghost"
                    className="min-h-11 gap-2 px-2 sm:px-3"
                    aria-label="Profile menu"
                  >
                    <UserCircle className="h-5 w-5 shrink-0" aria-hidden="true" />
                    {user ? (
                      <span className="hidden max-w-36 truncate text-sm font-medium sm:inline">{user.name}</span>
                    ) : null}
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-60">
                  <DropdownMenuLabel>
                    <div className="space-y-0.5">
                      <p className="truncate text-sm font-semibold text-ink">{user?.name ?? "Account"}</p>
                      {user?.email ? <p className="truncate text-xs font-normal text-ink-muted">{user.email}</p> : null}
                    </div>
                  </DropdownMenuLabel>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem asChild>
                    <Link to={`/t/${tenantId}/profile`}>Profile &amp; security</Link>
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    disabled={logoutMutation.isPending}
                    onSelect={(event) => {
                      event.preventDefault();
                      logoutMutation.mutate();
                    }}
                  >
                    <LogOut className="h-4 w-4" aria-hidden="true" />
                    <span>{logoutMutation.isPending ? "Signing out…" : "Sign out"}</span>
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
          </header>

          {isReadOnly ? (
            <div
              role="status"
              className="border-b border-danger/30 bg-danger/10 px-4 py-2 text-center text-xs font-medium text-danger sm:text-sm"
            >
              This business account is read-only. You can look, but changes can&apos;t be saved.
            </div>
          ) : null}

          {user && !user.emailVerified ? <UnverifiedEmailBanner email={user.email} /> : null}

          {recoveryCodesLeft !== null && !dismissedRecoveryBanner ? (
            <LowRecoveryCodesBanner
              tenantId={tenantId}
              codesLeft={recoveryCodesLeft}
              onDismiss={() => setDismissedRecoveryBanner(true)}
            />
          ) : null}

          <main id="main-content" tabIndex={-1} className="min-w-0 flex-1 p-4 pb-24 focus:outline-none md:p-6 md:pb-8">
            <Outlet />
          </main>
        </div>

        {/* Phone bottom navigation (< 768 px) */}
        <nav
          aria-label="Mobile navigation"
          className="fixed inset-x-0 bottom-0 z-40 grid grid-cols-4 border-t border-border bg-surface md:hidden"
        >
          {mobileBarItems.map((item) => {
            const Icon = item.icon;
            return (
              <NavLink
                key={item.to}
                to={item.to}
                className={({ isActive }) =>
                  cn(
                    "flex min-h-14 min-w-11 flex-col items-center justify-center gap-0.5 px-1 py-1.5 text-[11px] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand-500",
                    isActive ? "bg-brand-50 text-brand-600 font-semibold" : "text-ink-muted hover:text-ink",
                  )
                }
              >
                <Icon className="h-5 w-5 shrink-0" aria-hidden="true" />
                <span className="truncate max-w-full">{item.label}</span>
              </NavLink>
            );
          })}

          <Sheet open={moreOpen} onOpenChange={setMoreOpen}>
            <SheetTrigger asChild>
              <button
                type="button"
                className={cn(
                  "flex min-h-14 min-w-11 flex-col items-center justify-center gap-0.5 px-1 py-1.5 text-[11px] transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand-500",
                  isMoreRouteActive ? "bg-brand-50 text-brand-600 font-semibold" : "text-ink-muted hover:text-ink",
                )}
              >
                <MoreHorizontal className="h-5 w-5 shrink-0" aria-hidden="true" />
                <span>More</span>
              </button>
            </SheetTrigger>
            <SheetContent side="bottom" className="pb-6">
              <SheetHeader>
                <SheetTitle>More sections</SheetTitle>
                <SheetDescription>{workspaceName}</SheetDescription>
              </SheetHeader>
              <nav aria-label="More workspace links" className="grid grid-cols-1 gap-1.5">
                {moreSheetItems.map((item) => {
                  const Icon = item.icon;
                  return (
                    <NavLink
                      key={item.to}
                      to={item.to}
                      onClick={() => setMoreOpen(false)}
                      className={({ isActive }) =>
                        cn(
                          "flex min-h-11 items-center gap-3 rounded-md px-3 py-2 text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500",
                          isActive ? "bg-brand-50 text-brand-600 font-semibold" : "text-ink hover:bg-surface-muted",
                        )
                      }
                    >
                      <Icon className="h-5 w-5 shrink-0" aria-hidden="true" />
                      <span>{item.label}</span>
                    </NavLink>
                  );
                })}
              </nav>
            </SheetContent>
          </Sheet>
        </nav>
      </div>
    </TenantReadOnlyContext.Provider>
  );
}
