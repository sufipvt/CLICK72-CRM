import { zodResolver } from "@hookform/resolvers/zod";
import { useEffect, useMemo, useState } from "react";
import { type FieldPath, useForm } from "react-hook-form";
import { useParams } from "react-router";
import { ErrorState } from "@/components/states/ErrorState";
import { LoadingState } from "@/components/states/LoadingState";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Form, FormControl, FormField, FormItem, FormLabel, FormMessage } from "@/components/ui/form";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { TimezoneSelect } from "@/components/ui/timezone-select";
import { showToast } from "@/components/ui/toast";
import { useCan } from "@/features/auth/use-can";
import { useReadOnly, useTenantProfile, useUpdateTenantProfile } from "@/features/tenant/tenant-api";
import { ApiHttpError, parseApiError } from "@/lib/api-error";
import { useDocumentTitle } from "@/lib/use-document-title";
import { BusinessPreferencesCard } from "./BusinessPreferencesCard";
import {
  type BusinessFormInput,
  type BusinessFormValues,
  buildCountryOptions,
  buildProfilePatch,
  businessFormSchema,
  FORM_FIELD_PATHS,
  toFormValues,
} from "./business-form";

export function BusinessSettingsPage() {
  useDocumentTitle("Settings · Business");

  const { tenantId = "" } = useParams();
  const canManage = useCan("settings.manage");
  const isReadOnly = useReadOnly();

  const { data: profile, isPending, isError, error, refetch } = useTenantProfile(tenantId);
  const updateMutation = useUpdateTenantProfile(tenantId);
  const [formBannerError, setFormBannerError] = useState<{ message: string; requestId?: string } | null>(null);

  const form = useForm<BusinessFormInput, unknown, BusinessFormValues>({
    resolver: zodResolver(businessFormSchema),
    defaultValues: {
      name: "",
      businessEmail: "",
      businessPhone: "",
      timezone: "Asia/Kolkata",
      defaultCountry: "IN",
      address: { line1: "", line2: "", city: "", state: "", postalCode: "" },
      settings: {
        reminderDefaultMin: 60,
        duplicatePolicy: "note_only",
        allowManagerExport: false,
        mfaRequired: false,
        leadNumberPrefix: "C72-LEAD",
      },
    },
  });

  useEffect(() => {
    if (profile) {
      form.reset(toFormValues(profile));
    }
  }, [profile, form]);

  const countryOptions = useMemo(() => buildCountryOptions(profile?.defaultCountry ?? "IN"), [profile?.defaultCountry]);

  if (isPending) {
    return <LoadingState label="Loading business settings..." />;
  }

  if (isError || !profile) {
    const parsed = parseApiError(error);
    return <ErrorState message={parsed.message} requestId={parsed.requestId} onRetry={() => void refetch()} />;
  }

  const controlsDisabled = !canManage || isReadOnly || updateMutation.isPending;

  async function onSubmit(values: BusinessFormValues) {
    setFormBannerError(null);
    const patch = buildProfilePatch(form.formState.dirtyFields, values);

    if (Object.keys(patch).length === 0) {
      return;
    }

    try {
      const updated = await updateMutation.mutateAsync(patch);
      form.reset(toFormValues(updated));
      showToast({ message: "Business settings saved.", variant: "success" });
    } catch (err) {
      if (err instanceof ApiHttpError) {
        if (err.status === 403 && err.parsed.code === "TENANT_READ_ONLY") {
          return;
        }
        if (err.status === 422 && err.parsed.fieldList.length > 0) {
          let hasUnmapped = false;
          for (const field of err.parsed.fieldList) {
            if (FORM_FIELD_PATHS.has(field.path)) {
              form.setError(field.path as FieldPath<BusinessFormInput>, { message: field.message });
            } else {
              hasUnmapped = true;
            }
          }
          if (hasUnmapped) {
            setFormBannerError({ message: err.parsed.message, requestId: err.parsed.requestId });
          }
          return;
        }
        setFormBannerError({ message: err.parsed.message, requestId: err.parsed.requestId });
        return;
      }
      setFormBannerError({ message: "Something went wrong. Please try again." });
    }
  }

  return (
    <Form {...form}>
      <form onSubmit={form.handleSubmit(onSubmit)} noValidate className="space-y-6">
        {formBannerError ? (
          <div role="alert" className="rounded-md border border-danger/30 bg-danger/10 px-4 py-3 text-sm text-danger">
            <p className="font-medium">{formBannerError.message}</p>
            {formBannerError.requestId ? (
              <p className="mt-1 text-xs text-ink-muted">Request ID: {formBannerError.requestId}</p>
            ) : null}
          </div>
        ) : null}

        <Card>
          <CardHeader>
            <CardTitle>Business profile</CardTitle>
            <CardDescription>Contact details, timezone, and default country for phone parsing.</CardDescription>
          </CardHeader>
          <CardContent className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <FormField
              control={form.control}
              name="name"
              render={({ field }) => (
                <FormItem className="sm:col-span-2">
                  <FormLabel>Business name</FormLabel>
                  <FormControl>
                    <Input className="min-h-11" disabled={controlsDisabled} {...field} />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />

            <FormField
              control={form.control}
              name="businessEmail"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Business email</FormLabel>
                  <FormControl>
                    <Input
                      type="email"
                      placeholder="hello@company.com"
                      className="min-h-11"
                      disabled={controlsDisabled}
                      {...field}
                    />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />

            <FormField
              control={form.control}
              name="businessPhone"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Business phone</FormLabel>
                  <FormControl>
                    <Input
                      type="tel"
                      placeholder="+91 98765 43210"
                      className="min-h-11"
                      disabled={controlsDisabled}
                      {...field}
                    />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />

            <FormField
              control={form.control}
              name="timezone"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Timezone</FormLabel>
                  <FormControl>
                    <TimezoneSelect value={field.value} onChange={field.onChange} disabled={controlsDisabled} />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />

            <FormField
              control={form.control}
              name="defaultCountry"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Default country</FormLabel>
                  <FormControl>
                    <Select disabled={controlsDisabled} {...field}>
                      {countryOptions.map((c) => (
                        <option key={c.code} value={c.code}>
                          {c.label}
                        </option>
                      ))}
                    </Select>
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Address</CardTitle>
            <CardDescription>Optional street and city details for your business.</CardDescription>
          </CardHeader>
          <CardContent className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <FormField
              control={form.control}
              name="address.line1"
              render={({ field }) => (
                <FormItem className="sm:col-span-2">
                  <FormLabel>Address line 1</FormLabel>
                  <FormControl>
                    <Input className="min-h-11" disabled={controlsDisabled} {...field} />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />

            <FormField
              control={form.control}
              name="address.line2"
              render={({ field }) => (
                <FormItem className="sm:col-span-2">
                  <FormLabel>Address line 2</FormLabel>
                  <FormControl>
                    <Input className="min-h-11" disabled={controlsDisabled} {...field} />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />

            <FormField
              control={form.control}
              name="address.city"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>City</FormLabel>
                  <FormControl>
                    <Input className="min-h-11" disabled={controlsDisabled} {...field} />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />

            <FormField
              control={form.control}
              name="address.state"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>State</FormLabel>
                  <FormControl>
                    <Input className="min-h-11" disabled={controlsDisabled} {...field} />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />

            <FormField
              control={form.control}
              name="address.postalCode"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Postal code</FormLabel>
                  <FormControl>
                    <Input className="min-h-11" disabled={controlsDisabled} {...field} />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
          </CardContent>
        </Card>

        <BusinessPreferencesCard form={form} controlsDisabled={controlsDisabled} />

        {canManage ? (
          <div className="flex justify-end">
            <Button
              type="submit"
              className="min-h-11"
              disabled={!form.formState.isDirty || updateMutation.isPending || isReadOnly}
            >
              {updateMutation.isPending ? "Saving…" : "Save changes"}
            </Button>
          </div>
        ) : null}
      </form>
    </Form>
  );
}
