import { QueryClientProvider } from "@tanstack/react-query";
import { useEffect } from "react";
import { RouterProvider } from "react-router";
import { ADMIN_AUTH_BROADCAST_CHANNEL, PLATFORM_ME_QUERY_KEY } from "@/features/auth/use-platform-me";
import { queryClient, registerPlatformSessionEndedHandler } from "@/lib/query-client";
import { router } from "@/router";

export function App() {
  useEffect(() => {
    const unregister = registerPlatformSessionEndedHandler((loginUrl) => {
      void router.navigate(loginUrl, { replace: true });
    });

    let channel: BroadcastChannel | undefined;
    if (typeof BroadcastChannel !== "undefined") {
      channel = new BroadcastChannel(ADMIN_AUTH_BROADCAST_CHANNEL);
      channel.addEventListener("message", (event) => {
        if (typeof event.data === "object" && event.data !== null && event.data.type === "logout") {
          void queryClient.invalidateQueries({ queryKey: PLATFORM_ME_QUERY_KEY });
        }
      });
    }

    return () => {
      unregister();
      channel?.close();
    };
  }, []);

  return (
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  );
}
