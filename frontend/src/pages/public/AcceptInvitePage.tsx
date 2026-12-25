import { zodResolver } from "@hookform/resolvers/zod";
import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useRef, useState } from "react";
import { useForm } from "react-hook-form";
import { Link, useNavigate } from "react-router";
import { z } from "zod";
import { ErrorState } from "@/components/states/ErrorState";
import { LoadingState } from "@/components/states/LoadingState";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Form, FormControl, FormField, FormItem, FormLabel, FormMessage } from "@/components/ui/form";
import { Input } from "@/components/ui/input";
import { formatRetryWait, PasswordField, useCountdown, useTokenFromUrl } from "@/features/auth/account-ui";
import {
  clearPendingInviteToken,
  getPendingInviteToken,
  setPendingInviteToken,
} from "@/features/auth/invite-token-store";
import { type InvitationLookup, useInviteAcceptMutation, useInviteLookupMutation } from "@/features/auth/use-account";
import { useLogoutMutation } from "@/features/auth/use-auth";
import { fetchMe, ME_QUERY_KEY, useMe } from "@/features/auth/use-me";
import { ApiHttpError } from "@/lib/api-error";
import { useDocumentTitle } from "@/lib/use-document-title";

const newAccountAcceptSchema = z
  .object({
    name: z.string().trim().min(1, "Enter your name.").max(100, "Use at most 100 characters."),
    password: z.string().min(1, "Enter a password.").max(128, "Use at most 128 characters for the password."),
    confirmPassword: z
      .string()
      .min(1, "Type your password again.")
      .max(128, "Use at most 128 characters for the password."),
  })
  .refine((values) => values.password === values.confirmPassword, {
    path: ["confirmPassword"],
    message: "The passwords don't match.",
  });

type NewAccountAcceptValues = z.infer<typeof newAccountAcceptSchema>;

