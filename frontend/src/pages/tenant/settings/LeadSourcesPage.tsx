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
import { useActiveMembers, useTeams } from "@/features/team/team-api";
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

const leadSourceSchema = z
  .object({
    name: z.string().trim().min(1, "Enter a name for the source.").max(80, "Use at most 80 characters."),
    type: z.enum(["manual", "website", "google_ads", "meta", "zapier", "import", "other"]),
    status: z.enum(["active", "inactive"]),
    autoAssignMode: z.enum(["none", "round_robin", "fixed_user"]),
    autoAssignTeamId: z.string(),
    autoAssignUserId: z.string(),
  })
  .superRefine((values, ctx) => {
    if (values.autoAssignMode === "round_robin" && !values.autoAssignTeamId) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["autoAssignTeamId"],
        message: "Select a team for round-robin assignment.",
      });
    }
    if (values.autoAssignMode === "fixed_user" && !values.autoAssignUserId) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["autoAssignUserId"],
        message: "Select an active member.",
      });
    }
  });

type LeadSourceFormValues = z.infer<typeof leadSourceSchema>;

export function LeadSourcesPage() {
  useDocumentTitle("Settings · Lead sources");

  const { tenantId = "" } = useParams();
  const canManage = useCan("settings.manage");
  const canViewMembers = useCan("user.view");
  const isReadOnly = useReadOnly();

  const { data, isPending, isError, error, refetch } = useLeadSources(tenantId);
  const teamsQuery = useTeams(tenantId);
  const activeMembersQuery = useActiveMembers(tenantId, canViewMembers);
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
      autoAssignTeamId: "",
      autoAssignUserId: "",
    },
  });

  const watchedAutoAssignMode = form.watch("autoAssignMode");

  function openCreateSheet() {
    setEditingSource(null);
    setSheetError(null);
    setIdempotencyKey(crypto.randomUUID());
    form.reset({
      name: "",
      type: "manual",
      status: "active",
      autoAssignMode: "none",
      autoAssignTeamId: "",
      autoAssignUserId: "",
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
      autoAssignTeamId: source.autoAssignTeamId ?? "",
      autoAssignUserId: source.autoAssignUserId ?? "",
    });
    setSheetOpen(true);
  }

  async function onSubmit(values: LeadSourceFormValues) {
    setSheetError(null);
    const savingExisting = editingSource !== null;
    const autoAssignTeamId = values.autoAssignMode === "round_robin" ? values.autoAssignTeamId || null : null;
    const autoAssignUserId = values.autoAssignMode === "fixed_user" ? values.autoAssignUserId || null : null;

    try {
      if (savingExisting) {
        await updateMutation.mutateAsync({
          id: editingSource.id,
          body: {
            name: values.name,
            type: values.type,
            status: values.status,
            autoAssignMode: values.autoAssignMode,
            autoAssignTeamId,
            autoAssignUserId,
          },
        });
        showToast({ message: "Lead source updated.", variant: "success" });
      } else {
        await createMutation.mutateAsync({
          body: {
            name: values.name,
            type: values.type,
            status: values.status,
            autoAssignMode: values.autoAssignMode,
            autoAssignTeamId,
            autoAssignUserId,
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
            if (
              field.path === "name" ||
              field.path === "type" ||
              field.path === "status" ||
              field.path === "autoAssignMode" ||
              field.path === "autoAssignTeamId" ||
              field.path === "autoAssignUserId"
            ) {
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
  const teams = teamsQuery.data?.items ?? [];
  const activeMembers = activeMembersQuery.data ?? [];
  const teamNameById = new Map(teams.map((t) => [t.id, t.name]));
  const memberNameById = new Map(activeMembers.map((m) => [m.membershipId, m.displayName?.trim() || m.name]));
  const submitting = createMutation.isPending || updateMutation.isPending;

  function formatAutoAssignSummary(source: LeadSource): string {
    if (source.autoAssignMode === "round_robin") {
      const teamName = source.autoAssignTeamId ? teamNameById.get(source.autoAssignTeamId) : undefined;
      return teamName ? `Share between team: ${teamName}` : "Share between a team";
    }
    if (source.autoAssignMode === "fixed_user") {
      const memberName = source.autoAssignUserId ? memberNameById.get(source.autoAssignUserId) : undefined;
      return memberName ? `Always assign to: ${memberName}` : "Always the same person";
    }
    return "No automatic assignment";
  }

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
                  <p className="text-xs text-ink-muted">Auto-assign: {formatAutoAssignSummary(source)}</p>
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
                ? "Update source name, channel type, status, or automatic lead assignment."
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
                    <FormControl>
                      <Select
                        disabled={isReadOnly || submitting}
                        {...field}
                        onChange={(e) => {
                          field.onChange(e);
                          form.clearErrors(["autoAssignTeamId", "autoAssignUserId"]);
                          if (!editingSource) {
                            setIdempotencyKey(crypto.randomUUID());
                          }
                        }}
                      >
                        <option value="none">No automatic assignment</option>
                        <option value="round_robin">Share between a team</option>
                        <option value="fixed_user">Always the same person</option>
                      </Select>
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />

              {watchedAutoAssignMode === "round_robin" ? (
                <FormField
                  control={form.control}
                  name="autoAssignTeamId"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>Team</FormLabel>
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
                          <option value="">Select a team…</option>
                          {teams.map((team) => (
                            <option key={team.id} value={team.id}>
                              {team.name}
                            </option>
                          ))}
                        </Select>
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />
              ) : null}

              {watchedAutoAssignMode === "fixed_user" ? (
                <FormField
                  control={form.control}
                  name="autoAssignUserId"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>Assignee</FormLabel>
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
                          <option value="">Select a member…</option>
                          {activeMembers.map((member) => (
                            <option key={member.membershipId} value={member.membershipId}>
                              {member.displayName?.trim() || member.name} ({member.role})
                            </option>
                          ))}
                        </Select>
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />
              ) : null}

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
