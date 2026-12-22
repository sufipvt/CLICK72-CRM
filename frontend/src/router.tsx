import { createBrowserRouter, Navigate } from "react-router";
import { AppShell } from "@/components/layout/AppShell";
import { LoadingState } from "@/components/states/LoadingState";
import { RouteErrorBoundary } from "@/pages/system/RouteErrorBoundary";

function HydrateFallback() {
  return (
    <div className="mx-auto w-full max-w-5xl p-4 md:p-6">
      <LoadingState label="Loading page..." />
    </div>
  );
}

export const router = createBrowserRouter([
  {
    path: "/",
    element: <Navigate to="/login" replace />,
    HydrateFallback,
    errorElement: <RouteErrorBoundary />,
  },
  {
    path: "/login",
    errorElement: <RouteErrorBoundary />,
    lazy: async () => ({ Component: (await import("@/pages/public/PublicPages")).LoginPage }),
  },
  {
    path: "/register",
    errorElement: <RouteErrorBoundary />,
    lazy: async () => ({ Component: (await import("@/pages/public/PublicPages")).RegisterPage }),
  },
  {
    path: "/verify-email",
    errorElement: <RouteErrorBoundary />,
    lazy: async () => ({ Component: (await import("@/pages/public/PublicPages")).VerifyEmailPage }),
  },
  {
    path: "/forgot-password",
    errorElement: <RouteErrorBoundary />,
    lazy: async () => ({ Component: (await import("@/pages/public/PublicPages")).ForgotPasswordPage }),
  },
  {
    path: "/reset-password",
    errorElement: <RouteErrorBoundary />,
    lazy: async () => ({ Component: (await import("@/pages/public/PublicPages")).ResetPasswordPage }),
  },
  {
    path: "/accept-invite",
    errorElement: <RouteErrorBoundary />,
    lazy: async () => ({ Component: (await import("@/pages/public/PublicPages")).AcceptInvitePage }),
  },
  {
    path: "/t/:tenantId",
    element: <AppShell />,
    errorElement: <RouteErrorBoundary />,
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
        lazy: async () => ({ Component: (await import("@/pages/tenant/TenantPages")).LeadNewPage }),
      },
      {
        path: "leads/:leadId",
        lazy: async () => ({ Component: (await import("@/pages/tenant/TenantPages")).LeadDetailPage }),
      },
      {
        path: "follow-ups",
        lazy: async () => ({ Component: (await import("@/pages/tenant/TenantPages")).FollowUpsPage }),
      },
      {
        path: "employees",
        lazy: async () => ({ Component: (await import("@/pages/tenant/TenantPages")).EmployeesPage }),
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
        lazy: async () => ({ Component: (await import("@/pages/tenant/TenantPages")).SettingsPage }),
      },
      {
        path: "notifications",
        lazy: async () => ({ Component: (await import("@/pages/tenant/TenantPages")).NotificationsPage }),
      },
      {
        path: "profile",
        lazy: async () => ({ Component: (await import("@/pages/tenant/TenantPages")).ProfilePage }),
      },
    ],
  },
  {
    path: "/403",
    errorElement: <RouteErrorBoundary />,
    lazy: async () => ({ Component: (await import("@/pages/system/SystemPages")).ForbiddenPage }),
  },
  {
    path: "/404",
    errorElement: <RouteErrorBoundary />,
    lazy: async () => ({ Component: (await import("@/pages/system/SystemPages")).NotFoundPage }),
  },
  {
    path: "/500",
    errorElement: <RouteErrorBoundary />,
    lazy: async () => ({ Component: (await import("@/pages/system/SystemPages")).ErrorPage }),
  },
  {
    path: "/maintenance",
    errorElement: <RouteErrorBoundary />,
    lazy: async () => ({ Component: (await import("@/pages/system/SystemPages")).MaintenancePage }),
  },
  {
    path: "*",
    errorElement: <RouteErrorBoundary />,
    lazy: async () => ({ Component: (await import("@/pages/system/SystemPages")).NotFoundPage }),
  },
]);
