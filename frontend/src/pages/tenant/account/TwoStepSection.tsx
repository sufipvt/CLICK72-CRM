import { zodResolver } from "@hookform/resolvers/zod";
import { useQueryClient } from "@tanstack/react-query";
import { Check, Copy, ShieldCheck } from "lucide-react";
import { useRef, useState } from "react";
import { useForm } from "react-hook-form";
import { z } from "zod";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Form, FormField, FormItem, FormLabel, FormMessage } from "@/components/ui/form";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { showToast } from "@/components/ui/toast";
import { formatRetryWait, PasswordField, useCountdown } from "@/features/auth/account-ui";
import { isStepUpCancelled, useStepUp } from "@/features/auth/StepUpContext";
import { ME_QUERY_KEY, useMe } from "@/features/auth/use-me";
import {
  formatGroupedSecret,
  type MfaSetupResponse,
  useMfaDisableMutation,
  useMfaEnableMutation,
  useMfaSetupMutation,
  useRegenerateRecoveryCodesMutation,
} from "@/features/auth/use-security";
import { ApiHttpError } from "@/lib/api-error";
import { QrCodeCanvas } from "./QrCodeCanvas";
import { RecoveryCodesView } from "./RecoveryCodesView";

const setupPasswordSchema = z.object({
  password: z.string().min(1, "Enter your password.").max(128, "Use at most 128 characters for the password."),
});

type SetupPasswordValues = z.infer<typeof setupPasswordSchema>;

