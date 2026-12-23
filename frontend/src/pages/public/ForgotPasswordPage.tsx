import { zodResolver } from "@hookform/resolvers/zod";
import { useEffect, useState } from "react";
import { useForm } from "react-hook-form";
import { Link, useLocation, useNavigate, useSearchParams } from "react-router";
import { z } from "zod";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Form, FormControl, FormField, FormItem, FormLabel, FormMessage } from "@/components/ui/form";
import { Input } from "@/components/ui/input";
import { formatRetryWait, useCountdown, VagueSentNotice } from "@/features/auth/account-ui";
import { useForgotPasswordMutation } from "@/features/auth/use-account";
import { ApiHttpError } from "@/lib/api-error";
import { useDocumentTitle } from "@/lib/use-document-title";

const forgotPasswordSchema = z.object({
  email: z
    .string()
    .trim()
    .min(1, "Enter your email address.")
    .max(254, "Use at most 254 characters.")
    .email("Enter a valid email address."),
});

type ForgotPasswordFormValues = z.infer<typeof forgotPasswordSchema>;

export function ForgotPasswordPage() {
  useDocumentTitle("Forgot password");

  const [searchParams] = useSearchParams();
  const location = useLocation();
  const navigate = useNavigate();
  const [initialEmail] = useState(() => searchParams.get("email")?.trim() ?? "");
  const [submitted, setSubmitted] = useState(false);
  const [bannerError, setBannerError] = useState<{
    message: string;
    requestId?: string;
    rateLimited?: boolean;
  } | null>(null);
  const [retryRemainingSeconds, setRetryRemainingSeconds] = useCountdown(0);

  const forgotMutation = useForgotPasswordMutation();

  useEffect(() => {
    if (!searchParams.has("email")) return;
    const next = new URLSearchParams(searchParams);
    next.delete("email");
    const qs = next.toString();
    navigate(qs ? `${location.pathname}?${qs}` : location.pathname, { replace: true });
  }, [location.pathname, navigate, searchParams]);

  const form = useForm<ForgotPasswordFormValues>({
    resolver: zodResolver(forgotPasswordSchema),
    defaultValues: {
      email: initialEmail,
    },
  });

  const isRateLimited = retryRemainingSeconds > 0;

  async function onSubmit(values: ForgotPasswordFormValues) {
    setBannerError(null);

    try {
      await forgotMutation.mutateAsync({ email: values.email.trim() });
      setSubmitted(true);
    } catch (err) {
      if (err instanceof ApiHttpError) {
        const { status, parsed } = err;
        if (status === 429 && parsed.code === "RATE_LIMITED") {
          setRetryRemainingSeconds(parsed.retryAfterSeconds ?? 60);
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

  return (
    <main className="min-h-screen bg-surface-muted text-ink flex items-center justify-center p-4">
      <Card className="w-full max-w-md">
        <CardHeader>
          <p className="text-xs font-semibold uppercase tracking-wide text-brand-600">Click 72 CRM</p>
          <CardTitle className="text-xl">Forgot password</CardTitle>
          <CardDescription>Enter your email address and we&apos;ll help you choose a new password.</CardDescription>
        </CardHeader>

        <CardContent className="space-y-4">
          {submitted ? (
            <VagueSentNotice />
          ) : (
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
                            autoComplete="email"
                            placeholder="you@company.com"
                            maxLength={254}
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
                    className="min-h-11 w-full"
                    disabled={forgotMutation.isPending || isRateLimited}
                  >
                    {forgotMutation.isPending ? "Sending…" : "Send reset link"}
                  </Button>
                </form>
              </Form>
            </>
          )}

          <div className="border-t border-border pt-4 text-sm">
            <Link
              to="/login"
              className="inline-flex min-h-11 items-center font-medium text-brand-600 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 rounded-sm px-1"
            >
              Back to sign in
            </Link>
          </div>
        </CardContent>
      </Card>
    </main>
  );
}
