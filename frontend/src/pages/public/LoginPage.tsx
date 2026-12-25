import { zodResolver } from "@hookform/resolvers/zod";
import { useQueryClient } from "@tanstack/react-query";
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
import { formatRetryWait, PasswordField, useCountdown } from "@/features/auth/account-ui";
import { MfaCodeCard } from "@/features/auth/MfaCodeCard";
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

export function LoginPage() {
  useDocumentTitle("Sign in");

  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const location = useLocation();
  const [searchParams] = useSearchParams();
  const nextParam = searchParams.get("next");

  const { authStatus, memberships } = useMe();
  const [mfaPending, setMfaPending] = useState(false);
  const [bannerError, setBannerError] = useState<{
    message: string;
    requestId?: string;
    accountLocked?: boolean;
  } | null>(null);
  const [retryRemainingSeconds, setRetryRemainingSeconds] = useCountdown(0);

  const locationState = location.state as { sessionEnded?: boolean; passwordReset?: boolean } | null;
  const sessionEnded = hasSessionEndedNotice() || Boolean(locationState?.sessionEnded);
  const passwordReset = Boolean(locationState?.passwordReset);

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
          setBannerError({
            message: parsed.message,
            accountLocked: parsed.code === "ACCOUNT_LOCKED",
          });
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

  const watchedEmail = form.watch("email").trim();
  const forgotPasswordTo = watchedEmail
    ? `/forgot-password?email=${encodeURIComponent(watchedEmail)}`
    : "/forgot-password";

  return (
    <main className="min-h-screen bg-surface-muted text-ink flex items-center justify-center p-4">
      <Card className="w-full max-w-md">
        <CardHeader>
          <p className="text-xs font-semibold uppercase tracking-wide text-brand-600">Click 72 CRM</p>
          <CardTitle className="text-xl">{isMfaBlocked ? "Two-step login" : "Sign in"}</CardTitle>
          <CardDescription>
            {isMfaBlocked
              ? "Confirm your sign-in with your authenticator app or a recovery code."
              : "Sign in with your business email and password."}
          </CardDescription>
        </CardHeader>

        <CardContent className="space-y-4">
          {passwordReset && !bannerError && !isMfaBlocked ? (
            <div
              role="status"
              className="rounded-md border border-brand-500/30 bg-brand-50 px-3 py-2.5 text-sm text-ink"
            >
              Your password was changed. Sign in with the new one.
            </div>
          ) : null}

          {sessionEnded && !passwordReset && !bannerError && !isMfaBlocked ? (
            <div
              role="status"
              className="rounded-md border border-warning/40 bg-warning/10 px-3 py-2.5 text-sm text-ink"
            >
              Your session has ended. Please sign in again.
            </div>
          ) : null}

          {isMfaBlocked ? (
            <MfaCodeCard
              isCancelling={logoutMutation.isPending}
              onCancel={() => logoutMutation.mutate()}
              onVerified={async (recoveryCodesLeft) => {
                await queryClient.invalidateQueries({ queryKey: ME_QUERY_KEY });
                const freshMe = await queryClient.fetchQuery({
                  queryKey: ME_QUERY_KEY,
                  queryFn: fetchMe,
                });
                const target = resolvePostLoginPath(freshMe.memberships, nextParam);
                if (typeof recoveryCodesLeft === "number" && recoveryCodesLeft <= 3) {
                  navigate(target, { replace: true, state: { recoveryCodesLeft } });
                  return;
                }
                navigate(target, { replace: true });
              }}
              onSessionEnded={(message) => {
                setMfaPending(false);
                form.setValue("password", "");
                setBannerError({ message });
                void queryClient.invalidateQueries({ queryKey: ME_QUERY_KEY });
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
                  {isLockedOut ? <p className="mt-1">{formatRetryWait(retryRemainingSeconds)}</p> : null}
                  {bannerError.accountLocked ? (
                    <p className="mt-1">Check your email for a link to choose a new password.</p>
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
                        <PasswordField field={field} autoComplete="current-password" />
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
                  to={forgotPasswordTo}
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