export function TwoStepSection() {
  const { user } = useMe();
  const queryClient = useQueryClient();
  const { withStepUp } = useStepUp();

  const setupMutation = useMfaSetupMutation();
  const enableMutation = useMfaEnableMutation();
  const disableMutation = useMfaDisableMutation();
  const regenerateMutation = useRegenerateRecoveryCodesMutation();

  const [setupData, setSetupData] = useState<MfaSetupResponse | null>(null);
  const [setupRestartedNote, setSetupRestartedNote] = useState(false);
  const [secretCopied, setSecretCopied] = useState(false);
  const [recoveryCodes, setRecoveryCodes] = useState<string[] | null>(null);
  const [disableDialogOpen, setDisableDialogOpen] = useState(false);

  const [enableCode, setEnableCode] = useState("");
  const [enableFieldError, setEnableFieldError] = useState<string | null>(null);
  const [bannerError, setBannerError] = useState<{
    message: string;
    requestId?: string;
    rateLimited?: boolean;
    accountLocked?: boolean;
  } | null>(null);
  const [retryRemainingSeconds, setRetryRemainingSeconds] = useCountdown(0);

  const enableCodeRef = useRef<HTMLInputElement>(null);

  const setupForm = useForm<SetupPasswordValues>({
    resolver: zodResolver(setupPasswordSchema),
    defaultValues: { password: "" },
  });

  const isLockedOut = retryRemainingSeconds > 0;
  const isEnablingOrMutating =
    setupMutation.isPending || enableMutation.isPending || disableMutation.isPending || regenerateMutation.isPending;

  async function handleStartSetup(values: SetupPasswordValues) {
    setBannerError(null);
    setSetupRestartedNote(false);

    try {
      const result = await setupMutation.mutateAsync({ password: values.password });
      setupForm.reset({ password: "" });
      setSetupData(result);
      setEnableCode("");
      setEnableFieldError(null);
    } catch (err) {
      if (err instanceof ApiHttpError) {
        const { status, parsed } = err;
        if (status === 409) {
          // Setup already turned on in another tab: refresh /me so UI switches to the "on" view.
          await queryClient.invalidateQueries({ queryKey: ME_QUERY_KEY });
          setBannerError({ message: parsed.message });
          return;
        }
        if (status === 429 && (parsed.code === "RATE_LIMITED" || parsed.code === "ACCOUNT_LOCKED")) {
          setRetryRemainingSeconds(parsed.retryAfterSeconds ?? 60);
          setBannerError({
            message: parsed.message,
            rateLimited: true,
            accountLocked: parsed.code === "ACCOUNT_LOCKED",
          });
          return;
        }
        if (status === 422 && parsed.fieldList.length > 0) {
          const pwField = parsed.fieldList.find((f) => f.path === "password");
          if (pwField) {
            setupForm.setError("password", { message: pwField.message });
            return;
          }
        }
        setBannerError({ message: parsed.message, requestId: parsed.requestId });
        return;
      }
      setBannerError({ message: "Something went wrong. Please try again." });
    }
  }

  async function handleConfirmEnable(e: React.FormEvent) {
    e.preventDefault();
    if (isEnablingOrMutating || isLockedOut) return;

    const trimmed = enableCode.trim();
    if (!/^\d{6}$/.test(trimmed)) {
      setEnableFieldError("Enter the 6-digit code from your authenticator app.");
      enableCodeRef.current?.focus();
      return;
    }

    setEnableFieldError(null);
    setBannerError(null);

    try {
      const res = await enableMutation.mutateAsync({ code: trimmed });
      setSetupData(null);
      setEnableCode("");
      setRecoveryCodes(res.recoveryCodes);
      showToast({ message: "Two-step login turned on.", variant: "success" });
    } catch (err) {
      if (err instanceof ApiHttpError) {
        const { status, parsed } = err;
        if (status === 409) {
          await queryClient.invalidateQueries({ queryKey: ME_QUERY_KEY });
          setSetupData(null);
          setSetupRestartedNote(true);
          setBannerError({ message: parsed.message });
          return;
        }
        if (status === 429 && (parsed.code === "RATE_LIMITED" || parsed.code === "ACCOUNT_LOCKED")) {
          setRetryRemainingSeconds(parsed.retryAfterSeconds ?? 60);
          setBannerError({
            message: parsed.message,
            rateLimited: true,
            accountLocked: parsed.code === "ACCOUNT_LOCKED",
          });
          return;
        }
        if (status === 422 && parsed.fieldList.length > 0) {
          const codeField = parsed.fieldList.find((f) => f.path === "code");
          if (codeField) {
            setEnableFieldError(codeField.message);
            setEnableCode("");
            window.requestAnimationFrame(() => enableCodeRef.current?.focus());
            return;
          }
        }
        setBannerError({ message: parsed.message, requestId: parsed.requestId });
        return;
      }
      setBannerError({ message: "Something went wrong. Please try again." });
    }
  }

  async function handleCopySecret() {
    if (!setupData) return;
    try {
      await navigator.clipboard.writeText(setupData.secret);
      setSecretCopied(true);
      window.setTimeout(() => setSecretCopied(false), 2500);
    } catch {
      // Ignore if clipboard is blocked.
    }
  }

  async function handleMakeNewRecoveryCodes() {
    setBannerError(null);
    try {
      const res = await withStepUp(() => regenerateMutation.mutateAsync());
      setRecoveryCodes(res.recoveryCodes);
    } catch (err) {
      if (isStepUpCancelled(err)) return;
      if (err instanceof ApiHttpError) {
        setBannerError({ message: err.parsed.message, requestId: err.parsed.requestId });
        return;
      }
      setBannerError({ message: "Something went wrong. Please try again." });
    }
  }

  async function handleConfirmDisable() {
    setBannerError(null);
    try {
      await withStepUp(() => disableMutation.mutateAsync());
      setDisableDialogOpen(false);
      showToast({ message: "Two-step login turned off.", variant: "success" });
    } catch (err) {
      if (isStepUpCancelled(err)) {
        setDisableDialogOpen(false);
        return;
      }
      setDisableDialogOpen(false);
      if (err instanceof ApiHttpError) {
        setBannerError({ message: err.parsed.message, requestId: err.parsed.requestId });
        return;
      }
      setBannerError({ message: "Something went wrong. Please try again." });
    }
  }

  function handleDoneRecoveryCodes() {
    setRecoveryCodes(null);
    enableMutation.reset();
    regenerateMutation.reset();
  }

  if (recoveryCodes) {
    return <RecoveryCodesView codes={recoveryCodes} onDone={handleDoneRecoveryCodes} />;
  }

  const mfaEnabled = Boolean(user?.mfaEnabled);

  return (
    <Card>
      <CardHeader>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <CardTitle>Two-step login</CardTitle>
            <CardDescription>Protect your account with an authenticator app and one-time codes.</CardDescription>
          </div>
          {mfaEnabled ? (
            <Badge className="gap-1">
              <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
              <span>On</span>
            </Badge>
          ) : (
            <Badge variant="secondary">Off</Badge>
          )}
        </div>
      </CardHeader>

      <CardContent className="space-y-5">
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

        {mfaEnabled ? (
          <div className="space-y-4">
            <p className="text-sm text-ink">
              Two-step login is on. You&apos;ll be asked for a 6-digit code when signing in or confirming sensitive
              changes.
            </p>

            <div className="flex flex-wrap gap-3">
              <Button
                type="button"
                variant="outline"
                className="min-h-11"
                disabled={isEnablingOrMutating}
                onClick={handleMakeNewRecoveryCodes}
              >
                {regenerateMutation.isPending ? "Generating…" : "Make new recovery codes"}
              </Button>

              <Button
                type="button"
                variant="destructive"
                className="min-h-11"
                disabled={isEnablingOrMutating}
                onClick={() => {
                  setBannerError(null);
                  setDisableDialogOpen(true);
                }}
              >
                Turn off
              </Button>
            </div>
          </div>
        ) : setupData ? (
          <div className="space-y-5">
            <div className="space-y-2">
              <p className="text-sm font-medium text-ink">1. Scan this QR code in your authenticator app</p>
              <QrCodeCanvas uri={setupData.otpauthUri} />
            </div>

            <div className="space-y-2">
              <p className="text-sm font-medium text-ink">Or enter this key manually</p>
              <div className="flex flex-wrap items-center gap-2">
                <code className="rounded-md border border-border bg-surface-muted px-3 py-2 font-mono text-sm text-ink break-all">
                  {formatGroupedSecret(setupData.secret)}
                </code>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="min-h-11"
                  disabled={isEnablingOrMutating}
                  onClick={handleCopySecret}
                >
                  {secretCopied ? (
                    <Check className="h-4 w-4" aria-hidden="true" />
                  ) : (
                    <Copy className="h-4 w-4" aria-hidden="true" />
                  )}
                  <span>{secretCopied ? "Copied" : "Copy key"}</span>
                </Button>
              </div>
            </div>

            <form noValidate onSubmit={handleConfirmEnable} className="space-y-4 border-t border-border pt-4">
              <p className="text-sm font-medium text-ink">2. Enter the 6-digit code from your app to finish</p>
              <div className="space-y-1.5 max-w-xs">
                <Label htmlFor="mfa-enable-code">6-digit code</Label>
                <Input
                  ref={enableCodeRef}
                  id="mfa-enable-code"
                  type="text"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  maxLength={6}
                  placeholder="123456"
                  disabled={isEnablingOrMutating}
                  aria-invalid={enableFieldError ? "true" : "false"}
                  aria-describedby={enableFieldError ? "mfa-enable-error" : undefined}
                  value={enableCode}
                  onChange={(e) => {
                    const digits = e.target.value.replace(/\D/g, "").slice(0, 6);
                    setEnableCode(digits);
                    if (enableFieldError) setEnableFieldError(null);
                  }}
                  className="min-h-11 font-mono text-base tracking-widest"
                />
                {enableFieldError ? (
                  <p id="mfa-enable-error" className="text-xs font-medium text-danger">
                    {enableFieldError}
                  </p>
                ) : null}
              </div>

              <p className="text-xs text-ink-muted">Your other devices will be signed out.</p>

              <div className="flex flex-wrap gap-2">
                <Button type="submit" className="min-h-11" disabled={isEnablingOrMutating || isLockedOut}>
                  {enableMutation.isPending ? "Turning on…" : "Turn on two-step login"}
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  className="min-h-11"
                  disabled={isEnablingOrMutating}
                  onClick={() => {
                    setSetupData(null);
                    setEnableCode("");
                    setEnableFieldError(null);
                    setSetupRestartedNote(true);
                  }}
                >
                  Start over
                </Button>
              </div>
            </form>
          </div>
        ) : (
          <Form {...setupForm}>
            <form onSubmit={setupForm.handleSubmit(handleStartSetup)} noValidate className="space-y-4">
              {setupRestartedNote ? (
                <div
                  role="status"
                  className="rounded-md border border-border bg-surface-muted px-3 py-2 text-xs text-ink"
                >
                  Starting again gives you a new authenticator key.
                </div>
              ) : null}

              <p className="text-sm text-ink-muted">
                Two-step login uses an authenticator app like Google Authenticator, 1Password, or Microsoft
                Authenticator. Your other devices will be signed out once setup finishes.
              </p>

              <FormField
                control={setupForm.control}
                name="password"
                render={({ field }) => (
                  <FormItem className="max-w-md">
                    <FormLabel>Confirm your password to start</FormLabel>
                    <PasswordField field={field} autoComplete="current-password" disabled={isEnablingOrMutating} />
                    <FormMessage />
                  </FormItem>
                )}
              />

              <Button type="submit" className="min-h-11" disabled={isEnablingOrMutating || isLockedOut}>
                {setupMutation.isPending ? "Preparing setup…" : "Turn on"}
              </Button>
            </form>
          </Form>
        )}

        <Dialog
          open={disableDialogOpen}
          onOpenChange={(open) => !disableMutation.isPending && setDisableDialogOpen(open)}
        >
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Turn off two-step login</DialogTitle>
              <DialogDescription>
                Signing in will only ask for your password. If a business requires two-step login, turning it off
                won&apos;t be allowed.
              </DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                className="min-h-11"
                disabled={disableMutation.isPending}
                onClick={() => setDisableDialogOpen(false)}
              >
                Cancel
              </Button>
              <Button
                type="button"
                variant="destructive"
                className="min-h-11"
                disabled={disableMutation.isPending}
                onClick={handleConfirmDisable}
              >
                {disableMutation.isPending ? "Turning off…" : "Turn off"}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </CardContent>
    </Card>
  );
}
