import { createBrowserRouter, Navigate } from "react-router";
import { AdminShell } from "@/components/layout/AdminShell";
import { LoadingState } from "@/components/states/LoadingState";
import { RouteErrorBoundary } from "@/pages/RouteErrorBoundary";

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
    lazy: async () => ({ Component: (await import("@/pages/AdminPages")).LoginPage }),
  },
  {
    element: <AdminShell />,
    errorElement: <RouteErrorBoundary />,
    children: [
      {
        path: "overview",
        lazy: async () => ({ Component: (await import("@/pages/AdminPages")).OverviewPage }),
      },
      {
        path: "tenants",
        lazy: async () => ({ Component: (await import("@/pages/AdminPages")).TenantsPage }),
      },
      {
        path: "tenants/:tenantId",
        lazy: async () => ({ Component: (await import("@/pages/AdminPages")).TenantDetailPage }),
      },
      {
        path: "support-grants",
        lazy: async () => ({ Component: (await import("@/pages/AdminPages")).SupportGrantsPage }),
      },
      {
        path: "plans",
        lazy: async () => ({ Component: (await import("@/pages/AdminPages")).PlansPage }),
      },
      {
        path: "announcements",
        lazy: async () => ({ Component: (await import("@/pages/AdminPages")).AnnouncementsPage }),
      },
      {
        path: "health",
        lazy: async () => ({ Component: (await import("@/pages/AdminPages")).HealthPage }),
      },
      {
        path: "feature-flags",
        lazy: async () => ({ Component: (await import("@/pages/AdminPages")).FeatureFlagsPage }),
      },
      {
        path: "audit-log",
        lazy: async () => ({ Component: (await import("@/pages/AdminPages")).AuditLogPage }),
      },
    ],
  },
  {
    path: "/403",
    errorElement: <RouteErrorBoundary />,
    lazy: async () => ({ Component: (await import("@/pages/SystemPages")).ForbiddenPage }),
  },
  {
    path: "/404",
    errorElement: <RouteErrorBoundary />,
    lazy: async () => ({ Component: (await import("@/pages/SystemPages")).NotFoundPage }),
  },
  {
    path: "/500",
    errorElement: <RouteErrorBoundary />,
    lazy: async () => ({ Component: (await import("@/pages/SystemPages")).ErrorPage }),
  },
  {
    path: "*",
    errorElement: <RouteErrorBoundary />,
    lazy: async () => ({ Component: (await import("@/pages/SystemPages")).NotFoundPage }),
  },
]);
