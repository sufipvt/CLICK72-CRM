import { zodResolver } from "@hookform/resolvers/zod";
import { ArrowLeft } from "lucide-react";
import { useEffect, useState } from "react";
import { useForm } from "react-hook-form";
import { Link, useNavigate, useParams } from "react-router";
import { z } from "zod";
import { EmptyState } from "@/components/states/EmptyState";
import { ErrorState } from "@/components/states/ErrorState";
import { LoadingState } from "@/components/states/LoadingState";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Form, FormControl, FormField, FormItem, FormLabel, FormMessage } from "@/components/ui/form";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { showToast } from "@/components/ui/toast";
import { useCan, useCurrentMembership } from "@/features/auth/use-can";
import { DuplicateLeadDialog } from "@/features/leads/DuplicateLeadDialog";
import {
  type DuplicateLeadSummary,
  getDuplicateLead,
  type LeadCreateRequest,
  useCreateLead,
} from "@/features/leads/leads-api";
import { useLeadSources } from "@/features/tenant/tenant-api";
import { ApiHttpError, parseApiError } from "@/lib/api-error";
import { useDocumentTitle } from "@/lib/use-document-title";
import { getCountryName } from "@/pages/tenant/settings/business-form";

const MESSAGE_MAX = 5000;

const leadFormSchema = z.object({
  customerName: z.string().trim().min(1, "Enter the customer's name.").max(120, "Use at most 120 characters."),
  phone: z.string().trim().min(1, "Enter a phone number.").max(40, "Use at most 40 characters."),
  altPhone: z.string().trim().max(40, "Use at most 40 characters."),
  email: z
    .string()
    .trim()
    .max(254, "Use at most 254 characters.")
    .refine((val) => val === "" || z.string().email().safeParse(val).success, "Enter a valid email address."),
  city: z.string().trim().max(100, "Use at most 100 characters."),
  state: z.string().trim().max(100, "Use at most 100 characters."),
  interestedIn: z.string().trim().max(200, "Use at most 200 characters."),
  message: z.string().trim().max(MESSAGE_MAX, "Use at most 5,000 characters."),
  sourceId: z.string().min(1, "Choose a lead source."),
});

type LeadFormValues = z.infer<typeof leadFormSchema>;
type LeadFormFieldName = keyof LeadFormValues;

const KNOWN_FIELDS = new Set<LeadFormFieldName>([
  "customerName",
  "phone",
  "altPhone",
  "email",
  "city",
  "state",
  "interestedIn",
  "message",
  "sourceId",
]);

