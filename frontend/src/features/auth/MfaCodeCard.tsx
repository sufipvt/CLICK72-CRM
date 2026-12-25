import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { formatRetryWait, useCountdown } from "@/features/auth/account-ui";
import { useMfaVerifyMutation } from "@/features/auth/use-security";
import { ApiHttpError } from "@/lib/api-error";
import { useDocumentTitle } from "@/lib/use-document-title";

interface MfaCodeCardProps {
  isCancelling: boolean;
  onCancel: () => void;
  onVerified: (recoveryCodesLeft: number | null) => Promise<void> | void;
  onSessionEnded: (message: string) => void;
}

export function MfaCodeCard({ isCancelling, onCancel, onVerified, onSessionEnded }: MfaCodeCardProps) {
  useDocumentTitle("Two-step code");

  const mfaMutation = useMfaVerifyMutation();
  const [mode, setMode] = useState<"totp" | "recovery">("totp");
  const [codeValue, setCodeValue] = useState("");
  const [recoveryValue, setRecoveryValue] = useState("");
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [bannerError, setBannerError] = useState<{
    message: string;
    requestId?: string;
    accountLocked?: boolean;
    rateLimited?: boolean;
  } | null>(null);
  const [retryRemainingSeconds, setRetryRemainingSeconds] = useCountdown(0);

  const codeInputRef = useRef<HTMLInputElement>(null);
  const recoveryInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (mode === "totp") {
      codeInputRef.current?.focus();
    } else {
      recoveryInputRef.current?.focus();
    }
  }, [mode]);

  const isLockedOut = retryRemainingSeconds > 0;
  const isBusy = mfaMutation.isPending || isCancelling;

  async function submitTotp(rawDigits: string) {
    if (isBusy || isLockedOut) return;
    const trimmed = rawDigits.trim();
    if (!/^\d{6}$/.test(trimmed)) {
      setFieldError("Enter the 6-digit code from your authenticator app.");
      codeInputRef.current?.focus();
      return;
    }
    await submitPayload({ code: trimmed }, "totp");
  }

  async function submitRecovery() {
    if (isBusy || isLockedOut) return;
    const trimmed = recoveryValue.trim();
    if (!trimmed) {
      setFieldError("Enter one of your recovery codes.");
      recoveryInputRef.current?.focus();
      return;
    }
    await submitPayload({ recoveryCode: trimmed }, "recovery");
  }

  async function submitPayload(body: { code: string } | { recoveryCode: string }, submittedMode: "totp" | "recovery") {
    setFieldError(null);
    setBannerError(null);

    try {
      const result = await mfaMutation.mutateAsync(body);
      await onVerified(result.recoveryCodesLeft);
    } catch (err) {
      if (err instanceof ApiHttpError) {
        const { status, parsed } = err;

        if (status === 409) {
          // Another tab already completed the code step for this session.
          await onVerified(null);
          return;
        }

        if (status === 401 && parsed.code === "UNAUTHENTICATED") {
          onSessionEnded(parsed.message);
          return;
        }

        if (status === 429 && (parsed.code === "RATE_LIMITED" || parsed.code === "ACCOUNT_LOCKED")) {
          setRetryRemainingSeconds(parsed.retryAfterSeconds ?? 60);
          setBannerError({
            message: parsed.message,
            accountLocked: parsed.code === "ACCOUNT_LOCKED",
            rateLimited: true,
          });
          return;
        }

        if (status === 422 && parsed.fieldList.length > 0) {
          const codeField = parsed.fieldList.find((f) => f.path === "code" || f.path === "recoveryCode");
          if (codeField) {
            setFieldError(codeField.message);
            if (submittedMode === "totp") {
              setCodeValue("");
              window.requestAnimationFrame(() => codeInputRef.current?.focus());
            } else {
              setRecoveryValue("");
              window.requestAnimationFrame(() => recoveryInputRef.current?.focus());
            }
            return;
          }
        }

        setBannerError({ message: parsed.message, requestId: parsed.requestId });
        return;
      }

      setBannerError({ message: "Something went wrong. Please try again." });
    }
  }

  function switchMode(nextMode: "totp" | "recovery") {
    setMode(nextMode);
    setFieldError(null);
    setBannerError(null);
  }

  return (
    <div className="space-y-4">
      {bannerError ? (
        <div role="alert" className="rounded-md border border-danger/30 bg-danger/10 px-3 py-2.5 text-sm text-danger">
          <p className="font-medium">{bannerError.message}</p>
          {bannerError.rateLimited && isLockedOut ? (
            <p className="mt-1">{formatRetryWait(retryRemainingSeconds)}</p>
          ) : null}
          {bannerError.accountLocked ? (
            <p className="mt-1">Check your email for a link to choose a new password.</p>
          ) : null}
          {bannerError.requestId ? (
            <p className="mt-1 text-xs text-ink-muted">Request ID: {bannerError.requestId}</p>
          ) : null}
        </div>
      ) : null}

      {mode === "totp" ? (
        <form
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            void submitTotp(codeValue);
          }}
          className="space-y-4"
        >
          <div className="space-y-1.5">
            <Label htmlFor="mfa-totp-code">Authentication code</Label>
            <Input
              ref={codeInputRef}
              id="mfa-totp-code"
              type="text"
              inputMode="numeric"
              autoComplete="one-time-code"
              maxLength={6}
              placeholder="123456"
              disabled={isBusy}
              aria-invalid={fieldError ? "true" : "false"}
              aria-describedby={fieldError ? "mfa-totp-error" : "mfa-totp-hint"}
              value={codeValue}
              onChange={(e) => {
                const digitsOnly = e.target.value.replace(/\D/g, "").slice(0, 6);
                setCodeValue(digitsOnly);
                if (fieldError) setFieldError(null);
                if (digitsOnly.length === 6 && !isBusy && !isLockedOut) {
                  void submitTotp(digitsOnly);
                }
              }}
              className="min-h-11 font-mono text-base tracking-widest"
            />
            <p id="mfa-totp-hint" className="text-xs text-ink-muted">
              Enter the 6-digit code from your authenticator app.
            </p>
            {fieldError ? (
              <p id="mfa-totp-error" className="text-xs font-medium text-danger">
                {fieldError}
              </p>
            ) : null}
          </div>

          <Button type="submit" className="min-h-11 w-full" disabled={isBusy || isLockedOut}>
            {mfaMutation.isPending ? "Verifying…" : "Verify"}
          </Button>
        </form>
      ) : (
        <form
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            void submitRecovery();
          }}
          className="space-y-4"
        >
          <div className="space-y-1.5">
            <Label htmlFor="mfa-recovery-code">Recovery code</Label>
            <Input
              ref={recoveryInputRef}
              id="mfa-recovery-code"
              type="text"
              autoComplete="one-time-code"
              placeholder="k7m2p-x9q4a"
              disabled={isBusy}
              aria-invalid={fieldError ? "true" : "false"}
              aria-describedby={fieldError ? "mfa-recovery-error" : "mfa-recovery-hint"}
              value={recoveryValue}
              onChange={(e) => {
                setRecoveryValue(e.target.value);
                if (fieldError) setFieldError(null);
              }}
              className="min-h-11 font-mono"
            />
            <p id="mfa-recovery-hint" className="text-xs text-ink-muted">
              Each recovery code works once.
            </p>
            {fieldError ? (
              <p id="mfa-recovery-error" className="text-xs font-medium text-danger">
                {fieldError}
              </p>
            ) : null}
          </div>

          <Button type="submit" className="min-h-11 w-full" disabled={isBusy || isLockedOut}>
            {mfaMutation.isPending ? "Verifying…" : "Verify recovery code"}
          </Button>
        </form>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3">
        <button
          type="button"
          disabled={isBusy}
          onClick={() => switchMode(mode === "totp" ? "recovery" : "totp")}
          className="inline-flex min-h-11 items-center text-sm font-medium text-brand-600 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 rounded-sm px-1 cursor-pointer disabled:opacity-50"
        >
          {mode === "totp" ? "Use a recovery code" : "Use authenticator code instead"}
        </button>

        <Button type="button" variant="outline" className="min-h-11" disabled={isBusy} onClick={onCancel}>
          {isCancelling ? "Cancelling…" : "Cancel"}
        </Button>
      </div>
    </div>
  );
}
