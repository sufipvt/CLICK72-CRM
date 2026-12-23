import { zodResolver } from "@hookform/resolvers/zod";
import { useEffect, useMemo, useState } from "react";
import { type FieldPath, useForm } from "react-hook-form";
import { useParams } from "react-router";
import { z } from "zod";
import { ErrorState } from "@/components/states/ErrorState";
import { LoadingState } from "@/components/states/LoadingState";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Form, FormControl, FormField, FormItem, FormLabel, FormMessage } from "@/components/ui/form";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Select } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { TimezoneSelect } from "@/components/ui/timezone-select";
import { showToast } from "@/components/ui/toast";
import { useCan } from "@/features/auth/use-can";
import {
  type BusinessProfile,
  type BusinessProfileUpdate,
  useReadOnly,
  useTenantProfile,
  useUpdateTenantProfile,
} from "@/features/tenant/tenant-api";
import { ApiHttpError, parseApiError } from "@/lib/api-error";
import { useDocumentTitle } from "@/lib/use-document-title";

const FALLBACK_COUNTRY_CODES = [
  "AE",
  "AU",
  "BD",
  "BR",
  "CA",
  "CH",
  "DE",
  "ES",
  "FR",
  "GB",
  "ID",
  "IE",
  "IN",
  "IT",
  "JP",
  "KE",
  "MY",
  "NG",
  "NL",
  "NZ",
  "PH",
  "QA",
  "SA",
  "SG",
  "TH",
  "US",
  "VN",
  "ZA",
];

const EXCLUDED_REGIONS = new Set(["ZZ", "EU", "EZ", "UN", "QO"]);

function buildCountryOptions(currentCode: string): Array<{ code: string; label: string }> {
  const display = new Intl.DisplayNames(["en"], { type: "region", fallback: "none" });
  const codes = new Set<string>();

  try {
    const supported = (Intl as unknown as { supportedValuesOf?: (key: string) => string[] }).supportedValuesOf?.(
      "region",
    );
    if (Array.isArray(supported) && supported.length > 0) {
      for (const code of supported) {
        if (/^[A-Z]{2}$/.test(code) && !EXCLUDED_REGIONS.has(code)) {
          codes.add(code);
        }
      }
    }
  } catch {
    // Fallback below when runtime does not expose region list in supportedValuesOf
  }

  if (codes.size === 0) {
    for (const code of FALLBACK_COUNTRY_CODES) {
      codes.add(code);
    }
  }

  if (currentCode) {
    codes.add(currentCode);
  }

  return Array.from(codes)
    .map((code) => {
      const name = display.of(code);
      return {
        code,
        label: name ? `${name} (${code})` : code,
      };
    })
    .sort((a, b) => a.label.localeCompare(b.label));
}

const REMINDER_PRESETS = [
  { label: "15 min", value: 15 },
  { label: "30 min", value: 30 },
  { label: "1 hour", value: 60 },
  { label: "1 day", value: 1440 },
] as const;

const businessFormSchema = z.object({
  name: z.string().trim().min(1, "Enter the business name.").max(120, "Use at most 120 characters."),
  businessEmail: z
    .string()
    .trim()
    .refine((val) => val === "" || z.string().email().safeParse(val).success, "Enter a valid email address."),
  businessPhone: z
    .string()
    .trim()
    .refine((val) => val === "" || /^\+?[0-9][0-9 ()-]{5,19}$/.test(val), "Enter a valid phone number."),
  timezone: z.string().trim().min(1, "Pick a timezone from the list."),
  defaultCountry: z
    .string()
    .trim()
    .regex(/^[A-Z]{2}$/, "Use a two-letter country code, such as IN."),
  address: z.object({
    line1: z.string().trim().max(200, "Use at most 200 characters."),
    line2: z.string().trim().max(200, "Use at most 200 characters."),
    city: z.string().trim().max(100, "Use at most 100 characters."),
    state: z.string().trim().max(100, "Use at most 100 characters."),
    postalCode: z.string().trim().max(20, "Use at most 20 characters."),
  }),
  settings: z.object({
    reminderDefaultMin: z.coerce
      .number()
      .int("Enter a whole number of minutes.")
      .min(0, "Must be 0 or more minutes.")
      .max(10080, "Use at most 10080 minutes (7 days)."),
    duplicatePolicy: z.enum(["note_only", "reopen"]),
    allowManagerExport: z.boolean(),
    mfaRequired: z.boolean(),
    leadNumberPrefix: z
      .string()
      .trim()
      .regex(/^[A-Z0-9-]{1,12}$/, "Use 1–12 capital letters, digits, or dashes."),
  }),
});