function optionalValue(raw: string): string | null {
  const trimmed = raw.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function buildLeadPayload(values: LeadFormValues, force = false): LeadCreateRequest {
  return {
    customerName: values.customerName.trim(),
    phone: values.phone.trim(),
    altPhone: optionalValue(values.altPhone),
    email: optionalValue(values.email),
    city: optionalValue(values.city),
    state: optionalValue(values.state),
    interestedIn: optionalValue(values.interestedIn),
    message: optionalValue(values.message),
    sourceId: values.sourceId,
    ...(force ? { force: true } : {}),
  };
}

export function LeadNewPage() {
  useDocumentTitle("New lead");

  const { tenantId = "" } = useParams();
  const navigate = useNavigate();
  const canCreate = useCan("lead.create");
  const canManageSettings = useCan("settings.manage");
  const currentMembership = useCurrentMembership();
  const sourcesQuery = useLeadSources(tenantId);
  const createMutation = useCreateLead(tenantId);

  const [idempotencyKey, setIdempotencyKey] = useState(() => crypto.randomUUID());
  const [needsFreshKey, setNeedsFreshKey] = useState(false);
  const [formBanner, setFormBanner] = useState<{ message: string; requestId?: string } | null>(null);
  const [duplicateState, setDuplicateState] = useState<{
    open: boolean;
    existing?: DuplicateLeadSummary;
    message: string;
  }>({ open: false, message: "" });

  const form = useForm<LeadFormValues>({
    resolver: zodResolver(leadFormSchema),
    defaultValues: {
      customerName: "",
      phone: "",
      altPhone: "",
      email: "",
      city: "",
      state: "",
      interestedIn: "",
      message: "",
      sourceId: "",
    },
  });

  useEffect(() => {
    const subscription = form.watch(() => {
      if (needsFreshKey) {
        setIdempotencyKey(crypto.randomUUID());
        setNeedsFreshKey(false);
      }
    });
    return () => subscription.unsubscribe();
  }, [form, needsFreshKey]);

  const messageValue = form.watch("message");
  const messageLength = messageValue.trim().length;

  if (!canCreate) {
    return (
      <Card className="mx-auto w-full max-w-md text-center">
        <CardHeader>
          <p className="text-sm font-semibold text-brand-600">403</p>
          <CardTitle className="text-xl">Cannot add leads</CardTitle>
          <CardDescription>You don&apos;t have permission to add leads.</CardDescription>
        </CardHeader>
        <CardContent className="flex justify-center">
          <Button variant="outline" asChild className="min-h-11">
            <Link to={`/t/${tenantId}/leads`}>Back to leads</Link>
          </Button>
        </CardContent>
      </Card>
    );
  }

  if (sourcesQuery.isPending) {
    return <LoadingState label="Loading lead sources..." />;
  }

  if (sourcesQuery.isError) {
    const err = parseApiError(sourcesQuery.error);
    return (
      <ErrorState
        message={err.message}
        requestId={err.requestId}
        onRetry={() => {
          void sourcesQuery.refetch();
        }}
      />
    );
  }

  const activeSources = sourcesQuery.data.items.filter((source) => source.status === "active");
  const hasNoActiveSources = activeSources.length === 0;
  const countryName = getCountryName(currentMembership?.country);

  async function submitPayload(values: LeadFormValues, options: { force?: boolean; key?: string } = {}) {
    if (createMutation.isPending) return;
    setFormBanner(null);

    const requestKey = options.key ?? idempotencyKey;
    const body = buildLeadPayload(values, options.force === true);

    try {
      const created = await createMutation.mutateAsync({ body, idempotencyKey: requestKey });
      setIdempotencyKey(crypto.randomUUID());
      setNeedsFreshKey(false);
      showToast({ message: "Lead added", variant: "success" });
      navigate(`/t/${tenantId}/leads/${created.id}`, { replace: true });
    } catch (err) {
      if (err instanceof ApiHttpError) {
        const { status, parsed } = err;
        if (status === 403 && parsed.code === "TENANT_READ_ONLY") {
          return;
        }
        if (status === 409 && parsed.code === "DUPLICATE_LEAD") {
          setNeedsFreshKey(true);
          setDuplicateState({
            open: true,
            existing: getDuplicateLead(err),
            message: parsed.message,
          });
          return;
        }
        if (status === 403) {
          if (options.force) {
            setDuplicateState({ open: false, message: "" });
            setFormBanner({
              message: "You don't have permission to add a duplicate lead.",
              requestId: parsed.requestId,
            });
          } else {
            setFormBanner({ message: "You don't have permission to add leads.", requestId: parsed.requestId });
          }
          return;
        }
        setNeedsFreshKey(true);
        if (status === 422 && parsed.fieldList.length > 0) {
          let hasUnmapped = false;
          for (const field of parsed.fieldList) {
            if (KNOWN_FIELDS.has(field.path as LeadFormFieldName)) {
              form.setError(field.path as LeadFormFieldName, { message: field.message });
            } else {
              hasUnmapped = true;
            }
          }
          if (hasUnmapped) {
            setFormBanner({ message: parsed.message, requestId: parsed.requestId });
          }
          return;
        }
        setFormBanner({ message: parsed.message, requestId: parsed.requestId });
        return;
      }

      setNeedsFreshKey(true);
      setFormBanner({ message: "Something went wrong. Please try again." });
    }
  }

  function handleAddAnyway() {
    const forceKey = crypto.randomUUID();
    setIdempotencyKey(forceKey);
    setNeedsFreshKey(false);
    void submitPayload(form.getValues(), { force: true, key: forceKey });
  }

  return (
    <div className="mx-auto w-full max-w-2xl space-y-6">
      <div className="flex items-center justify-between gap-3">
        <div className="space-y-1">
          <Link
            to={`/t/${tenantId}/leads`}
            className="inline-flex min-h-11 items-center gap-1.5 text-sm font-medium text-ink-muted hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 rounded-md px-1"
          >
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            All leads
          </Link>
          <h1 className="text-2xl font-semibold tracking-tight text-ink">Add lead</h1>
          <p className="text-sm text-ink-muted">Enter the customer&apos;s enquiry details.</p>
        </div>
      </div>

      {hasNoActiveSources ? (
        <EmptyState
          title="Add a lead source first"
          message="Leads need an active source before they can be saved."
          actionLabel={canManageSettings ? "Go to lead sources" : undefined}
          onAction={
            canManageSettings
              ? () => {
                  navigate(`/t/${tenantId}/settings/lead-sources`);
                }
              : undefined
          }
        />
      ) : null}

      <Card>
        <CardHeader>
          <CardTitle className="text-lg">Lead information</CardTitle>
          <CardDescription>Customer name, phone number, and source are required.</CardDescription>
        </CardHeader>
        <CardContent>
          <Form {...form}>
            <form onSubmit={form.handleSubmit((values) => submitPayload(values))} noValidate className="space-y-4">
              {formBanner ? (
                <div
                  role="alert"
                  className="rounded-md border border-danger/30 bg-danger/10 px-3.5 py-2.5 text-sm text-danger"
                >
                  <p className="font-medium">{formBanner.message}</p>
                  {formBanner.requestId ? (
                    <p className="mt-1 text-xs text-danger/80">Ref: {formBanner.requestId}</p>
                  ) : null}
                </div>
              ) : null}

              <fieldset disabled={hasNoActiveSources || createMutation.isPending} className="space-y-4">
                <div className="grid gap-4 sm:grid-cols-2">
                  <FormField
                    control={form.control}
                    name="customerName"
                    render={({ field }) => (
                      <FormItem className="sm:col-span-2">
                        <FormLabel>Customer name *</FormLabel>
                        <FormControl>
                          <Input placeholder="Asha Rao" autoComplete="name" {...field} />
                        </FormControl>
                        <FormMessage />
                      </FormItem>
                    )}
                  />

                  <FormField
                    control={form.control}
                    name="phone"
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel>Phone *</FormLabel>
                        <FormControl>
                          <Input type="tel" placeholder="+91 98765 43210" autoComplete="tel" {...field} />
                        </FormControl>
                        <p className="text-xs text-ink-muted">
                          Include the country code for numbers outside {countryName}.
                        </p>
                        <FormMessage />
                      </FormItem>
                    )}
                  />

                  <FormField
                    control={form.control}
                    name="altPhone"
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel>Alternate phone</FormLabel>
                        <FormControl>
                          <Input type="tel" placeholder="Optional" {...field} />
                        </FormControl>
                        <FormMessage />
                      </FormItem>
                    )}
                  />

                  <FormField
                    control={form.control}
                    name="sourceId"
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel>Lead source *</FormLabel>
                        <FormControl>
                          <Select value={field.value} onChange={field.onChange} onBlur={field.onBlur} name={field.name}>
                            <option value="">Choose a lead source</option>
                            {activeSources.map((source) => (
                              <option key={source.id} value={source.id}>
                                {source.name}
                              </option>
                            ))}
                          </Select>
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
                        <FormLabel>Email</FormLabel>
                        <FormControl>
                          <Input type="email" placeholder="asha@example.com" autoComplete="email" {...field} />
                        </FormControl>
                        <FormMessage />
                      </FormItem>
                    )}
                  />

                  <FormField
                    control={form.control}
                    name="city"
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel>City</FormLabel>
                        <FormControl>
                          <Input placeholder="Optional" {...field} />
                        </FormControl>
                        <FormMessage />
                      </FormItem>
                    )}
                  />

                  <FormField
                    control={form.control}
                    name="state"
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel>State</FormLabel>
                        <FormControl>
                          <Input placeholder="Optional" {...field} />
                        </FormControl>
                        <FormMessage />
                      </FormItem>
                    )}
                  />

                  <FormField
                    control={form.control}
                    name="interestedIn"
                    render={({ field }) => (
                      <FormItem className="sm:col-span-2">
                        <FormLabel>Interested in</FormLabel>
                        <FormControl>
                          <Input placeholder="Product or service" {...field} />
                        </FormControl>
                        <FormMessage />
                      </FormItem>
                    )}
                  />

                  <FormField
                    control={form.control}
                    name="message"
                    render={({ field }) => (
                      <FormItem className="sm:col-span-2">
                        <div className="flex items-center justify-between gap-2">
                          <FormLabel>Enquiry message</FormLabel>
                          {messageLength >= 4000 ? (
                            <span
                              className={
                                messageLength > MESSAGE_MAX
                                  ? "text-xs font-medium text-danger"
                                  : "text-xs text-ink-muted"
                              }
                            >
                              {messageLength.toLocaleString()} / {MESSAGE_MAX.toLocaleString()}
                            </span>
                          ) : null}
                        </div>
                        <FormControl>
                          <textarea
                            rows={4}
                            placeholder="Notes from the customer or call..."
                            className="flex min-h-24 w-full rounded-md border border-border bg-surface px-3 py-2 text-sm text-ink placeholder:text-ink-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50"
                            {...field}
                          />
                        </FormControl>
                        <FormMessage />
                      </FormItem>
                    )}
                  />
                </div>
              </fieldset>

              <div className="flex flex-col-reverse gap-2 pt-2 sm:flex-row sm:justify-end">
                <Button variant="outline" asChild className="min-h-11">
                  <Link to={`/t/${tenantId}/leads`}>Cancel</Link>
                </Button>
                <Button type="submit" disabled={hasNoActiveSources || createMutation.isPending} className="min-h-11">
                  {createMutation.isPending ? "Saving…" : "Save lead"}
                </Button>
              </div>
            </form>
          </Form>
        </CardContent>
      </Card>

      <DuplicateLeadDialog
        open={duplicateState.open}
        onOpenChange={(open) => {
          if (!createMutation.isPending) {
            setDuplicateState((prev) => ({ ...prev, open }));
          }
        }}
        existing={duplicateState.existing}
        message={duplicateState.message}
        isSubmitting={createMutation.isPending}
        onAddAnyway={handleAddAnyway}
      />
    </div>
  );
}
