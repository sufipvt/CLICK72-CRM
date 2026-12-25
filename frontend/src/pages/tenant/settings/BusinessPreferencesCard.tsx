import type { UseFormReturn } from "react-hook-form";
import { Link, useParams } from "react-router";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { FormControl, FormField, FormItem, FormLabel, FormMessage } from "@/components/ui/form";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Switch } from "@/components/ui/switch";
import { type BusinessFormInput, type BusinessFormValues, REMINDER_PRESETS } from "./business-form";

export interface BusinessPreferencesCardProps {
  form: UseFormReturn<BusinessFormInput, unknown, BusinessFormValues>;
  controlsDisabled: boolean;
}

export function BusinessPreferencesCard({ form, controlsDisabled }: BusinessPreferencesCardProps) {
  const { tenantId = "" } = useParams();

  return (
    <Card>
      <CardHeader>
        <CardTitle>Workflow &amp; security preferences</CardTitle>
        <CardDescription>Default follow-up reminder timing, duplicate handling, and lead numbering.</CardDescription>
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
            render={({ field, fieldState }) => (
              <FormItem className="space-y-2 rounded-md border border-border p-3.5">
                <div className="flex min-h-11 items-center justify-between gap-4">
                  <div className="space-y-0.5">
                    <FormLabel>Require two-factor sign-in for everyone</FormLabel>
                  </div>
                  <FormControl>
                    <Switch checked={field.value} onCheckedChange={field.onChange} disabled={controlsDisabled} />
                  </FormControl>
                </div>
                {fieldState.error ? (
                  <p role="alert" className="text-xs font-medium text-danger">
                    Turn on two-step login for your own account first.{" "}
                    <Link
                      to={`/t/${tenantId}/profile?section=two-step`}
                      className="underline text-brand-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 rounded-sm"
                    >
                      Open Account settings
                    </Link>
                  </p>
                ) : null}
              </FormItem>
            )}
          />
        </div>
      </CardContent>
    </Card>
  );
}
