import { zodResolver } from "@hookform/resolvers/zod";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { Link, useNavigate } from "react-router";
import { z } from "zod";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Form, FormControl, FormField, FormItem, FormLabel, FormMessage } from "@/components/ui/form";
import { Input } from "@/components/ui/input";
import { formatRetryWait, PasswordField, useCountdown } from "@/features/auth/account-ui";
import { useRegisterMutation } from "@/features/auth/use-account";
import { ApiHttpError } from "@/lib/api-error";
import { useDocumentTitle } from "@/lib/use-document-title";

const registerSchema = z.object({
  name: z.string().trim().min(1, "Enter your name.").max(100, "Use at most 100 characters."),
  email: z
    .string()
    .trim()
    .min(1, "Enter your email address.")
    .max(254, "Use at most 254 characters.")
    .email("Enter a valid email address."),
  password: z.string().min(1, "Enter a password.").max(128, "Use at most 128 characters for the password."),
  businessName: z.string().trim().min(1, "Enter your business name.").max(120, "Use at most 120 characters."),
});

type RegisterFormValues = z.infer<typeof registerSchema>;

function detectTimezone(): string | undefined {
  try {
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
    return tz && tz.trim().length > 0 ? tz : undefined;
  } catch {
    return undefined;
  }
}

function detectCountry(): string | undefined {
  if (typeof navigator === "undefined" || !navigator.language) {
    return undefined;
  }
  const match = navigator.language.match(/^[a-z]{2,3}(?:-[A-Za-z]{4})?-([A-Z]{2})(?:-|$)/);
  return match?.[1];
}

export function RegisterPage() {
  useDocumentTitle("Create account");

  const navigate = useNavigate();
  const registerMutation = useRegisterMutation();
  const [bannerError, setBannerError] = useState<{
    message: string;
    requestId?: string;
    rateLimited?: boolean;
  } | null>(null);
  const [retryRemainingSeconds, setRetryRemainingSeconds] = useCountdown(0);

  const form = useForm<RegisterFormValues>({
    resolver: zodResolver(registerSchema),
    defaultValues: {
      name: "",
      email: "",
      password: "",
      businessName: "",
    },
  });

  const isRateLimited = retryRemainingSeconds > 0;

  async function onSubmit(values: RegisterFormValues) {
    setBannerError(null);
    const trimmedEmail = values.email.trim();
    const timezone = detectTimezone();
    const country = detectCountry();

    try {
      await registerMutation.mutateAsync({
        name: values.name.trim(),
        email: trimmedEmail,
        password: values.password,
        businessName: values.businessName.trim(),
        ...(timezone ? { timezone } : {}),
        ...(country ? { country } : {}),
      });

      navigate("/check-inbox", { state: { email: trimmedEmail } });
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
          let hasUnmapped = false;
          for (const field of parsed.fieldList) {
            if (
              field.path === "name" ||
              field.path === "email" ||
              field.path === "password" ||
              field.path === "businessName"
            ) {
              form.setError(field.path, { message: field.message });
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
          <CardTitle className="text-xl">Create account</CardTitle>
          <CardDescription>Set up your business workspace in under a minute.</CardDescription>
        </CardHeader>

        <CardContent className="space-y-4">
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
                name="name"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Your name</FormLabel>
                    <FormControl>
                      <Input
                        type="text"
                        autoComplete="name"
                        placeholder="Asha Verma"
                        maxLength={100}
                        className="min-h-11"
                        {...field}
                      />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />

              <FormField
                control={form.control}
                name="email"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Work email</FormLabel>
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

              <FormField
                control={form.control}
                name="password"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Password</FormLabel>
                    <PasswordField field={field} autoComplete="new-password" showRuleHint />
                    <FormMessage />
                  </FormItem>
                )}
              />

              <FormField
                control={form.control}
                name="businessName"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Business name</FormLabel>
                    <FormControl>
                      <Input
                        type="text"
                        autoComplete="organization"
                        placeholder="Acme Motors"
                        maxLength={120}
                        className="min-h-11"
                        {...field}
                      />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />

              <p className="text-xs text-ink-muted">You can change the timezone and country later in Settings.</p>

              <Button type="submit" className="min-h-11 w-full" disabled={registerMutation.isPending || isRateLimited}>
                {registerMutation.isPending ? "Creating your account…" : "Create account"}
              </Button>
            </form>
          </Form>

          <div className="border-t border-border pt-4 text-sm text-ink-muted">
            Already have an account?{" "}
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
