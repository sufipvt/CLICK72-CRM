import { QueryClientProvider } from "@tanstack/react-query";
import { useEffect } from "react";
import { RouterProvider } from "react-router";
import { showToast, Toaster } from "@/components/ui/toast";
import { StepUpProvider } from "@/features/auth/StepUpContext";
import { AUTH_BROADCAST_CHANNEL } from "@/features/auth/use-auth";
import { ME_QUERY_KEY } from "@/features/auth/use-me";
import { queryClient, registerSessionEndedHandler, registerTenantReadOnlyHandler } from "@/lib/query-client";
import { router } from "@/router";

export function App() {
  useEffect(() => {
    const unregisterAuth = registerSessionEndedHandler((loginUrl) => {
      void router.navigate(loginUrl, { replace: true, state: { sessionEnded: true } });
    });

    const unregisterReadOnly = registerTenantReadOnlyHandler((message) => {
      showToast({ message, variant: "error" });
    });

    let channel: BroadcastChannel | undefined;
    if (typeof BroadcastChannel !== "undefined") {
      channel = new BroadcastChannel(AUTH_BROADCAST_CHANNEL);
      channel.addEventListener("message", (event) => {
        if (typeof event.data === "object" && event.data !== null && event.data.type === "logout") {
          void queryClient.invalidateQueries({ queryKey: ME_QUERY_KEY });
        }
      });
    }

    return () => {
      unregisterAuth();
      unregisterReadOnly();
      channel?.close();
    };
  }, []);

  return (
    <QueryClientProvider client={queryClient}>
      <StepUpProvider>
        <RouterProvider router={router} />
        <Toaster />
      </StepUpProvider>
    </QueryClientProvider>
  );
}