type BusinessFormInput = z.input<typeof businessFormSchema>;
type BusinessFormValues = z.infer<typeof businessFormSchema>;

function toFormValues(profile: BusinessProfile): BusinessFormValues {
  return {
    name: profile.name,
    businessEmail: profile.businessEmail ?? "",
    businessPhone: profile.businessPhone ?? "",
    timezone: profile.timezone,
    defaultCountry: profile.defaultCountry,
    address: {
      line1: profile.address?.line1 ?? "",
      line2: profile.address?.line2 ?? "",
      city: profile.address?.city ?? "",
      state: profile.address?.state ?? "",
      postalCode: profile.address?.postalCode ?? "",
    },
    settings: {
      reminderDefaultMin: profile.settings.reminderDefaultMin,
      duplicatePolicy: profile.settings.duplicatePolicy,
      allowManagerExport: profile.settings.allowManagerExport,
      mfaRequired: profile.settings.mfaRequired,
      leadNumberPrefix: profile.settings.leadNumberPrefix,
    },
  };
}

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
    const dirty = form.formState.dirtyFields;
    const patch: BusinessProfileUpdate = {};

    if (dirty.name) patch.name = values.name;
    if (dirty.businessEmail) patch.businessEmail = values.businessEmail || null;
    if (dirty.businessPhone) patch.businessPhone = values.businessPhone || null;
    if (dirty.timezone) patch.timezone = values.timezone;
    if (dirty.defaultCountry) patch.defaultCountry = values.defaultCountry;

    if (dirty.address && Object.values(dirty.address).some(Boolean)) {
      const nextAddress: NonNullable<BusinessProfileUpdate["address"]> = {};
      if (values.address.line1) nextAddress.line1 = values.address.line1;
      if (values.address.line2) nextAddress.line2 = values.address.line2;
      if (values.address.city) nextAddress.city = values.address.city;
      if (values.address.state) nextAddress.state = values.address.state;
      if (values.address.postalCode) nextAddress.postalCode = values.address.postalCode;
      patch.address = Object.keys(nextAddress).length > 0 ? nextAddress : null;
    }

    if (dirty.settings) {
      const settingsPatch: NonNullable<BusinessProfileUpdate["settings"]> = {};
      if (dirty.settings.reminderDefaultMin) {
        settingsPatch.reminderDefaultMin = values.settings.reminderDefaultMin;
      }
      if (dirty.settings.duplicatePolicy) {
        settingsPatch.duplicatePolicy = values.settings.duplicatePolicy;
      }
      if (dirty.settings.allowManagerExport) {
        settingsPatch.allowManagerExport = values.settings.allowManagerExport;
      }
      if (dirty.settings.mfaRequired) {
        settingsPatch.mfaRequired = values.settings.mfaRequired;
      }
      if (dirty.settings.leadNumberPrefix) {
        settingsPatch.leadNumberPrefix = values.settings.leadNumberPrefix;
      }
      if (Object.keys(settingsPatch).length > 0) {
        patch.settings = settingsPatch;
      }
    }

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
            const validPaths = new Set([
              "name",
              "businessEmail",
              "businessPhone",
              "timezone",
              "defaultCountry",
              "address.line1",
              "address.line2",
              "address.city",
              "address.state",
              "address.postalCode",
              "settings.reminderDefaultMin",
              "settings.duplicatePolicy",
              "settings.allowManagerExport",
              "settings.mfaRequired",
              "settings.leadNumberPrefix",
            ]);
            if (validPaths.has(field.path)) {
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

        <Card>
          <CardHeader>
            <CardTitle>Workflow &amp; security preferences</CardTitle>
            <CardDescription>
              Default follow-up reminder timing, duplicate handling, and lead numbering.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-6">
            <FormField
              control={form.control}
              name="settings.reminderDefaultMin"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Default follow-up reminder (minutes before)</FormLabel>
                  <div className="flex flex-wrap gap-2">
                    {REMINDER_PRESETS.map((preset) => (
                      <Button
                        key={preset.value}
                        type="button"
                        variant={Number(field.value) === preset.value ? "default" : "outline"}
                        size="sm"
                        className="min-h-11"
                        disabled={controlsDisabled}
                        onClick={() =>
                          form.setValue("settings.reminderDefaultMin", preset.value, {
                            shouldDirty: true,
                            shouldValidate: true,
                          })
                        }
                      >
                        {preset.label}
                      </Button>
                    ))}
                  </div>
                  <FormControl>
                    <Input
                      type="number"
                      min={0}
                      max={10080}
                      className="min-h-11 max-w-40"
                      disabled={controlsDisabled}
                      value={String(field.value ?? "")}
                      onChange={(e) => field.onChange(e.target.value)}
                      onBlur={field.onBlur}
                      name={field.name}
                    />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />

            <FormField
              control={form.control}
              name="settings.duplicatePolicy"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Repeat enquiry on a Won or Lost lead</FormLabel>
                  <FormControl>
                    <RadioGroup
                      value={field.value}
                      onValueChange={field.onChange}
                      disabled={controlsDisabled}
                      className="space-y-2 pt-1"
                    >
                      <div className="flex min-h-11 items-center gap-3 rounded-md border border-border px-3 py-2">
                        <RadioGroupItem value="note_only" id="dup-note-only" />
                        <Label htmlFor="dup-note-only" className="cursor-pointer font-normal">
                          Add a note only
                        </Label>
                      </div>
                      <div className="flex min-h-11 items-center gap-3 rounded-md border border-border px-3 py-2">
                        <RadioGroupItem value="reopen" id="dup-reopen" />
                        <Label htmlFor="dup-reopen" className="cursor-pointer font-normal">
                          Reopen the lead
                        </Label>
                      </div>
                    </RadioGroup>
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />

            <FormField
              control={form.control}
              name="settings.leadNumberPrefix"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Lead number prefix</FormLabel>
                  <FormControl>
                    <Input
                      className="min-h-11 max-w-48 uppercase"
                      disabled={controlsDisabled}
                      {...field}
                      onChange={(e) => field.onChange(e.target.value.toUpperCase())}
                    />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />

            <div className="space-y-3 border-t border-border pt-4">
              <FormField
                control={form.control}
                name="settings.allowManagerExport"
                render={({ field }) => (
                  <FormItem className="flex min-h-11 items-center justify-between gap-4 space-y-0 rounded-md border border-border p-3.5">
                    <div className="space-y-0.5">
                      <FormLabel>Allow managers to export leads</FormLabel>
                      <p className="text-xs text-ink-muted">Takes effect in a later update.</p>
                    </div>
                    <FormControl>
                      <Switch checked={field.value} onCheckedChange={field.onChange} disabled={controlsDisabled} />
                    </FormControl>
                  </FormItem>
                )}
              />

              <FormField
                control={form.control}
                name="settings.mfaRequired"
                render={({ field }) => (
                  <FormItem className="flex min-h-11 items-center justify-between gap-4 space-y-0 rounded-md border border-border p-3.5">
                    <div className="space-y-0.5">
                      <FormLabel>Require two-factor sign-in for everyone</FormLabel>
                      <p className="text-xs text-ink-muted">Takes effect in a later update.</p>
                    </div>
                    <FormControl>
                      <Switch checked={field.value} onCheckedChange={field.onChange} disabled={controlsDisabled} />
                    </FormControl>
                  </FormItem>
                )}
              />
            </div>
          </CardContent>
        </Card>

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
