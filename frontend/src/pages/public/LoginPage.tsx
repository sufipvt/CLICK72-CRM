import { zodResolver } from "@hookform/resolvers/zod";
import { useQueryClient } from "@tanstack/react-query";
import { Eye, EyeOff } from "lucide-react";
import { useEffect, useState } from "react";
import { useForm } from "react-hook-form";
import { Link, Navigate, useLocation, useNavigate, useSearchParams } from "react-router";
import { z } from "zod";
import { LoadingState } from "@/components/states/LoadingState";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Form, FormControl, FormField, FormItem, FormLabel, FormMessage } from "@/components/ui/form";
import { Input } from "@/components/ui/input";
import { resolvePostLoginPath } from "@/features/auth/AuthGuards";
import { useLoginMutation, useLogoutMutation } from "@/features/auth/use-auth";
import { fetchMe, ME_QUERY_KEY, useMe } from "@/features/auth/use-me";
import { ApiHttpError } from "@/lib/api-error";
import { clearIntentionalLogout, hasSessionEndedNotice } from "@/lib/query-client";
import { useDocumentTitle } from "@/lib/use-document-title";

const loginSchema = z.object({
  email: z.string().trim().min(1, "Enter your email address.").email("Enter a valid email address."),
  password: z.string().min(1, "Enter your password.").max(128, "Use at most 128 characters for the password."),
});

type LoginFormValues = z.infer<typeof loginSchema>;

function formatRetryWait(seconds: number): string {
  if (seconds < 60) {
    return "Try again in under a minute.";
  }
  const minutes = Math.ceil(seconds / 60);
  return minutes === 1 ? "Try again in 1 minute." : `Try again in ${minutes} minutes.`;
}

export function LoginPage() {
  useDocumentTitle("Sign in");

  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const location = useLocation();
  const [searchParams] = useSearchParams();
  const nextParam = searchParams.get("next");

  const { authStatus, memberships } = useMe();
  const [showPassword, setShowPassword] = useState(false);
  const [mfaPending, setMfaPending] = useState(false);
  const [bannerError, setBannerError] = useState<{ message: string; requestId?: string } | null>(null);
  const [retryRemainingSeconds, setRetryRemainingSeconds] = useState(0);

  const sessionEnded =
    hasSessionEndedNotice() || Boolean((location.state as { sessionEnded?: boolean } | null)?.sessionEnded);

  const form = useForm<LoginFormValues>({
    resolver: zodResolver(loginSchema),
    defaultValues: {
      email: "",
      password: "",
    },
  });

  const loginMutation = useLoginMutation();
  const logoutMutation = useLogoutMutation({
    onLoggedOut: () => {
      setMfaPending(false);
      setBannerError(null);
      setRetryRemainingSeconds(0);
      form.reset({ email: "", password: "" });
    },
  });

  useEffect(() => {
    clearIntentionalLogout();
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
          <LoadingState label="Checking sign-in status..." />
        </div>
      </main>
    );
  }

  if (authStatus === "authenticated") {
    return <Navigate to={resolvePostLoginPath(memberships, nextParam)} replace />;
  }

  const isMfaBlocked = mfaPending || authStatus === "mfa_required";
  const isLockedOut = retryRemainingSeconds > 0;

  async function onSubmit(values: LoginFormValues) {
    setBannerError(null);

    try {
      const result = await loginMutation.mutateAsync({
        email: values.email.trim(),
        password: values.password,
      });

      if (result.mfaRequired) {
        setMfaPending(true);
        form.setValue("password", "");
        return;
      }

      await queryClient.invalidateQueries({ queryKey: ME_QUERY_KEY });
      const freshMe = await queryClient.fetchQuery({
        queryKey: ME_QUERY_KEY,
        queryFn: fetchMe,
      });
      navigate(resolvePostLoginPath(freshMe.memberships, nextParam), { replace: true });
    } catch (err) {
      if (err instanceof ApiHttpError) {
        const { status, parsed } = err;

        if (status === 401) {
          setBannerError({ message: parsed.message });
          form.setValue("password", "");
          return;
        }

        if (status === 429 && (parsed.code === "RATE_LIMITED" || parsed.code === "ACCOUNT_LOCKED")) {
          const waitSeconds = parsed.retryAfterSeconds ?? 60;
          setRetryRemainingSeconds(waitSeconds);
          setBannerError({ message: parsed.message });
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
      <Card className="w-full max-w-md">
        <CardHeader>
          <p className="text-xs font-semibold uppercase tracking-wide text-brand-600">Click 72 CRM</p>
          <CardTitle className="text-xl">Sign in</CardTitle>
          <CardDescription>Sign in with your business email and password.</CardDescription>
        </CardHeader>

        <CardContent className="space-y-4">
          {sessionEnded && !bannerError && !isMfaBlocked ? (
            <div
              role="status"
              className="rounded-md border border-warning/40 bg-warning/10 px-3 py-2.5 text-sm text-ink"
            >
              Your session has ended. Please sign in again.
            </div>
          ) : null}

          {isMfaBlocked ? (
            <div className="space-y-4">
              <div role="alert" className="rounded-md border border-border bg-surface-muted px-3 py-3 text-sm text-ink">
                Two-factor sign-in is not available yet.
              </div>
              <Button
                type="button"
                variant="outline"
                className="min-h-11 w-full"
                disabled={logoutMutation.isPending}
                onClick={() => logoutMutation.mutate()}
              >
                {logoutMutation.isPending ? "Cancelling…" : "Cancel"}
              </Button>
            </div>
          ) : (
            <>
              {bannerError ? (
                <div
                  role="alert"
                  className="rounded-md border border-danger/30 bg-danger/10 px-3 py-2.5 text-sm text-danger"
                >
                  <p className="font-medium">{bannerError.message}</p>
                  {isLockedOut ? <p className="mt-1">{formatRetryWait(retryRemainingSeconds)}</p> : null}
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
                            placeholder="you@company.com"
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

              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-4 text-sm">
                <Link
                  to="/forgot-password"
                  className="inline-flex min-h-11 items-center text-brand-600 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 rounded-sm px-1"
                >
                  Forgot password?
                </Link>
                <Link
                  to="/register"
                  className="inline-flex min-h-11 items-center text-brand-600 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 rounded-sm px-1"
                >
                  Create an account
                </Link>
              </div>
            </>
          )}
        </CardContent>
      </Card>
    </main>
  );
}
