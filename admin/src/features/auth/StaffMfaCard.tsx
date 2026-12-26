import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { usePlatformMfaMutation } from "@/features/auth/use-platform-auth";
import { ApiHttpError } from "@/lib/api-error";
import { useDocumentTitle } from "@/lib/use-document-title";

export function formatRetryWait(seconds: number): string {
  if (seconds < 60) {
    return "Try again in under a minute.";
  }
  const minutes = Math.ceil(seconds / 60);
  return minutes === 1 ? "Try again in 1 minute." : `Try again in ${minutes} minutes.`;
}

interface StaffMfaCardProps {
  isCancelling: boolean;
  onCancel: () => void;
  onVerified: () => Promise<void> | void;
  onSessionEnded: (message: string) => void;
}

export function StaffMfaCard({ isCancelling, onCancel, onVerified, onSessionEnded }: StaffMfaCardProps) {
  useDocumentTitle("Enter code");

  const mfaMutation = usePlatformMfaMutation();
  const [codeValue, setCodeValue] = useState("");
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [bannerError, setBannerError] = useState<{
    message: string;
    requestId?: string;
    rateLimited?: boolean;
  } | null>(null);
  const [retryRemainingSeconds, setRetryRemainingSeconds] = useState(0);

  const codeInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    codeInputRef.current?.focus();
  }, []);

  useEffect(() => {
    if (retryRemainingSeconds <= 0) return;
    const timer = window.setInterval(() => {
      setRetryRemainingSeconds((prev) => (prev <= 1 ? 0 : prev - 1));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [retryRemainingSeconds]);

  const isLockedOut = retryRemainingSeconds > 0;
  const isBusy = mfaMutation.isPending || isCancelling;

  async function submitCode(rawDigits: string) {
    if (isBusy || isLockedOut) return;

    const trimmed = rawDigits.trim();
    if (!/^\d{6}$/.test(trimmed)) {
      setFieldError("Enter the 6-digit code from your authenticator app.");
      codeInputRef.current?.focus();
      return;
    }

    setFieldError(null);
    setBannerError(null);

    try {
      await mfaMutation.mutateAsync({ code: trimmed });
      await onVerified();
    } catch (err) {
      if (err instanceof ApiHttpError) {
        const { status, parsed } = err;

        if (status === 409) {
          // Another tab already passed the code step for this staff session.
          await onVerified();
          return;
        }

        if (status === 401 && parsed.code === "UNAUTHENTICATED") {
          onSessionEnded("Please sign in again.");
          return;
        }

        if (status === 404) {
          setBannerError({
            message: "We couldn't reach the admin service from this network.",
            requestId: parsed.requestId,
          });
          return;
        }

        if (status === 429 && (parsed.code === "RATE_LIMITED" || parsed.code === "ACCOUNT_LOCKED")) {
          setRetryRemainingSeconds(parsed.retryAfterSeconds ?? 60);
          setBannerError({ message: parsed.message, rateLimited: true });
          return;
        }

        if (status === 422 && parsed.fieldList.length > 0) {
          const codeField = parsed.fieldList.find((f) => f.path === "code");
          if (codeField) {
            setFieldError(codeField.message);
            setCodeValue("");
            window.requestAnimationFrame(() => codeInputRef.current?.focus());
            return;
          }
        }

        setBannerError({ message: parsed.message, requestId: parsed.requestId });
        return;
      }

      setBannerError({ message: "Something went wrong. Please try again." });
    }
  }

  return (
    <div className="space-y-4">
      {bannerError ? (
        <div role="alert" className="rounded-md border border-danger/30 bg-danger/10 px-3 py-2.5 text-sm text-danger">
          <p className="font-medium">{bannerError.message}</p>
          {bannerError.rateLimited && isLockedOut ? (
            <p className="mt-1">{formatRetryWait(retryRemainingSeconds)}</p>
          ) : null}
          {bannerError.requestId ? (
            <p className="mt-1 text-xs text-ink-muted">Request ID: {bannerError.requestId}</p>
          ) : null}
        </div>
      ) : null}

      <form
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          void submitCode(codeValue);
        }}
        className="space-y-4"
      >
        <div className="space-y-1.5">
          <Label htmlFor="staff-mfa-code">Authentication code</Label>
          <Input
            ref={codeInputRef}
            id="staff-mfa-code"
            type="text"
            inputMode="numeric"
            autoComplete="one-time-code"
            maxLength={6}
            placeholder="123456"
            disabled={isBusy}
            aria-invalid={fieldError ? "true" : "false"}
            aria-describedby={fieldError ? "staff-mfa-error" : "staff-mfa-hint"}
            value={codeValue}
            onChange={(e) => {
              const digitsOnly = e.target.value.replace(/\D/g, "").slice(0, 6);
              setCodeValue(digitsOnly);
              if (fieldError) setFieldError(null);
              if (digitsOnly.length === 6 && !isBusy && !isLockedOut) {
                void submitCode(digitsOnly);
              }
            }}
            className="min-h-11 font-mono text-base tracking-widest"
          />
          <p id="staff-mfa-hint" className="text-xs text-ink-muted">
            Enter the 6-digit code from your authenticator app.
          </p>
          {fieldError ? (
            <p id="staff-mfa-error" role="alert" className="text-xs font-medium text-danger">
              {fieldError}
            </p>
          ) : null}
        </div>

        <Button type="submit" className="min-h-11 w-full" disabled={isBusy || isLockedOut}>
          {mfaMutation.isPending ? "Verifying…" : "Verify"}
        </Button>
      </form>

      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3">
        <p className="text-xs text-ink-muted">Lost your phone? Ask another super admin.</p>
        <Button type="button" variant="outline" className="min-h-11" disabled={isBusy} onClick={onCancel}>
          {isCancelling ? "Cancelling…" : "Cancel"}
        </Button>
      </div>
    </div>
  );
}
