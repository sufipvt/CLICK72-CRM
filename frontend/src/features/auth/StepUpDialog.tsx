import { Eye, EyeOff } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { showToast } from "@/components/ui/toast";
import { formatRetryWait, useCountdown } from "@/features/auth/account-ui";
import { useMe } from "@/features/auth/use-me";
import { useStepUpMutation } from "@/features/auth/use-security";
import { ApiHttpError } from "@/lib/api-error";

interface StepUpDialogProps {
  open: boolean;
  onComplete: (confirmed: boolean) => void;
}

export function StepUpDialog({ open, onComplete }: StepUpDialogProps) {
  const { user } = useMe();
  const mfaEnabled = Boolean(user?.mfaEnabled);
  const stepUpMutation = useStepUpMutation();

  const [mode, setMode] = useState<"totp" | "recovery">("totp");
  const [codeValue, setCodeValue] = useState("");
  const [recoveryValue, setRecoveryValue] = useState("");
  const [passwordValue, setPasswordValue] = useState("");
  const [showPassword, setShowPassword] = useState(false);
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
  const passwordInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    setMode("totp");
    setCodeValue("");
    setRecoveryValue("");
    setPasswordValue("");
    setShowPassword(false);
    setFieldError(null);
    setBannerError(null);

    const timer = window.setTimeout(() => {
      if (mfaEnabled) {
        codeInputRef.current?.focus();
      } else {
        passwordInputRef.current?.focus();
      }
    }, 30);
    return () => window.clearTimeout(timer);
  }, [mfaEnabled, open]);

  const isLockedOut = retryRemainingSeconds > 0;
  const isPending = stepUpMutation.isPending;

  async function submitStepUp(
    body: { code: string } | { recoveryCode: string } | { password: string },
    kind: "totp" | "recovery" | "password",
  ) {
    if (isPending || isLockedOut) return;
    setFieldError(null);
    setBannerError(null);

    try {
      const result = await stepUpMutation.mutateAsync(body);
      if (typeof result.recoveryCodesLeft === "number" && result.recoveryCodesLeft <= 3) {
        showToast({
          message:
            result.recoveryCodesLeft === 1
              ? "You have 1 recovery code left. Make new ones in Account settings."
              : `You have ${result.recoveryCodesLeft} recovery codes left. Make new ones in Account settings.`,
          variant: "default",
        });
      }
      onComplete(true);
    } catch (err) {
      if (err instanceof ApiHttpError) {
        const { status, parsed } = err;

        if (status === 401 && parsed.code === "UNAUTHENTICATED") {
          onComplete(false);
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
          const matched = parsed.fieldList.find(
            (f) => f.path === "code" || f.path === "recoveryCode" || f.path === "password",
          );
          if (matched) {
            setFieldError(matched.message);
            if (kind === "totp") {
              setCodeValue("");
              window.requestAnimationFrame(() => codeInputRef.current?.focus());
            } else if (kind === "recovery") {
              setRecoveryValue("");
              window.requestAnimationFrame(() => recoveryInputRef.current?.focus());
            } else {
              setPasswordValue("");
              window.requestAnimationFrame(() => passwordInputRef.current?.focus());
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

  function handleFormSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!mfaEnabled) {
      if (!passwordValue) {
        setFieldError("Enter your password.");
        passwordInputRef.current?.focus();
        return;
      }
      void submitStepUp({ password: passwordValue }, "password");
      return;
    }

    if (mode === "totp") {
      if (!/^\d{6}$/.test(codeValue.trim())) {
        setFieldError("Enter the 6-digit code from your authenticator app.");
        codeInputRef.current?.focus();
        return;
      }
      void submitStepUp({ code: codeValue.trim() }, "totp");
      return;
    }

    if (!recoveryValue.trim()) {
      setFieldError("Enter one of your recovery codes.");
      recoveryInputRef.current?.focus();
      return;
    }
    void submitStepUp({ recoveryCode: recoveryValue.trim() }, "recovery");
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen && !isPending) {
          onComplete(false);
        }
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Confirm it&apos;s you</DialogTitle>
          <DialogDescription>Confirm it&apos;s you. This keeps working for 5 minutes.</DialogDescription>
        </DialogHeader>

        <form noValidate onSubmit={handleFormSubmit} className="space-y-4">
          {bannerError ? (
            <div
              role="alert"
              className="rounded-md border border-danger/30 bg-danger/10 px-3 py-2.5 text-sm text-danger"
            >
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

          {!mfaEnabled ? (
            <div className="space-y-1.5">
              <Label htmlFor="stepup-password">Password</Label>
              <div className="relative">
                <Input
                  ref={passwordInputRef}
                  id="stepup-password"
                  type={showPassword ? "text" : "password"}
                  autoComplete="current-password"
                  disabled={isPending}
                  aria-invalid={fieldError ? "true" : "false"}
                  aria-describedby={fieldError ? "stepup-error" : undefined}
                  value={passwordValue}
                  onChange={(e) => {
                    setPasswordValue(e.target.value);
                    if (fieldError) setFieldError(null);
                  }}
                  className="min-h-11 pr-12"
                />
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
              {fieldError ? (
                <p id="stepup-error" className="text-xs font-medium text-danger">
                  {fieldError}
                </p>
              ) : null}
            </div>
          ) : mode === "totp" ? (
            <div className="space-y-2">
              <div className="space-y-1.5">
                <Label htmlFor="stepup-totp-code">Authentication code</Label>
                <Input
                  ref={codeInputRef}
                  id="stepup-totp-code"
                  type="text"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  maxLength={6}
                  placeholder="123456"
                  disabled={isPending}
                  aria-invalid={fieldError ? "true" : "false"}
                  aria-describedby={fieldError ? "stepup-error" : undefined}
                  value={codeValue}
                  onChange={(e) => {
                    const digitsOnly = e.target.value.replace(/\D/g, "").slice(0, 6);
                    setCodeValue(digitsOnly);
                    if (fieldError) setFieldError(null);
                    if (digitsOnly.length === 6 && !isPending && !isLockedOut) {
                      void submitStepUp({ code: digitsOnly }, "totp");
                    }
                  }}
                  className="min-h-11 font-mono text-base tracking-widest"
                />
                {fieldError ? (
                  <p id="stepup-error" className="text-xs font-medium text-danger">
                    {fieldError}
                  </p>
                ) : null}
              </div>

              <button
                type="button"
                disabled={isPending}
                onClick={() => {
                  setMode("recovery");
                  setFieldError(null);
                  setBannerError(null);
                  window.requestAnimationFrame(() => recoveryInputRef.current?.focus());
                }}
                className="inline-flex min-h-9 items-center text-xs font-medium text-brand-600 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 rounded-sm cursor-pointer"
              >
                Use a recovery code
              </button>
            </div>
          ) : (
            <div className="space-y-2">
              <div className="space-y-1.5">
                <Label htmlFor="stepup-recovery-code">Recovery code</Label>
                <Input
                  ref={recoveryInputRef}
                  id="stepup-recovery-code"
                  type="text"
                  autoComplete="one-time-code"
                  placeholder="k7m2p-x9q4a"
                  disabled={isPending}
                  aria-invalid={fieldError ? "true" : "false"}
                  aria-describedby={fieldError ? "stepup-error" : undefined}
                  value={recoveryValue}
                  onChange={(e) => {
                    setRecoveryValue(e.target.value);
                    if (fieldError) setFieldError(null);
                  }}
                  className="min-h-11 font-mono"
                />
                {fieldError ? (
                  <p id="stepup-error" className="text-xs font-medium text-danger">
                    {fieldError}
                  </p>
                ) : null}
              </div>

              <button
                type="button"
                disabled={isPending}
                onClick={() => {
                  setMode("totp");
                  setFieldError(null);
                  setBannerError(null);
                  window.requestAnimationFrame(() => codeInputRef.current?.focus());
                }}
                className="inline-flex min-h-9 items-center text-xs font-medium text-brand-600 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 rounded-sm cursor-pointer"
              >
                Use authenticator code instead
              </button>
            </div>
          )}

          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              className="min-h-11"
              disabled={isPending}
              onClick={() => onComplete(false)}
            >
              Cancel
            </Button>
            <Button type="submit" className="min-h-11" disabled={isPending || isLockedOut}>
              {isPending ? "Confirming…" : "Confirm"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
