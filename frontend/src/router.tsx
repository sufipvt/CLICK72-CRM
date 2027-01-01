import { createBrowserRouter, Navigate, Outlet } from "react-router";
import { LoadingState } from "@/components/states/LoadingState";
import { HomeRedirect, RequireTenantAccess } from "@/features/auth/AuthGuards";
import { RouteErrorBoundary } from "@/pages/system/RouteErrorBoundary";

function HydrateFallback() {
  return (
    <div className="mx-auto w-full max-w-5xl p-4 md:p-6">
      <LoadingState label="Loading page..." />
    </div>
  );
}

function RootLayout() {
  return <Outlet />;
}

export const router = createBrowserRouter([
  {
    element: <RootLayout />,
    HydrateFallback,
    errorElement: <RouteErrorBoundary />,
    children: [
      {
        path: "/",
        element: <HomeRedirect />,
      },
      {
        path: "/login",
        lazy: async () => ({ Component: (await import("@/pages/public/LoginPage")).LoginPage }),
      },
      {
        path: "/select-business",
        lazy: async () => ({ Component: (await import("@/pages/public/SelectBusinessPage")).SelectBusinessPage }),
      },
      {
        path: "/register",
        lazy: async () => ({ Component: (await import("@/pages/public/RegisterPage")).RegisterPage }),
      },
      {
        path: "/check-inbox",
        lazy: async () => ({ Component: (await import("@/pages/public/CheckInboxPage")).CheckInboxPage }),
      },
      {
        path: "/verify-email",
        lazy: async () => ({ Component: (await import("@/pages/public/VerifyEmailPage")).VerifyEmailPage }),
      },
      {
        path: "/forgot-password",
        lazy: async () => ({ Component: (await import("@/pages/public/ForgotPasswordPage")).ForgotPasswordPage }),
      },
      {
        path: "/reset-password",
        lazy: async () => ({ Component: (await import("@/pages/public/ResetPasswordPage")).ResetPasswordPage }),
      },
      {
        path: "/accept-invite",
        lazy: async () => ({ Component: (await import("@/pages/public/AcceptInvitePage")).AcceptInvitePage }),
      },
      {
        path: "/t/:tenantId",
        element: <RequireTenantAccess />,
        children: [
          {
            lazy: async () => ({ Component: (await import("@/components/layout/AppShell")).AppShell }),
            children: [
              { index: true, element: <Navigate to="dashboard" replace /> },
              {
                path: "dashboard",
                lazy: async () => ({ Component: (await import("@/pages/tenant/DashboardPage")).DashboardPage }),
              },
              {
                path: "leads",
                lazy: async () => ({ Component: (await import("@/pages/tenant/TenantPages")).LeadsPage }),
              },
              {
                path: "leads/new",
                lazy: async () => ({ Component: (await import("@/pages/tenant/leads/LeadNewPage")).LeadNewPage }),
              },
              {
                path: "leads/:leadId",
                lazy: async () => ({ Component: (await import("@/pages/tenant/leads/LeadDetailPage")).LeadDetailPage }),
              },
              {
                path: "follow-ups",
                lazy: async () => ({ Component: (await import("@/pages/tenant/TenantPages")).FollowUpsPage }),
              },
              {
                path: "employees",
                lazy: async () => ({
                  Component: (await import("@/pages/tenant/employees/EmployeesLayout")).EmployeesLayout,
                }),
                children: [
                  {
                    index: true,
                    lazy: async () => ({
                      Component: (await import("@/pages/tenant/employees/MembersPage")).MembersPage,
                    }),
                  },
                  {
                    path: "invitations",
                    lazy: async () => ({
                      Component: (await import("@/pages/tenant/employees/InvitationsPage")).InvitationsPage,
                    }),
                  },
                  {
                    path: "teams",
                    lazy: async () => ({
                      Component: (await import("@/pages/tenant/employees/TeamsPage")).TeamsPage,
                    }),
                  },
                  {
                    path: ":membershipId",
                    lazy: async () => ({
                      Component: (await import("@/pages/tenant/employees/MemberDetailPage")).MemberDetailPage,
                    }),
                  },
                ],
              },
              {
                path: "reports",
                lazy: async () => ({ Component: (await import("@/pages/tenant/TenantPages")).ReportsPage }),
              },
              {
                path: "integrations",
                lazy: async () => ({ Component: (await import("@/pages/tenant/TenantPages")).IntegrationsPage }),
              },
              {
                path: "settings",
                lazy: async () => ({
                  Component: (await import("@/pages/tenant/settings/SettingsLayout")).SettingsLayout,
                }),
                children: [
                  {
                    index: true,
                    lazy: async () => ({
                      Component: (await import("@/pages/tenant/settings/BusinessSettingsPage")).BusinessSettingsPage,
                    }),
                  },
                  {
                    path: "lead-sources",
                    lazy: async () => ({
                      Component: (await import("@/pages/tenant/settings/LeadSourcesPage")).LeadSourcesPage,
                    }),
                  },
                  {
                    path: "lost-reasons",
                    lazy: async () => ({
                      Component: (await import("@/pages/tenant/settings/LostReasonsPage")).LostReasonsPage,
                    }),
                  },
                ],
              },
              {
                path: "notifications",
                lazy: async () => ({ Component: (await import("@/pages/tenant/TenantPages")).NotificationsPage }),
              },
              {
                path: "profile",
                lazy: async () => ({
                  Component: (await import("@/pages/tenant/account/AccountSettingsPage")).AccountSettingsPage,
                }),
              },
            ],
          },
        ],
      },
      {
        path: "/403",
        lazy: async () => ({ Component: (await import("@/pages/system/SystemPages")).ForbiddenPage }),
      },
      {
        path: "/404",
        lazy: async () => ({ Component: (await import("@/pages/system/SystemPages")).NotFoundPage }),
      },
      {
        path: "/500",
        lazy: async () => ({ Component: (await import("@/pages/system/SystemPages")).ErrorPage }),
      },
      {
        path: "/maintenance",
        lazy: async () => ({ Component: (await import("@/pages/system/SystemPages")).MaintenancePage }),
      },
      {
        path: "*",
        lazy: async () => ({ Component: (await import("@/pages/system/SystemPages")).NotFoundPage }),
      },
    ],
  },
]);
