import { createBrowserRouter, Navigate, Outlet } from "react-router";
import { LoadingState } from "@/components/states/LoadingState";
import { RequirePlatformSession } from "@/features/auth/RequirePlatformSession";
import { RouteErrorBoundary } from "@/pages/RouteErrorBoundary";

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
        path: "/login",
        lazy: async () => ({ Component: (await import("@/pages/LoginPage")).LoginPage }),
      },
      {
        element: <RequirePlatformSession />,
        children: [
          {
            path: "/",
            element: <Navigate to="/overview" replace />,
          },
          {
            lazy: async () => ({ Component: (await import("@/components/layout/AdminShell")).AdminShell }),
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
        ],
      },
      {
        path: "/403",
        lazy: async () => ({ Component: (await import("@/pages/SystemPages")).ForbiddenPage }),
      },
      {
        path: "/404",
        lazy: async () => ({ Component: (await import("@/pages/SystemPages")).NotFoundPage }),
      },
      {
        path: "/500",
        lazy: async () => ({ Component: (await import("@/pages/SystemPages")).ErrorPage }),
      },
      {
        path: "*",
        lazy: async () => ({ Component: (await import("@/pages/SystemPages")).NotFoundPage }),
      },
    ],
  },
]);