export function AcceptInvitePage() {
  useDocumentTitle("Join a business");

  const urlToken = useTokenFromUrl();
  const [memoryToken] = useState<string | null>(() => getPendingInviteToken());
  const effectiveToken = urlToken ?? memoryToken;

  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const { authStatus, user } = useMe();

  const lookupMutation = useInviteLookupMutation();
  const mutateLookup = lookupMutation.mutate;
  const acceptMutation = useInviteAcceptMutation();
  const logoutMutation = useLogoutMutation({
    onLoggedOut: () => {
      if (effectiveToken) {
        setPendingInviteToken(effectiveToken);
      }
      navigate("/login?next=%2Faccept-invite", { replace: true });
    },
  });

  const submittedLookupRef = useRef<string | null>(null);
  const [lookupResult, setLookupResult] = useState<InvitationLookup | null>(null);
  const [expiredLink, setExpiredLink] = useState(false);
  const [needsLoginError, setNeedsLoginError] = useState<string | null>(null);
  const [bannerError, setBannerError] = useState<{
    message: string;
    requestId?: string;
    rateLimited?: boolean;
  } | null>(null);
  const [retryRemainingSeconds, setRetryRemainingSeconds] = useCountdown(0);

  const form = useForm<NewAccountAcceptValues>({
    resolver: zodResolver(newAccountAcceptSchema),
    defaultValues: {
      name: "",
      password: "",
      confirmPassword: "",
    },
  });

  const runLookup = useCallback(
    (targetToken: string) => {
      setBannerError(null);
      mutateLookup(
        { token: targetToken },
        {
          onSuccess: (data) => {
            setLookupResult(data);
            setExpiredLink(false);
          },
          onError: (err) => {
            if (err.status === 422 && err.parsed.fieldList.some((f) => f.path === "token")) {
              clearPendingInviteToken();
              setExpiredLink(true);
              return;
            }
            if (err.status === 429 && err.parsed.code === "RATE_LIMITED") {
              setRetryRemainingSeconds(err.parsed.retryAfterSeconds ?? 60);
              setBannerError({ message: err.parsed.message, rateLimited: true });
              return;
            }
            setBannerError({ message: err.parsed.message, requestId: err.parsed.requestId });
          },
        },
      );
    },
    [mutateLookup, setRetryRemainingSeconds],
  );

  useEffect(() => {
    if (!effectiveToken) return;
    if (submittedLookupRef.current === effectiveToken) return;
    submittedLookupRef.current = effectiveToken;
    runLookup(effectiveToken);
  }, [effectiveToken, runLookup]);

  function handleGoToLogin() {
    if (effectiveToken) {
      setPendingInviteToken(effectiveToken);
    }
    navigate("/login?next=%2Faccept-invite");
  }

  async function finishAcceptedJoin(tenantId: string) {
    clearPendingInviteToken();
    await queryClient.invalidateQueries({ queryKey: ME_QUERY_KEY });
    await queryClient.fetchQuery({
      queryKey: ME_QUERY_KEY,
      queryFn: fetchMe,
    });
    navigate(`/t/${tenantId}/dashboard`, { replace: true });
  }

  async function handleAcceptNewAccount(values: NewAccountAcceptValues) {
    if (!effectiveToken) {
      setExpiredLink(true);
      return;
    }
    setBannerError(null);
    setNeedsLoginError(null);

    try {
      const res = await acceptMutation.mutateAsync({
        token: effectiveToken,
        name: values.name.trim(),
        password: values.password,
      });
      await finishAcceptedJoin(res.tenantId);
    } catch (err) {
      handleAcceptError(err);
    }
  }

  async function handleAcceptExistingAccount() {
    if (!effectiveToken) {
      setExpiredLink(true);
      return;
    }
    setBannerError(null);
    setNeedsLoginError(null);

    try {
      const res = await acceptMutation.mutateAsync({ token: effectiveToken });
      await finishAcceptedJoin(res.tenantId);
    } catch (err) {
      handleAcceptError(err);
    }
  }

  function handleAcceptError(err: unknown) {
    if (err instanceof ApiHttpError) {
      const { status, parsed } = err;
      if (status === 401) {
        setNeedsLoginError(parsed.message);
        return;
      }
      if (status === 429 && parsed.code === "RATE_LIMITED") {
        setRetryRemainingSeconds(parsed.retryAfterSeconds ?? 60);
        setBannerError({ message: parsed.message, rateLimited: true });
        return;
      }
      if (status === 422 && parsed.fieldList.length > 0) {
        if (parsed.fieldList.some((field) => field.path === "token")) {
          clearPendingInviteToken();
          setExpiredLink(true);
          return;
        }
        let hasUnmapped = false;
        for (const field of parsed.fieldList) {
          if (field.path === "name" || field.path === "password") {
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

  const isRateLimited = retryRemainingSeconds > 0;
  const isMissingOrExpired = !effectiveToken || expiredLink;
  const isLookupLoading = !isMissingOrExpired && !lookupResult && (lookupMutation.isIdle || lookupMutation.isPending);

  const isMatchingSignedInUser =
    Boolean(lookupResult) &&
    authStatus === "authenticated" &&
    Boolean(user?.email) &&
    user?.email.toLowerCase() === lookupResult?.email.toLowerCase();

  const isSignedInAsSomeoneElse =
    Boolean(lookupResult) &&
    authStatus === "authenticated" &&
    Boolean(user?.email) &&
    user?.email.toLowerCase() !== lookupResult?.email.toLowerCase();

  return (
    <main className="min-h-screen bg-surface-muted text-ink flex items-center justify-center p-4">
      <Card className="w-full max-w-md">
        <CardHeader>
          <p className="text-xs font-semibold uppercase tracking-wide text-brand-600">Click 72 CRM</p>
          <CardTitle className="text-xl">
            {lookupResult ? (
              <>
                Join <span className="font-bold">{lookupResult.businessName}</span> as{" "}
                <span className="font-bold">{lookupResult.roleName}</span>
              </>
            ) : (
              "Join a business"
            )}
          </CardTitle>
          <CardDescription>
            {lookupResult
              ? `Invitation for ${lookupResult.email}`
              : "Accept your team invitation to access the workspace."}
          </CardDescription>
        </CardHeader>

        <CardContent className="space-y-4">
          {isMissingOrExpired ? (
            <div className="space-y-4">
              <div
                role="alert"
                className="rounded-md border border-danger/30 bg-danger/10 px-3.5 py-3 text-sm text-danger"
              >
                This link has expired or was already used. Ask whoever invited you to send a new invitation.
              </div>
              <Button asChild variant="outline" className="min-h-11 w-full">
                <Link to="/login">Go to sign in</Link>
              </Button>
            </div>
          ) : isLookupLoading ? (
            <LoadingState label="Checking your invitation…" />
          ) : !lookupResult && lookupMutation.isError ? (
            bannerError?.rateLimited ? (
              <div className="space-y-4">
                <div
                  role="alert"
                  className="rounded-md border border-danger/30 bg-danger/10 px-3.5 py-3 text-sm text-danger"
                >
                  <p className="font-medium">{bannerError.message}</p>
                  {isRateLimited ? <p className="mt-1">{formatRetryWait(retryRemainingSeconds)}</p> : null}
                </div>
                <Button
                  type="button"
                  className="min-h-11 w-full"
                  disabled={isRateLimited}
                  onClick={() => effectiveToken && runLookup(effectiveToken)}
                >
                  {isRateLimited ? `Try again (${retryRemainingSeconds}s)` : "Try again"}
                </Button>
              </div>
            ) : (
              <ErrorState
                message={lookupMutation.error.parsed.message}
                requestId={lookupMutation.error.parsed.requestId}
                onRetry={() => effectiveToken && runLookup(effectiveToken)}
              />
            )
          ) : lookupResult ? (
            <>
              {bannerError ? (
                <div
                  role="alert"
                  className="rounded-md border border-danger/30 bg-danger/10 px-3 py-2.5 text-sm text-danger"
                >
                  <p className="font-medium">{bannerError.message}</p>
                  {bannerError.rateLimited && isRateLimited ? (
                    <p className="mt-1">{formatRetryWait(retryRemainingSeconds)}</p>
                  ) : null}
                  {bannerError.requestId ? (
                    <p className="mt-1 text-xs text-ink-muted">Request ID: {bannerError.requestId}</p>
                  ) : null}
                </div>
              ) : null}

              {needsLoginError ? (
                <div className="space-y-3">
                  <div
                    role="alert"
                    className="rounded-md border border-warning/40 bg-warning/10 px-3.5 py-3 text-sm text-ink"
                  >
                    {needsLoginError}
                  </div>
                  <Button type="button" className="min-h-11 w-full" onClick={handleGoToLogin}>
                    Sign in
                  </Button>
                </div>
              ) : !lookupResult.accountExists ? (
                <Form {...form}>
                  <form onSubmit={form.handleSubmit(handleAcceptNewAccount)} noValidate className="space-y-4">
                    <FormField
                      control={form.control}
                      name="name"
                      render={({ field }) => (
                        <FormItem>
                          <FormLabel>Your name</FormLabel>
                          <FormControl>
                            <Input
                              type="text"
                              autoComplete="name"
                              placeholder="Asha Verma"
                              maxLength={100}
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
                          <PasswordField field={field} autoComplete="new-password" showRuleHint />
                          <FormMessage />
                        </FormItem>
                      )}
                    />

                    <FormField
                      control={form.control}
                      name="confirmPassword"
                      render={({ field }) => (
                        <FormItem>
                          <FormLabel>Type it again</FormLabel>
                          <PasswordField field={field} autoComplete="new-password" />
                          <FormMessage />
                        </FormItem>
                      )}
                    />

                    <Button
                      type="submit"
                      className="min-h-11 w-full"
                      disabled={acceptMutation.isPending || isRateLimited}
                    >
                      {acceptMutation.isPending ? "Joining…" : `Join ${lookupResult.businessName}`}
                    </Button>
                  </form>
                </Form>
              ) : authStatus === "loading" ? (
                <LoadingState label="Checking your session…" />
              ) : isMatchingSignedInUser ? (
                <div className="space-y-4">
                  <p className="text-sm text-ink-muted">
                    Signed in as <span className="font-medium text-ink">{user?.email}</span>.
                  </p>
                  <Button
                    type="button"
                    className="min-h-11 w-full"
                    disabled={acceptMutation.isPending || isRateLimited}
                    onClick={handleAcceptExistingAccount}
                  >
                    {acceptMutation.isPending ? "Joining…" : `Join ${lookupResult.businessName}`}
                  </Button>
                </div>
              ) : (
                <div className="space-y-3">
                  <div
                    role="status"
                    className="rounded-md border border-border bg-surface-muted px-3.5 py-3 text-sm text-ink"
                  >
                    Sign in as <span className="font-medium">{lookupResult.email}</span> to accept.
                  </div>

                  {isSignedInAsSomeoneElse ? (
                    <div className="space-y-3">
                      <p className="text-xs text-ink-muted">
                        Currently signed in as <span className="font-medium text-ink">{user?.email}</span>.
                      </p>
                      <Button
                        type="button"
                        className="min-h-11 w-full"
                        disabled={logoutMutation.isPending}
                        onClick={() => logoutMutation.mutate()}
                      >
                        {logoutMutation.isPending ? "Signing out…" : "Sign out and switch account"}
                      </Button>
                    </div>
                  ) : (
                    <Button type="button" className="min-h-11 w-full" onClick={handleGoToLogin}>
                      Sign in
                    </Button>
                  )}
                </div>
              )}
            </>
          ) : null}
        </CardContent>
      </Card>
    </main>
  );
}
