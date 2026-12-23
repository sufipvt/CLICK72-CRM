import { zodResolver } from "@hookform/resolvers/zod";
import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { Link, useNavigate } from "react-router";
import { z } from "zod";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Form, FormField, FormItem, FormLabel, FormMessage } from "@/components/ui/form";
import { formatRetryWait, PasswordField, useCountdown, useTokenFromUrl } from "@/features/auth/account-ui";
import { useResetPasswordMutation } from "@/features/auth/use-account";
import { ApiHttpError } from "@/lib/api-error";
import { markSessionInactive } from "@/lib/query-client";
import { useDocumentTitle } from "@/lib/use-document-title";

const resetPasswordSchema = z
  .object({
    password: z.string().min(1, "Enter a new password.").max(128, "Use at most 128 characters for the password."),
    confirmPassword: z
      .string()
      .min(1, "Type your new password again.")
      .max(128, "Use at most 128 characters for the password."),
  })
  .refine((values) => values.password === values.confirmPassword, {
    path: ["confirmPassword"],
    message: "The passwords don't match.",
  });

type ResetPasswordFormValues = z.infer<typeof resetPasswordSchema>;

export function ResetPasswordPage() {
  useDocumentTitle("Choose a new password");

  const token = useTokenFromUrl();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const resetMutation = useResetPasswordMutation();

  const [tokenExpired, setTokenExpired] = useState(false);
  const [bannerError, setBannerError] = useState<{
    message: string;
    requestId?: string;
    rateLimited?: boolean;
  } | null>(null);
  const [retryRemainingSeconds, setRetryRemainingSeconds] = useCountdown(0);

  const form = useForm<ResetPasswordFormValues>({
    resolver: zodResolver(resetPasswordSchema),
    defaultValues: {
      password: "",
      confirmPassword: "",
    },
  });

  const isExpiredOrMissing = !token || tokenExpired;
  const isRateLimited = retryRemainingSeconds > 0;

  async function onSubmit(values: ResetPasswordFormValues) {
    if (!token) {
      setTokenExpired(true);
      return;
    }
    setBannerError(null);

    try {
      await resetMutation.mutateAsync({
        token,
        password: values.password,
      });

      markSessionInactive({ intentional: true });
      queryClient.clear();
      navigate("/login", { replace: true, state: { passwordReset: true } });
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
          const hasTokenError = parsed.fieldList.some((field) => field.path === "token");
          if (hasTokenError) {
            setTokenExpired(true);
            return;
          }

          let hasUnmapped = false;
          for (const field of parsed.fieldList) {
            if (field.path === "password") {
              form.setError("password", { message: field.message });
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

  return (
    <main className="min-h-screen bg-surface-muted text-ink flex items-center justify-center p-4">
      <Card className="w-full max-w-md">
        <CardHeader>
          <p className="text-xs font-semibold uppercase tracking-wide text-brand-600">Click 72 CRM</p>
          <CardTitle className="text-xl">Choose a new password</CardTitle>
          <CardDescription>Pick a strong password you haven&apos;t used elsewhere.</CardDescription>
        </CardHeader>

        <CardContent className="space-y-4">
          {isExpiredOrMissing ? (
            <div className="space-y-4">
              <div
                role="alert"
                className="rounded-md border border-danger/30 bg-danger/10 px-3.5 py-3 text-sm text-danger"
              >
                This link has expired or was already used.
              </div>
              <Button asChild className="min-h-11 w-full">
                <Link to="/forgot-password">Request a new link</Link>
              </Button>
            </div>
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
                    name="password"
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel>New password</FormLabel>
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

                  <Button type="submit" className="min-h-11 w-full" disabled={resetMutation.isPending || isRateLimited}>
                    {resetMutation.isPending ? "Saving password…" : "Save new password"}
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
