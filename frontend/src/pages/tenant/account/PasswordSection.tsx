import { zodResolver } from "@hookform/resolvers/zod";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { z } from "zod";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Form, FormField, FormItem, FormLabel, FormMessage } from "@/components/ui/form";
import { showToast } from "@/components/ui/toast";
import { formatRetryWait, PasswordField, useCountdown } from "@/features/auth/account-ui";
import { useChangePasswordMutation } from "@/features/auth/use-security";
import { ApiHttpError } from "@/lib/api-error";

const passwordSchema = z
  .object({
    currentPassword: z
      .string()
      .min(1, "Enter your current password.")
      .max(128, "Use at most 128 characters for the password."),
    newPassword: z.string().min(1, "Enter a new password.").max(128, "Use at most 128 characters for the password."),
    confirmPassword: z
      .string()
      .min(1, "Type your new password again.")
      .max(128, "Use at most 128 characters for the password."),
  })
  .refine((values) => values.newPassword === values.confirmPassword, {
    path: ["confirmPassword"],
    message: "The passwords don't match.",
  });

type PasswordFormValues = z.infer<typeof passwordSchema>;

export function PasswordSection() {
  const changePasswordMutation = useChangePasswordMutation();
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [bannerError, setBannerError] = useState<{
    message: string;
    requestId?: string;
    rateLimited?: boolean;
    accountLocked?: boolean;
  } | null>(null);
  const [retryRemainingSeconds, setRetryRemainingSeconds] = useCountdown(0);

  const form = useForm<PasswordFormValues>({
    resolver: zodResolver(passwordSchema),
    defaultValues: {
      currentPassword: "",
      newPassword: "",
      confirmPassword: "",
    },
  });

  const isLockedOut = retryRemainingSeconds > 0;
  const isPending = changePasswordMutation.isPending;

  async function onSubmit(values: PasswordFormValues) {
    setBannerError(null);
    setStatusMessage(null);

    try {
      await changePasswordMutation.mutateAsync({
        currentPassword: values.currentPassword,
        newPassword: values.newPassword,
      });

      form.reset({
        currentPassword: "",
        newPassword: "",
        confirmPassword: "",
      });
      const msg = "Password changed. Your other devices were signed out.";
      setStatusMessage(msg);
      showToast({ message: msg, variant: "success" });
    } catch (err) {
      if (err instanceof ApiHttpError) {
        const { status, parsed } = err;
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
          let unmapped = false;
          for (const field of parsed.fieldList) {
            if (field.path === "currentPassword" || field.path === "newPassword") {
              form.setError(field.path, { message: field.message });
            } else {
              unmapped = true;
            }
          }
          if (unmapped) {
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
    <Card>
      <CardHeader>
        <CardTitle>Change password</CardTitle>
        <CardDescription>Changing your password signs out every other device immediately.</CardDescription>
      </CardHeader>
      <CardContent>
        <Form {...form}>
          <form onSubmit={form.handleSubmit(onSubmit)} noValidate className="space-y-4">
            {statusMessage ? (
              <div
                role="status"
                className="rounded-md border border-brand-500/30 bg-brand-50 px-3 py-2.5 text-sm text-ink"
              >
                {statusMessage}
              </div>
            ) : null}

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

            <FormField
              control={form.control}
              name="currentPassword"
              render={({ field }) => (
                <FormItem className="max-w-md">
                  <FormLabel>Current password</FormLabel>
                  <PasswordField field={field} autoComplete="current-password" disabled={isPending} />
                  <FormMessage />
                </FormItem>
              )}
            />

            <FormField
              control={form.control}
              name="newPassword"
              render={({ field }) => (
                <FormItem className="max-w-md">
                  <FormLabel>New password</FormLabel>
                  <PasswordField field={field} autoComplete="new-password" showRuleHint disabled={isPending} />
                  <FormMessage />
                </FormItem>
              )}
            />

            <FormField
              control={form.control}
              name="confirmPassword"
              render={({ field }) => (
                <FormItem className="max-w-md">
                  <FormLabel>Type new password again</FormLabel>
                  <PasswordField field={field} autoComplete="new-password" disabled={isPending} />
                  <FormMessage />
                </FormItem>
              )}
            />

            <div className="flex justify-end">
              <Button type="submit" className="min-h-11" disabled={isPending || isLockedOut}>
                {isPending ? "Saving password…" : "Change password"}
              </Button>
            </div>
          </form>
        </Form>
      </CardContent>
    </Card>
  );
}
