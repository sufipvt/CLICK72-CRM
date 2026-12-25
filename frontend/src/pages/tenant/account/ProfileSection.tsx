import { zodResolver } from "@hookform/resolvers/zod";
import { useEffect, useState } from "react";
import { useForm } from "react-hook-form";
import { z } from "zod";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Form, FormControl, FormField, FormItem, FormLabel, FormMessage } from "@/components/ui/form";
import { Input } from "@/components/ui/input";
import { showToast } from "@/components/ui/toast";
import { useMe } from "@/features/auth/use-me";
import { useUpdateMeMutation } from "@/features/auth/use-security";
import { ApiHttpError } from "@/lib/api-error";

const profileSchema = z.object({
  name: z.string().trim().min(1, "Enter your name.").max(100, "Use at most 100 characters."),
});

type ProfileFormValues = z.infer<typeof profileSchema>;

export function ProfileSection() {
  const { user } = useMe();
  const updateMeMutation = useUpdateMeMutation();
  const [bannerError, setBannerError] = useState<{ message: string; requestId?: string } | null>(null);

  const form = useForm<ProfileFormValues>({
    resolver: zodResolver(profileSchema),
    defaultValues: {
      name: user?.name ?? "",
    },
  });

  useEffect(() => {
    if (user) {
      form.reset({ name: user.name });
    }
  }, [form, user]);

  async function onSubmit(values: ProfileFormValues) {
    setBannerError(null);
    const trimmed = values.name.trim();

    try {
      const updated = await updateMeMutation.mutateAsync({ name: trimmed });
      form.reset({ name: updated.user.name });
      showToast({ message: "Profile updated.", variant: "success" });
    } catch (err) {
      if (err instanceof ApiHttpError) {
        if (err.status === 422 && err.parsed.fieldList.length > 0) {
          const nameField = err.parsed.fieldList.find((f) => f.path === "name");
          if (nameField) {
            form.setError("name", { message: nameField.message });
            return;
          }
        }
        setBannerError({ message: err.parsed.message, requestId: err.parsed.requestId });
        return;
      }
      setBannerError({ message: "Something went wrong. Please try again." });
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>Profile</CardTitle>
        <CardDescription>Your personal name shown across all businesses you belong to.</CardDescription>
      </CardHeader>
      <CardContent>
        <Form {...form}>
          <form onSubmit={form.handleSubmit(onSubmit)} noValidate className="space-y-4">
            {bannerError ? (
              <div
                role="alert"
                className="rounded-md border border-danger/30 bg-danger/10 px-3 py-2.5 text-sm text-danger"
              >
                <p className="font-medium">{bannerError.message}</p>
                {bannerError.requestId ? (
                  <p className="mt-1 text-xs text-ink-muted">Request ID: {bannerError.requestId}</p>
                ) : null}
              </div>
            ) : null}

            <div className="space-y-1.5">
              <p className="text-sm font-medium text-ink">Email</p>
              <p className="rounded-md border border-border bg-surface-muted/50 px-3 py-2.5 text-sm text-ink-muted">
                {user?.email ?? "—"}
              </p>
            </div>

            <FormField
              control={form.control}
              name="name"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Name</FormLabel>
                  <FormControl>
                    <Input
                      maxLength={100}
                      className="min-h-11 max-w-md"
                      disabled={updateMeMutation.isPending}
                      {...field}
                    />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />

            <div className="flex justify-end">
              <Button
                type="submit"
                className="min-h-11"
                disabled={!form.formState.isDirty || updateMeMutation.isPending}
              >
                {updateMeMutation.isPending ? "Saving…" : "Save name"}
              </Button>
            </div>
          </form>
        </Form>
      </CardContent>
    </Card>
  );
}
