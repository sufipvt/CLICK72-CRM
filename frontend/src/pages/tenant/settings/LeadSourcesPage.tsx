import { zodResolver } from "@hookform/resolvers/zod";
import { Pencil, Plus } from "lucide-react";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { useParams } from "react-router";
import { z } from "zod";
import { EmptyState } from "@/components/states/EmptyState";
import { ErrorState } from "@/components/states/ErrorState";
import { LoadingState } from "@/components/states/LoadingState";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Form, FormControl, FormField, FormItem, FormLabel, FormMessage } from "@/components/ui/form";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { showToast } from "@/components/ui/toast";
import { useCan } from "@/features/auth/use-can";
import {
  type LeadSource,
  useCreateLeadSource,
  useLeadSources,
  useReadOnly,
  useUpdateLeadSource,
} from "@/features/tenant/tenant-api";
import { ApiHttpError, parseApiError } from "@/lib/api-error";
import { useDocumentTitle } from "@/lib/use-document-title";

const SOURCE_TYPE_OPTIONS = [
  { value: "manual", label: "Manual" },
  { value: "website", label: "Website" },
  { value: "google_ads", label: "Google Ads" },
  { value: "meta", label: "Meta" },
  { value: "zapier", label: "Zapier" },
  { value: "import", label: "Import" },
  { value: "other", label: "Other" },
] as const;

const SOURCE_TYPE_LABELS: Record<LeadSource["type"], string> = {
  manual: "Manual",
  website: "Website",
  google_ads: "Google Ads",
  meta: "Meta",
  zapier: "Zapier",
  import: "Import",
  other: "Other",
};

const AUTO_ASSIGN_LABELS: Record<LeadSource["autoAssignMode"], string> = {
  none: "No automatic assignment",
  round_robin: "Round-robin (team)",
  fixed_user: "Fixed member",
};

const leadSourceSchema = z.object({
  name: z.string().trim().min(1, "Enter a name for the source.").max(80, "Use at most 80 characters."),
  type: z.enum(["manual", "website", "google_ads", "meta", "zapier", "import", "other"]),
  status: z.enum(["active", "inactive"]),
  autoAssignMode: z.enum(["none", "round_robin", "fixed_user"]),
});

type LeadSourceFormValues = z.infer<typeof leadSourceSchema>;

