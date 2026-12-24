import { useState } from "react";
import { Link, useLocation } from "react-router";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { formatRetryWait, ResendVerificationBox, useCountdown, VagueSentNotice } from "@/features/auth/account-ui";
import { useResendVerificationMutation } from "@/features/auth/use-account";
import { ApiHttpError } from "@/lib/api-error";
import { useDocumentTitle } from "@/lib/use-document-title";

export function CheckInboxPage() {
  useDocumentTitle("Check your inbox");

  const location = useLocation();
  const stateEmail = (location.state as { email?: unknown } | null)?.email;
  const knownEmail = typeof stateEmail === "string" && stateEmail.trim().length > 0 ? stateEmail.trim() : null;

  const resendMutation = useResendVerificationMutation();
  const [resentCount, setResentCount] = useState(0);
  const [cooldownSeconds, setCooldownSeconds] = useCountdown(0);
  const [bannerError, setBannerError] = useState<{
    message: string;
    requestId?: string;
    rateLimited?: boolean;
  } | null>(null);

  async function handleKnownEmailResend() {
    if (!knownEmail) return;
    setBannerError(null);

    try {
      await resendMutation.mutateAsync({ email: knownEmail });
      setResentCount((prev) => prev + 1);
      setCooldownSeconds(60);
    } catch (err) {
      if (err instanceof ApiHttpError) {
        const { status, parsed } = err;
        if (status === 429 && parsed.code === "RATE_LIMITED") {
          setCooldownSeconds(parsed.retryAfterSeconds ?? 60);
          setBannerError({
            message: "Too many requests. Please wait a while and try again.",
            rateLimited: true,
          });
          return;
        }
        setBannerError({ message: parsed.message, requestId: parsed.requestId });
        return;
      }

      setBannerError({ message: "Something went wrong. Please try again." });
    }
  }

  const isCoolingDown = cooldownSeconds > 0;

  return (
    <main className="min-h-screen bg-surface-muted text-ink flex items-center justify-center p-4">
      <Card className="w-full max-w-md">
        <CardHeader>
          <p className="text-xs font-semibold uppercase tracking-wide text-brand-600">Click 72 CRM</p>
          <CardTitle className="text-xl">Check your inbox</CardTitle>
          <CardDescription>Confirm your email address before signing in.</CardDescription>
        </CardHeader>

        <CardContent className="space-y-4">
          <VagueSentNotice key={resentCount} />

          {knownEmail ? (
            <div className="space-y-3">
              <p className="text-sm text-ink-muted">
                We&apos;ll use: <span className="font-medium text-ink break-all">{knownEmail}</span>
              </p>

              {bannerError ? (
                <div
                  role="alert"
                  className="rounded-md border border-danger/30 bg-danger/10 px-3 py-2.5 text-sm text-danger"
                >
                  <p className="font-medium">{bannerError.message}</p>
                  {bannerError.rateLimited && isCoolingDown ? (
                    <p className="mt-1">{formatRetryWait(cooldownSeconds)}</p>
                  ) : null}
                  {bannerError.requestId ? (
                    <p className="mt-1 text-xs text-ink-muted">Request ID: {bannerError.requestId}</p>
                  ) : null}
                </div>
              ) : null}

              <Button
                type="button"
                variant="outline"
                className="min-h-11 w-full"
                disabled={resendMutation.isPending || isCoolingDown}
                onClick={handleKnownEmailResend}
              >
                {resendMutation.isPending
                  ? "Sending…"
                  : isCoolingDown
                    ? `Send it again (${cooldownSeconds}s)`
                    : "Send it again"}
              </Button>
            </div>
          ) : (
            <ResendVerificationBox submitLabel="Send it again" />
          )}

          <div className="border-t border-border pt-4 text-sm">
            <Link
              to="/login"
              className="inline-flex min-h-11 items-center font-medium text-brand-600 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 rounded-sm px-1"
            >
              Sign in
            </Link>
          </div>
        </CardContent>
      </Card>
    </main>
  );
}
