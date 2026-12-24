import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useRef } from "react";
import { Link } from "react-router";
import { ErrorState } from "@/components/states/ErrorState";
import { LoadingState } from "@/components/states/LoadingState";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { formatRetryWait, ResendVerificationBox, useCountdown, useTokenFromUrl } from "@/features/auth/account-ui";
import { useVerifyEmailMutation } from "@/features/auth/use-account";
import { ME_QUERY_KEY, useMe } from "@/features/auth/use-me";
import { useDocumentTitle } from "@/lib/use-document-title";

export function VerifyEmailPage() {
  useDocumentTitle("Confirm email");

  const token = useTokenFromUrl();
  const queryClient = useQueryClient();
  const { authStatus, user } = useMe();
  const verifyMutation = useVerifyEmailMutation();
  const mutateVerify = verifyMutation.mutate;

  const submittedTokenRef = useRef<string | null>(null);
  const [retryRemainingSeconds, setRetryRemainingSeconds] = useCountdown(0);

  const submitVerify = useCallback(
    (targetToken: string) => {
      mutateVerify(
        { token: targetToken },
        {
          onSuccess: () => {
            void queryClient.invalidateQueries({ queryKey: ME_QUERY_KEY });
          },
          onError: (err) => {
            if (err.status === 429 && err.parsed.code === "RATE_LIMITED") {
              setRetryRemainingSeconds(err.parsed.retryAfterSeconds ?? 60);
            }
          },
        },
      );
    },
    [mutateVerify, queryClient, setRetryRemainingSeconds],
  );

  useEffect(() => {
    if (!token) return;
    if (submittedTokenRef.current === token) return;
    submittedTokenRef.current = token;
    submitVerify(token);
  }, [submitVerify, token]);

  function handleRetry() {
    if (!token || retryRemainingSeconds > 0) return;
    submitVerify(token);
  }

  const isMissingToken = !token;
  const isExpiredTokenError =
    verifyMutation.isError &&
    verifyMutation.error.status === 422 &&
    verifyMutation.error.parsed.fieldList.some((field) => field.path === "token");
  const isRateLimitedError =
    verifyMutation.isError &&
    verifyMutation.error.status === 429 &&
    verifyMutation.error.parsed.code === "RATE_LIMITED";

  return (
    <main className="min-h-screen bg-surface-muted text-ink flex items-center justify-center p-4">
      <Card className="w-full max-w-md">
        <CardHeader>
          <p className="text-xs font-semibold uppercase tracking-wide text-brand-600">Click 72 CRM</p>
          <CardTitle className="text-xl">Confirm email</CardTitle>
          <CardDescription>Verifying your email link for your Click 72 CRM account.</CardDescription>
        </CardHeader>

        <CardContent className="space-y-4">
          {!isMissingToken && (verifyMutation.isIdle || verifyMutation.isPending) ? (
            <LoadingState label="Confirming your email…" />
          ) : null}

          {verifyMutation.isSuccess ? (
            <div className="space-y-4">
              <div
                role="status"
                className="rounded-md border border-brand-500/30 bg-brand-50 px-3.5 py-3 text-sm font-medium text-ink"
              >
                Your email is confirmed.
              </div>
              <Button asChild className="min-h-11 w-full">
                <Link to={authStatus === "authenticated" ? "/" : "/login"}>
                  {authStatus === "authenticated" ? "Go to my business" : "Sign in"}
                </Link>
              </Button>
            </div>
          ) : null}

          {isMissingToken || isExpiredTokenError ? (
            <div className="space-y-4">
              <div
                role="alert"
                className="rounded-md border border-danger/30 bg-danger/10 px-3.5 py-3 text-sm text-danger"
              >
                This link has expired or was already used.
              </div>
              <ResendVerificationBox defaultEmail={user?.email ?? ""} submitLabel="Send a new link" />
            </div>
          ) : null}

          {isRateLimitedError ? (
            <div className="space-y-4">
              <div
                role="alert"
                className="rounded-md border border-danger/30 bg-danger/10 px-3.5 py-3 text-sm text-danger"
              >
                <p className="font-medium">Too many requests. Please wait a while and try again.</p>
                {retryRemainingSeconds > 0 ? <p className="mt-1">{formatRetryWait(retryRemainingSeconds)}</p> : null}
              </div>
              <Button
                type="button"
                className="min-h-11 w-full"
                disabled={retryRemainingSeconds > 0 || verifyMutation.isPending}
                onClick={handleRetry}
              >
                {retryRemainingSeconds > 0 ? `Try again (${retryRemainingSeconds}s)` : "Try again"}
              </Button>
            </div>
          ) : null}

          {verifyMutation.isError && !isExpiredTokenError && !isRateLimitedError ? (
            <ErrorState
              message={verifyMutation.error.parsed.message}
              requestId={verifyMutation.error.parsed.requestId}
              onRetry={handleRetry}
            />
          ) : null}

          {!verifyMutation.isSuccess ? (
            <div className="border-t border-border pt-4 text-sm">
              <Link
                to={authStatus === "authenticated" ? "/" : "/login"}
                className="inline-flex min-h-11 items-center font-medium text-brand-600 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 rounded-sm px-1"
              >
                {authStatus === "authenticated" ? "Go to my business" : "Back to sign in"}
              </Link>
            </div>
          ) : null}
        </CardContent>
      </Card>
    </main>
  );
}