export function LeadSourcesPage() {
  useDocumentTitle("Settings · Lead sources");

  const { tenantId = "" } = useParams();
  const canManage = useCan("settings.manage");
  const isReadOnly = useReadOnly();

  const { data, isPending, isError, error, refetch } = useLeadSources(tenantId);
  const createMutation = useCreateLeadSource(tenantId);
  const updateMutation = useUpdateLeadSource(tenantId);

  const [sheetOpen, setSheetOpen] = useState(false);
  const [editingSource, setEditingSource] = useState<LeadSource | null>(null);
  const [idempotencyKey, setIdempotencyKey] = useState(() => crypto.randomUUID());
  const [sheetError, setSheetError] = useState<string | null>(null);

  const form = useForm<LeadSourceFormValues>({
    resolver: zodResolver(leadSourceSchema),
    defaultValues: {
      name: "",
      type: "manual",
      status: "active",
      autoAssignMode: "none",
    },
  });

  function openCreateSheet() {
    setEditingSource(null);
    setSheetError(null);
    setIdempotencyKey(crypto.randomUUID());
    form.reset({
      name: "",
      type: "manual",
      status: "active",
      autoAssignMode: "none",
    });
    setSheetOpen(true);
  }

  function openEditSheet(source: LeadSource) {
    setEditingSource(source);
    setSheetError(null);
    form.reset({
      name: source.name,
      type: source.type,
      status: source.status,
      autoAssignMode: source.autoAssignMode,
    });
    setSheetOpen(true);
  }

  async function onSubmit(values: LeadSourceFormValues) {
    setSheetError(null);
    const savingExisting = editingSource !== null;

    try {
      if (savingExisting) {
        const body: Parameters<typeof updateMutation.mutateAsync>[0]["body"] = {
          name: values.name,
          type: values.type,
          status: values.status,
        };
        if (values.autoAssignMode === "none" && editingSource.autoAssignMode !== "none") {
          body.autoAssignMode = "none";
        }
        await updateMutation.mutateAsync({ id: editingSource.id, body });
        showToast({ message: "Lead source updated.", variant: "success" });
      } else {
        await createMutation.mutateAsync({
          body: {
            name: values.name,
            type: values.type,
            status: values.status,
            autoAssignMode: "none",
          },
          idempotencyKey,
        });
        setIdempotencyKey(crypto.randomUUID());
        showToast({ message: "Lead source added.", variant: "success" });
      }
      setSheetOpen(false);
    } catch (err) {
      if (err instanceof ApiHttpError) {
        if (err.status === 403 && err.parsed.code === "TENANT_READ_ONLY") {
          return;
        }
        if (err.status === 409) {
          form.setError("name", { message: err.parsed.message });
          return;
        }
        if (err.status === 422 && err.parsed.fieldList.length > 0) {
          let unmapped = false;
          for (const field of err.parsed.fieldList) {
            if (field.path === "name" || field.path === "type" || field.path === "status") {
              form.setError(field.path, { message: field.message });
            } else {
              unmapped = true;
            }
          }
          if (unmapped) {
            setSheetError(err.parsed.message);
          }
          return;
        }
        setSheetError(err.parsed.message);
        return;
      }
      setSheetError("Something went wrong. Please try again.");
    }
  }

  if (isPending) {
    return <LoadingState label="Loading lead sources..." />;
  }

  if (isError) {
    const parsed = parseApiError(error);
    return <ErrorState message={parsed.message} requestId={parsed.requestId} onRetry={() => void refetch()} />;
  }

  const sources = data?.items ?? [];
  const submitting = createMutation.isPending || updateMutation.isPending;

  return (
    <div className="space-y-6">
      {canManage ? (
        <div className="flex justify-end">
          <Button type="button" className="min-h-11" disabled={isReadOnly} onClick={openCreateSheet}>
            <Plus className="h-4 w-4" aria-hidden="true" />
            <span>Add lead source</span>
          </Button>
        </div>
      ) : null}

      {sources.length === 0 ? (
        <EmptyState
          title="No lead sources yet"
          message="Add a lead source to track where your leads arrive from."
          actionLabel={canManage && !isReadOnly ? "Add lead source" : undefined}
          onAction={canManage && !isReadOnly ? openCreateSheet : undefined}
        />
      ) : (
        <Card>
          <CardHeader>
            <CardTitle>Lead sources ({sources.length})</CardTitle>
            <CardDescription>Inactive sources stay on existing leads but are hidden from new entries.</CardDescription>
          </CardHeader>
          <CardContent className="divide-y divide-border p-0">
            {sources.map((source) => (
              <div
                key={source.id}
                className="flex flex-col gap-3 px-5 py-4 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-medium text-ink">{source.name}</span>
                    <Badge variant="outline">{SOURCE_TYPE_LABELS[source.type]}</Badge>
                    <Badge variant={source.status === "active" ? "default" : "secondary"}>
                      {source.status === "active" ? "Active" : "Inactive"}
                    </Badge>
                  </div>
                  <p className="text-xs text-ink-muted">Auto-assign: {AUTO_ASSIGN_LABELS[source.autoAssignMode]}</p>
                </div>

                {canManage ? (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="min-h-11 self-start sm:self-center"
                    disabled={isReadOnly}
                    onClick={() => openEditSheet(source)}
                  >
                    <Pencil className="h-4 w-4" aria-hidden="true" />
                    <span>Edit</span>
                  </Button>
                ) : null}
              </div>
            ))}
          </CardContent>
        </Card>
      )}

      <Sheet open={sheetOpen} onOpenChange={setSheetOpen}>
        <SheetContent side="right">
          <SheetHeader>
            <SheetTitle>{editingSource ? "Edit lead source" : "Add lead source"}</SheetTitle>
            <SheetDescription>
              {editingSource
                ? "Update source name, channel type, or active status."
                : "Create a new source for manual or incoming leads."}
            </SheetDescription>
          </SheetHeader>

          <Form {...form}>
            <form onSubmit={form.handleSubmit(onSubmit)} noValidate className="space-y-4">
              {sheetError ? (
                <div
                  role="alert"
                  className="rounded-md border border-danger/30 bg-danger/10 px-3 py-2 text-sm text-danger"
                >
                  {sheetError}
                </div>
              ) : null}

              <FormField
                control={form.control}
                name="name"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Name</FormLabel>
                    <FormControl>
                      <Input
                        placeholder="e.g. Landing page"
                        className="min-h-11"
                        disabled={isReadOnly || submitting}
                        {...field}
                        onChange={(e) => {
                          field.onChange(e);
                          if (!editingSource) {
                            setIdempotencyKey(crypto.randomUUID());
                          }
                        }}
                      />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />

              <FormField
                control={form.control}
                name="type"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Type</FormLabel>
                    <FormControl>
                      <Select
                        disabled={isReadOnly || submitting}
                        {...field}
                        onChange={(e) => {
                          field.onChange(e);
                          if (!editingSource) {
                            setIdempotencyKey(crypto.randomUUID());
                          }
                        }}
                      >
                        {SOURCE_TYPE_OPTIONS.map((opt) => (
                          <option key={opt.value} value={opt.value}>
                            {opt.label}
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
                name="status"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Status</FormLabel>
                    <FormControl>
                      <Select disabled={isReadOnly || submitting} {...field}>
                        <option value="active">Active</option>
                        <option value="inactive">Inactive</option>
                      </Select>
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />

              <FormField
                control={form.control}
                name="autoAssignMode"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Auto-assign</FormLabel>
                    {editingSource && editingSource.autoAssignMode !== "none" ? (
                      <div className="space-y-2">
                        <p className="rounded-md border border-border bg-surface-muted px-3 py-2 text-sm text-ink">
                          Current: {AUTO_ASSIGN_LABELS[editingSource.autoAssignMode]}
                        </p>
                        <FormControl>
                          <Select disabled={isReadOnly || submitting} {...field}>
                            <option value={editingSource.autoAssignMode}>
                              Keep current ({AUTO_ASSIGN_LABELS[editingSource.autoAssignMode]})
                            </option>
                            <option value="none">No automatic assignment</option>
                          </Select>
                        </FormControl>
                        <p className="text-xs text-ink-muted">Team and member pickers arrive in a later update.</p>
                      </div>
                    ) : (
                      <div className="space-y-1.5">
                        <FormControl>
                          <Select disabled={isReadOnly || submitting} {...field}>
                            <option value="none">No automatic assignment</option>
                          </Select>
                        </FormControl>
                        <p className="text-xs text-ink-muted">Team and member pickers arrive in a later update.</p>
                      </div>
                    )}
                    <FormMessage />
                  </FormItem>
                )}
              />

              <div className="flex justify-end gap-2 pt-2">
                <Button type="button" variant="outline" className="min-h-11" onClick={() => setSheetOpen(false)}>
                  Cancel
                </Button>
                <Button type="submit" className="min-h-11" disabled={isReadOnly || submitting}>
                  {submitting ? "Saving…" : editingSource ? "Save changes" : "Add source"}
                </Button>
              </div>
            </form>
          </Form>
        </SheetContent>
      </Sheet>
    </div>
  );
}
