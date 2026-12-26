import { zodResolver } from "@hookform/resolvers/zod";
import { Eye, EyeOff } from "lucide-react";
import { useEffect, useState } from "react";
import type { ControllerRenderProps, FieldPath, FieldValues } from "react-hook-form";
import { useForm } from "react-hook-form";
import { Link, useLocation, useNavigate, useSearchParams } from "react-router";
import { z } from "zod";
import { Button } from "@/components/ui/button";
import { Form, FormControl, FormField, FormItem, FormLabel, FormMessage } from "@/components/ui/form";
import { Input } from "@/components/ui/input";
import { useResendVerificationMutation } from "@/features/auth/use-account";
import { ApiHttpError } from "@/lib/api-error";
import { cn } from "@/lib/utils";

export function formatRetryWait(seconds: number): string {
  if (seconds < 60) {
    return "Try again in under a minute.";
  }
  const minutes = Math.ceil(seconds / 60);
  return minutes === 1 ? "Try again in 1 minute." : `Try again in ${minutes} minutes.`;
}

export function useCountdown(initialSeconds = 0): [number, (seconds: number) => void] {
  const [remainingSeconds, setRemainingSeconds] = useState(initialSeconds);

  useEffect(() => {
    if (remainingSeconds <= 0) return;
    const timer = window.setInterval(() => {
      setRemainingSeconds((prev) => (prev <= 1 ? 0 : prev - 1));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [remainingSeconds]);

  return [remainingSeconds, setRemainingSeconds];
}

/**
 * Reads `?token=` once into state and strips it from the address bar with `replace: true`
 * so the token is never left in browser history across renders or DevTools reloads.
 */
export function useTokenFromUrl(): string | null {
  const [searchParams] = useSearchParams();
  const location = useLocation();
  const navigate = useNavigate();
  const [token, setToken] = useState<string | null>(() => {
    const raw = searchParams.get("token")?.trim();
    return raw ? raw : null;
  });

  useEffect(() => {
    if (!searchParams.has("token")) return;
    const raw = searchParams.get("token")?.trim();
    if (raw) {
      setToken((prev) => (prev === raw ? prev : raw));
    }
    const next = new URLSearchParams(searchParams);
    next.delete("token");
    const qs = next.toString();
    navigate(qs ? `${location.pathname}?${qs}` : location.pathname, { replace: true });
  }, [location.pathname, navigate, searchParams]);

  return token;
}

interface PasswordFieldProps<TValues extends FieldValues, TName extends FieldPath<TValues>> {
  field: ControllerRenderProps<TValues, TName>;
  autoComplete?: string;
  placeholder?: string;
  disabled?: boolean;
  showRuleHint?: boolean;
}

export function PasswordField<TValues extends FieldValues, TName extends FieldPath<TValues>>({
  field,
  autoComplete,
  placeholder,
  disabled,
  showRuleHint = false,
}: PasswordFieldProps<TValues, TName>) {
  const [showPassword, setShowPassword] = useState(false);

  return (
    <div className="space-y-1.5">
      <div className="relative">
        <FormControl>
          <Input
            type={showPassword ? "text" : "password"}
            autoComplete={autoComplete}
            placeholder={placeholder}
            disabled={disabled}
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
      {showRuleHint ? <p className="text-xs text-ink-muted">At least 10 characters. Avoid common passwords.</p> : null}
    </div>
  );
}

export function VagueSentNotice({ className }: { className?: string }) {
  return (
    <div
      role="status"
      className={cn("rounded-md border border-brand-500/30 bg-brand-50 px-3.5 py-3 text-sm text-ink", className)}
    >
      If this email can be used, you&apos;ll get a message in a few minutes. Check your spam folder too.
    </div>
  );
}

const resendSchema = z.object({
  email: z
    .string()
    .trim()
    .min(1, "Enter your email address.")
    .max(254, "Use at most 254 characters.")
    .email("Enter a valid email address."),
});

type ResendFormValues = z.infer<typeof resendSchema>;

interface ResendVerificationBoxProps {
  defaultEmail?: string;
  submitLabel?: string;
}

export function ResendVerificationBox({
  defaultEmail = "",
  submitLabel = "Send it again",
}: ResendVerificationBoxProps) {
  const resendMutation = useResendVerificationMutation();
  const [sentNoticeVisible, setSentNoticeVisible] = useState(false);
  const [bannerError, setBannerError] = useState<{ message: string; requestId?: string; rateLimited?: boolean } | null>(
    null,
  );
  const [cooldownSeconds, setCooldownSeconds] = useCountdown(0);

  const form = useForm<ResendFormValues>({
    resolver: zodResolver(resendSchema),
    defaultValues: {
      email: defaultEmail,
    },
  });

  useEffect(() => {
    if (defaultEmail && !form.getValues("email")) {
      form.setValue("email", defaultEmail);
    }
  }, [defaultEmail, form]);

  async function onSubmit(values: ResendFormValues) {
    setBannerError(null);
    setSentNoticeVisible(false);

    try {
      await resendMutation.mutateAsync({ email: values.email.trim() });
      setSentNoticeVisible(true);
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
        if (status === 422 && parsed.fieldList.length > 0) {
          for (const field of parsed.fieldList) {
            if (field.path === "email") {
              form.setError("email", { message: field.message });
              return;
            }
          }
        }
        setBannerError({ message: parsed.message, requestId: parsed.requestId });
        return;
      }

      setBannerError({ message: "Something went wrong. Please try again." });
    }
  }

  const isCoolingDown = cooldownSeconds > 0;

  return (
    <div className="space-y-3">
      {sentNoticeVisible ? <VagueSentNotice /> : null}

      {bannerError ? (
        <div role="alert" className="rounded-md border border-danger/30 bg-danger/10 px-3 py-2.5 text-sm text-danger">
          <p className="font-medium">{bannerError.message}</p>
          {bannerError.rateLimited && isCoolingDown ? <p className="mt-1">{formatRetryWait(cooldownSeconds)}</p> : null}
          {bannerError.requestId ? (
            <p className="mt-1 text-xs text-ink-muted">Request ID: {bannerError.requestId}</p>
          ) : null}
        </div>
      ) : null}

      <Form {...form}>
        <form onSubmit={form.handleSubmit(onSubmit)} noValidate className="space-y-3">
          <FormField
            control={form.control}
            name="email"
            render={({ field }) => (
              <FormItem>
                <FormLabel>Email</FormLabel>
                <FormControl>
                  <Input
                    type="email"
                    autoComplete="email"
                    placeholder="you@company.com"
                    className="min-h-11"
                    {...field}
                  />
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />

          <Button
            type="submit"
            variant="outline"
            className="min-h-11 w-full"
            disabled={resendMutation.isPending || isCoolingDown}
          >
            {resendMutation.isPending
              ? "Sending…"
              : isCoolingDown
                ? `${submitLabel} (${cooldownSeconds}s)`
                : submitLabel}
          </Button>
        </form>
      </Form>
    </div>
  );
}

export function UnverifiedEmailBanner({ email }: { email: string }) {
  const resendMutation = useResendVerificationMutation();
  const [cooldownSeconds, setCooldownSeconds] = useCountdown(0);
  const [sentNoticeVisible, setSentNoticeVisible] = useState(false);
  const [errorMessage, setErrorMessage] = useState<{ text: string; rateLimited?: boolean; requestId?: string } | null>(
    null,
  );

  async function handleResend() {
    setErrorMessage(null);
    setSentNoticeVisible(false);

    try {
      await resendMutation.mutateAsync({ email });
      setSentNoticeVisible(true);
      setCooldownSeconds(60);
    } catch (err) {
      if (err instanceof ApiHttpError) {
        if (err.status === 429 && err.parsed.code === "RATE_LIMITED") {
          setCooldownSeconds(err.parsed.retryAfterSeconds ?? 60);
          setErrorMessage({
            text: "Too many requests. Please wait a while and try again.",
            rateLimited: true,
          });
          return;
        }
        setErrorMessage({ text: err.parsed.message, requestId: err.parsed.requestId });
        return;
      }
      setErrorMessage({ text: "Something went wrong. Please try again." });
    }
  }

  const isCoolingDown = cooldownSeconds > 0;

  return (
    <div
      role="status"
      className="border-b border-warning/30 bg-warning/10 px-4 py-2 text-xs font-medium text-ink sm:text-sm"
    >
      <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-center gap-x-3 gap-y-1.5 text-center">
        <span>Please confirm your email address.</span>
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="h-9 min-h-9 bg-surface text-xs"
          disabled={resendMutation.isPending || isCoolingDown}
          onClick={handleResend}
        >
          {resendMutation.isPending
            ? "Sending…"
            : isCoolingDown
              ? `Send the email again (${cooldownSeconds}s)`
              : "Send the email again"}
        </Button>
      </div>
      {sentNoticeVisible ? (
        <p className="mt-1 text-center text-xs font-normal text-ink">
          If this email can be used, you&apos;ll get a message in a few minutes.
        </p>
      ) : null}
      {errorMessage ? (
        <p className="mt-1 text-center text-xs font-normal text-danger">
          {errorMessage.text}
          {errorMessage.rateLimited && isCoolingDown ? ` ${formatRetryWait(cooldownSeconds)}` : ""}
          {errorMessage.requestId ? ` (Request ID: ${errorMessage.requestId})` : ""}
        </p>
      ) : null}
    </div>
  );
}

export function LowRecoveryCodesBanner({
  tenantId,
  codesLeft,
  onDismiss,
}: {
  tenantId: string;
  codesLeft: number;
  onDismiss: () => void;
}) {
  return (
    <div
      role="status"
      className="border-b border-warning/30 bg-warning/10 px-4 py-2 text-xs font-medium text-ink sm:text-sm"
    >
      <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-center gap-x-3 gap-y-1.5 text-center">
        <span>
          {codesLeft === 1
            ? "You have 1 recovery code left. Make new ones in Account settings."
            : `You have ${codesLeft} recovery codes left. Make new ones in Account settings.`}
        </span>
        <Link
          to={`/t/${tenantId}/profile?section=two-step`}
          className="underline font-semibold text-brand-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 rounded-sm"
        >
          Account settings
        </Link>
        <Button type="button" variant="ghost" size="sm" className="h-8 px-2 text-xs" onClick={onDismiss}>
          Dismiss
        </Button>
      </div>
    </div>
  );
}
