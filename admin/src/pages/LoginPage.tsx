import { zodResolver } from "@hookform/resolvers/zod";
import { useQueryClient } from "@tanstack/react-query";
import { Eye, EyeOff } from "lucide-react";
import { useEffect, useState } from "react";
import { useForm } from "react-hook-form";
import { Navigate, useNavigate, useSearchParams } from "react-router";
import { z } from "zod";
import { ErrorState } from "@/components/states/ErrorState";
import { LoadingState } from "@/components/states/LoadingState";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Form, FormControl, FormField, FormItem, FormLabel, FormMessage } from "@/components/ui/form";
import { Input } from "@/components/ui/input";
import { sanitizeAdminNextPath } from "@/features/auth/next-path";
import { formatRetryWait, StaffMfaCard } from "@/features/auth/StaffMfaCard";
import { usePlatformLoginMutation, usePlatformLogoutMutation } from "@/features/auth/use-platform-auth";
import { fetchPlatformMe, PLATFORM_ME_QUERY_KEY, usePlatformMe } from "@/features/auth/use-platform-me";
import { ApiHttpError, parseApiError } from "@/lib/api-error";
import { clearPlatformIntentionalLogout, hasPlatformSessionEndedNotice } from "@/lib/query-client";
import { useDocumentTitle } from "@/lib/use-document-title";

const staffLoginSchema = z.object({
  email: z.string().trim().min(1, "Enter your email address.").email("Enter a valid email address."),
  password: z.string().min(1, "Enter your password.").max(128, "Use at most 128 characters for the password."),
});

type StaffLoginFormValues = z.infer<typeof staffLoginSchema>;

export function LoginPage() {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const nextPath = sanitizeAdminNextPath(searchParams.get("next")) ?? "/overview";

  const { authStatus, error, refetch } = usePlatformMe();
  const [mfaStep, setMfaStep] = useState(false);
  // One title for the whole page, so going back from the code step resets it.
  useDocumentTitle(mfaStep || authStatus === "mfa_required" ? "Enter code" : "Staff sign in");
  const [showPassword, setShowPassword] = useState(false);
  const [bannerError, setBannerError] = useState<{
    message: string;
    requestId?: string;
    rateLimited?: boolean;
  } | null>(null);
  const [retryRemainingSeconds, setRetryRemainingSeconds] = useState(0);

  const sessionEnded = hasPlatformSessionEndedNotice();

  const form = useForm<StaffLoginFormValues>({
    resolver: zodResolver(staffLoginSchema),
    defaultValues: {
      email: "",
      password: "",
    },
  });

  const loginMutation = usePlatformLoginMutation();
  const logoutMutation = usePlatformLogoutMutation({
    onLoggedOut: () => {
      setMfaStep(false);
      setBannerError(null);
      setRetryRemainingSeconds(0);
      form.reset({ email: "", password: "" });
    },
  });

  useEffect(() => {
    clearPlatformIntentionalLogout();
  }, []);

  useEffect(() => {
    if (retryRemainingSeconds <= 0) return;
    const timer = window.setInterval(() => {
      setRetryRemainingSeconds((prev) => (prev <= 1 ? 0 : prev - 1));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [retryRemainingSeconds]);

  if (authStatus === "loading") {
    return (
      <main className="min-h-screen bg-surface-muted text-ink flex items-center justify-center p-4">
        <div className="w-full max-w-md">
          <LoadingState label="Checking staff sign-in status..." />
        </div>
      </main>
    );
  }

  if (authStatus === "authenticated") {
    return <Navigate to={nextPath} replace />;
  }

  if (authStatus === "not_reachable") {
    const parsed = parseApiError(error);
    return (
      <main className="min-h-screen bg-surface-muted text-ink flex items-center justify-center p-4">
        <div className="w-full max-w-md">
          <ErrorState
            message="We couldn't reach the admin service from this network."
            requestId={parsed.requestId}
            onRetry={() => void refetch()}
          />
        </div>
      </main>
    );
  }

  const isCodeStep = mfaStep || authStatus === "mfa_required";
  const isLockedOut = retryRemainingSeconds > 0;

  async function onSubmit(values: StaffLoginFormValues) {
    setBannerError(null);

    try {
      const result = await loginMutation.mutateAsync({
        email: values.email.trim(),
        password: values.password,
      });

      if (result.mfaRequired) {
        form.setValue("password", "");
        setMfaStep(true);
      }
    } catch (err) {
      if (err instanceof ApiHttpError) {
        const { status, parsed } = err;

        if (status === 404) {
          setBannerError({
            message: "We couldn't reach the admin service from this network.",
            requestId: parsed.requestId,
          });
          return;
        }

        if (status === 401) {
          setBannerError({ message: parsed.message });
          form.setValue("password", "");
          return;
        }

        if (status === 429 && (parsed.code === "RATE_LIMITED" || parsed.code === "ACCOUNT_LOCKED")) {
          setRetryRemainingSeconds(parsed.retryAfterSeconds ?? 60);
          setBannerError({ message: parsed.message, rateLimited: true });
          return;
        }

        if (status === 422 && parsed.fieldList.length > 0) {
          let hasUnmapped = false;
          for (const field of parsed.fieldList) {
            if (field.path === "email" || field.path === "password") {
              form.setError(field.path, { message: field.message });
            } else {
              hasUnmapped = true;
            }
          }
          if (hasUnmapped) {
            setBannerError({ message: parsed.message, requestId: parsed.requestId });
          }
          return;
        }

        setBannerError({ message: parsed.message, requestId: parsed.requestId });
        return;
      }

      setBannerError({ message: "Something went wrong. Please try again." });
    }
  }

  return (
    <main className="min-h-screen bg-surface-muted text-ink flex items-center justify-center p-4">
      <div className="w-full max-w-md space-y-3">
        <Card>
          <CardHeader>
            <p className="text-xs font-semibold uppercase tracking-wide text-brand-600">Click 72 Platform Admin</p>
            <CardTitle className="text-xl">{isCodeStep ? "Enter code" : "Staff sign in"}</CardTitle>
            <CardDescription>
              {isCodeStep
                ? "Enter the 6-digit code from your authenticator app."
                : "Sign in with your Click 72 staff account."}
            </CardDescription>
          </CardHeader>

          <CardContent className="space-y-4">
            {sessionEnded && !bannerError && !isCodeStep ? (
              <div
                role="status"
                className="rounded-md border border-warning/40 bg-warning/10 px-3 py-2.5 text-sm text-ink"
              >
                Your session has ended. Please sign in again.
              </div>
            ) : null}

            {isCodeStep ? (
              <StaffMfaCard
                isCancelling={logoutMutation.isPending}
                onCancel={() => logoutMutation.mutate()}
                onVerified={async () => {
                  await queryClient.invalidateQueries({ queryKey: PLATFORM_ME_QUERY_KEY });
                  await queryClient.fetchQuery({
                    queryKey: PLATFORM_ME_QUERY_KEY,
                    queryFn: fetchPlatformMe,
                  });
                  navigate(nextPath, { replace: true });
                }}
                onSessionEnded={(message) => {
                  setMfaStep(false);
                  form.setValue("password", "");
                  setBannerError({ message });
                  void queryClient.invalidateQueries({ queryKey: PLATFORM_ME_QUERY_KEY });
                }}
              />
            ) : (
              <>
                {bannerError ? (
                  <div
                    role="alert"
                    className="rounded-md border border-danger/30 bg-danger/10 px-3 py-2.5 text-sm text-danger"
                  >
                    <p className="font-medium">{bannerError.message}</p>
                    {bannerError.rateLimited && isLockedOut ? (
                      <p className="mt-1">{formatRetryWait(retryRemainingSeconds)}</p>
                    ) : null}
                    {bannerError.requestId ? (
                      <p className="mt-1 text-xs text-ink-muted">Request ID: {bannerError.requestId}</p>
                    ) : null}
                  </div>
                ) : null}

                <Form {...form}>
                  <form onSubmit={form.handleSubmit(onSubmit)} noValidate className="space-y-4">
                    <FormField
                      control={form.control}
                      name="email"
                      render={({ field }) => (
                        <FormItem>
                          <FormLabel>Email</FormLabel>
                          <FormControl>
                            <Input
                              type="email"
                              autoComplete="username"
                              placeholder="staff@click72.com"
                              className="min-h-11"
                              {...field}
                            />
                          </FormControl>
                          <FormMessage />
                        </FormItem>
                      )}
                    />

                    <FormField
                      control={form.control}
                      name="password"
                      render={({ field }) => (
                        <FormItem>
                          <FormLabel>Password</FormLabel>
                          <div className="relative">
                            <FormControl>
                              <Input
                                type={showPassword ? "text" : "password"}
                                autoComplete="current-password"
                                className="min-h-11 pr-12"
                                {...field}
                              />
                            </FormControl>
                            <button
                              type="button"
                              aria-label={showPassword ? "Hide password" : "Show password"}
                              onClick={() => setShowPassword((prev) => !prev)}
                              className="absolute right-0 top-0 inline-flex h-11 w-11 items-center justify-center rounded-r-md text-ink-muted hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 cursor-pointer"
                            >
                              {showPassword ? (
                                <EyeOff className="h-4 w-4" aria-hidden="true" />
                              ) : (
                                <Eye className="h-4 w-4" aria-hidden="true" />
                              )}
                            </button>
                          </div>
                          <FormMessage />
                        </FormItem>
                      )}
                    />

                    <Button type="submit" className="min-h-11 w-full" disabled={loginMutation.isPending || isLockedOut}>
                      {loginMutation.isPending ? "Signing in…" : "Sign in"}
                    </Button>
                  </form>
                </Form>
              </>
            )}
          </CardContent>
        </Card>

        {!isCodeStep ? (
          <p className="text-center text-xs text-ink-muted">Staff accounts are created by a super admin.</p>
        ) : null}
      </div>
    </main>
  );
}
