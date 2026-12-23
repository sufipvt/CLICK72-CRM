import { zodResolver } from "@hookform/resolvers/zod";
import { ArrowDown, ArrowUp, Check, Lock, Pencil, Plus, X } from "lucide-react";
import { useMemo, useState } from "react";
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
import { Switch } from "@/components/ui/switch";
import { showToast } from "@/components/ui/toast";
import { useCan } from "@/features/auth/use-can";
import {
  type LostReason,
  useCreateLostReason,
  useLostReasons,
  useReadOnly,
  useUpdateLostReason,
} from "@/features/tenant/tenant-api";
import { ApiHttpError, parseApiError } from "@/lib/api-error";
import { useDocumentTitle } from "@/lib/use-document-title";

const createReasonSchema = z.object({
  label: z.string().trim().min(1, "Enter a name for the reason.").max(80, "Use at most 80 characters."),
  requiresNote: z.boolean(),
});

type CreateReasonValues = z.infer<typeof createReasonSchema>;

export function LostReasonsPage() {
  useDocumentTitle("Settings · Lost reasons");

  const { tenantId = "" } = useParams();
  const canManage = useCan("settings.manage");
  const isReadOnly = useReadOnly();

  const { data, isPending, isError, error, refetch } = useLostReasons(tenantId);
  const createMutation = useCreateLostReason(tenantId);
  const updateMutation = useUpdateLostReason(tenantId);

  const [idempotencyKey, setIdempotencyKey] = useState(() => crypto.randomUUID());
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingLabel, setEditingLabel] = useState("");
  const [editingError, setEditingError] = useState<string | null>(null);
  const [movingPair, setMovingPair] = useState(false);
  const [togglingId, setTogglingId] = useState<string | null>(null);

  const form = useForm<CreateReasonValues>({
    resolver: zodResolver(createReasonSchema),
    defaultValues: {
      label: "",
      requiresNote: false,
    },
  });

  const sortedReasons = useMemo(() => {
    const items = data?.items ?? [];
    return [...items].sort((a, b) => a.sortOrder - b.sortOrder);
  }, [data?.items]);

  async function onCreateSubmit(values: CreateReasonValues) {
    try {
      await createMutation.mutateAsync({
        body: {
          label: values.label,
          requiresNote: values.requiresNote,
        },
        idempotencyKey,
      });
      form.reset({ label: "", requiresNote: false });
      setIdempotencyKey(crypto.randomUUID());
      showToast({ message: "Lost reason added.", variant: "success" });
    } catch (err) {
      if (err instanceof ApiHttpError) {
        if (err.status === 403 && err.parsed.code === "TENANT_READ_ONLY") {
          return;
        }
        if (err.status === 409) {
          form.setError("label", { message: err.parsed.message });
          return;
        }
        if (err.status === 422 && err.parsed.fields.label) {
          form.setError("label", { message: err.parsed.fields.label });
          return;
        }
        showToast({ message: err.parsed.message, variant: "error" });
        return;
      }
      showToast({ message: "Something went wrong. Please try again.", variant: "error" });
    }
  }

  function startRename(reason: LostReason) {
    setEditingId(reason.id);
    setEditingLabel(reason.label);
    setEditingError(null);
  }

  function cancelRename() {
    setEditingId(null);
    setEditingLabel("");
    setEditingError(null);
  }

  async function saveRename(reason: LostReason) {
    const trimmed = editingLabel.trim();
    if (!trimmed) {
      setEditingError("Enter a name for the reason.");
      return;
    }
    if (trimmed.length > 80) {
      setEditingError("Use at most 80 characters.");
      return;
    }
    if (trimmed === reason.label) {
      cancelRename();
      return;
    }

    setEditingError(null);
    try {
      await updateMutation.mutateAsync({
        id: reason.id,
        body: { label: trimmed },
      });
      cancelRename();
      showToast({ message: "Lost reason renamed.", variant: "success" });
    } catch (err) {
      if (err instanceof ApiHttpError) {
        if (err.status === 403 && err.parsed.code === "TENANT_READ_ONLY") {
          return;
        }
        if (err.status === 409) {
          setEditingError(err.parsed.message);
          return;
        }
        if (err.status === 422 && err.parsed.fields.label) {
          setEditingError(err.parsed.fields.label);
          return;
        }
        setEditingError(err.parsed.message);
        return;
      }
      setEditingError("Something went wrong. Please try again.");
    }
  }

  async function handleToggleActive(reason: LostReason, nextActive: boolean) {
    setTogglingId(reason.id);
    try {
      await updateMutation.mutateAsync({
        id: reason.id,
        body: { isActive: nextActive },
      });
    } catch (err) {
      if (err instanceof ApiHttpError && !(err.status === 403 && err.parsed.code === "TENANT_READ_ONLY")) {
        showToast({ message: err.parsed.message, variant: "error" });
      }
    } finally {
      setTogglingId(null);
    }
  }

  async function handleToggleRequiresNote(reason: LostReason, nextRequiresNote: boolean) {
    setTogglingId(reason.id);
    try {
      await updateMutation.mutateAsync({
        id: reason.id,
        body: { requiresNote: nextRequiresNote },
      });
    } catch (err) {
      if (err instanceof ApiHttpError && !(err.status === 403 && err.parsed.code === "TENANT_READ_ONLY")) {
        showToast({ message: err.parsed.message, variant: "error" });
      }
    } finally {
      setTogglingId(null);
    }
  }

  async function handleMove(index: number, direction: -1 | 1) {
    const targetIndex = index + direction;
    const current = sortedReasons[index];
    const adjacent = sortedReasons[targetIndex];
    if (!current || !adjacent) return;

    const nextCurrentOrder = current.sortOrder === adjacent.sortOrder ? targetIndex : adjacent.sortOrder;
    const nextAdjacentOrder = current.sortOrder === adjacent.sortOrder ? index : current.sortOrder;

    setMovingPair(true);
    try {
      await Promise.all([
        updateMutation.mutateAsync({ id: current.id, body: { sortOrder: nextCurrentOrder } }),
        updateMutation.mutateAsync({ id: adjacent.id, body: { sortOrder: nextAdjacentOrder } }),
      ]);
    } catch (err) {
      if (err instanceof ApiHttpError && !(err.status === 403 && err.parsed.code === "TENANT_READ_ONLY")) {
        showToast({ message: err.parsed.message, variant: "error" });
      }
    } finally {
      setMovingPair(false);
    }
  }

  if (isPending) {
    return <LoadingState label="Loading lost reasons..." />;
  }

  if (isError) {
    const parsed = parseApiError(error);
    return <ErrorState message={parsed.message} requestId={parsed.requestId} onRetry={() => void refetch()} />;
  }

  return (
    <div className="space-y-6">
      {canManage ? (
        <Card>
          <CardHeader>
            <CardTitle>Add lost reason</CardTitle>
            <CardDescription>New reasons appear at the bottom of the list when marking a lead as Lost.</CardDescription>
          </CardHeader>
          <CardContent>
            <Form {...form}>
              <form onSubmit={form.handleSubmit(onCreateSubmit)} noValidate className="space-y-4">
                <div className="flex flex-col gap-4 sm:flex-row sm:items-start">
                  <FormField
                    control={form.control}
                    name="label"
                    render={({ field }) => (
                      <FormItem className="flex-1">
                        <FormLabel>Reason name</FormLabel>
                        <FormControl>
                          <Input
                            placeholder="e.g. Out of service area"
                            className="min-h-11"
                            disabled={isReadOnly || createMutation.isPending}
                            {...field}
                            onChange={(e) => {
                              field.onChange(e);
                              setIdempotencyKey(crypto.randomUUID());
                            }}
                          />
                        </FormControl>
                        <FormMessage />
                      </FormItem>
                    )}
                  />

                  <FormField
                    control={form.control}
                    name="requiresNote"
                    render={({ field }) => (
                      <FormItem className="flex min-h-11 items-center gap-3 space-y-0 sm:mt-6 rounded-md border border-border px-3 py-2">
                        <FormControl>
                          <Switch
                            checked={field.value}
                            onCheckedChange={(checked) => {
                              field.onChange(checked);
                              setIdempotencyKey(crypto.randomUUID());
                            }}
                            disabled={isReadOnly || createMutation.isPending}
                          />
                        </FormControl>
                        <FormLabel className="cursor-pointer font-normal">Needs a note</FormLabel>
                      </FormItem>
                    )}
                  />

                  <Button type="submit" className="min-h-11 sm:mt-6" disabled={isReadOnly || createMutation.isPending}>
                    <Plus className="h-4 w-4" aria-hidden="true" />
                    <span>{createMutation.isPending ? "Adding…" : "Add"}</span>
                  </Button>
                </div>
              </form>
            </Form>
          </CardContent>
        </Card>
      ) : null}

      {sortedReasons.length === 0 ? (
        <EmptyState title="No lost reasons yet" message="Add reasons to track why leads did not convert." />
      ) : (
        <Card>
          <CardHeader>
            <CardTitle>Lost reasons ({sortedReasons.length})</CardTitle>
            <CardDescription>
              Inactive reasons remain on historical leads but are hidden from new Lost selections.
            </CardDescription>
          </CardHeader>
          <CardContent className="divide-y divide-border p-0">
            {sortedReasons.map((reason, index) => {
              const isEditing = editingId === reason.id;
              const isSystem = reason.isSystemKey !== null;
              const rowBusy = togglingId === reason.id || movingPair;

              return (
                <div
                  key={reason.id}
                  className="flex flex-col gap-3 px-5 py-4 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="min-w-0 flex-1 space-y-1.5">
                    {isEditing ? (
                      <div className="space-y-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <Input
                            aria-label={`Rename ${reason.label}`}
                            aria-invalid={Boolean(editingError)}
                            aria-describedby={editingError ? `rename-error-${reason.id}` : undefined}
                            value={editingLabel}
                            onChange={(e) => setEditingLabel(e.target.value)}
                            disabled={isReadOnly || updateMutation.isPending}
                            className="min-h-11 max-w-xs"
                            autoFocus
                          />
                          <Button
                            type="button"
                            size="sm"
                            className="min-h-11"
                            disabled={isReadOnly || updateMutation.isPending}
                            onClick={() => void saveRename(reason)}
                          >
                            <Check className="h-4 w-4" aria-hidden="true" />
                            <span>Save</span>
                          </Button>
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            className="min-h-11"
                            disabled={updateMutation.isPending}
                            onClick={cancelRename}
                          >
                            <X className="h-4 w-4" aria-hidden="true" />
                            <span>Cancel</span>
                          </Button>
                        </div>
                        {editingError ? (
                          <p id={`rename-error-${reason.id}`} role="alert" className="text-sm font-medium text-danger">
                            {editingError}
                          </p>
                        ) : null}
                      </div>
                    ) : (
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-medium text-ink">{reason.label}</span>
                        {reason.requiresNote ? <Badge variant="secondary">Needs a note</Badge> : null}
                        {!reason.isActive ? <Badge variant="outline">Inactive</Badge> : null}
                        {isSystem ? (
                          <span className="inline-flex items-center gap-1 text-xs text-ink-muted">
                            <Lock className="h-3.5 w-3.5" aria-hidden="true" />
                            Used for the conversion rate
                          </span>
                        ) : null}
                      </div>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-3">
                    {canManage && !isEditing ? (
                      <>
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          className="min-h-11"
                          disabled={isReadOnly}
                          onClick={() => startRename(reason)}
                        >
                          <Pencil className="h-4 w-4" aria-hidden="true" />
                          <span>Rename</span>
                        </Button>

                        <div className="flex items-center gap-1">
                          <Button
                            type="button"
                            variant="outline"
                            size="icon"
                            aria-label={`Move ${reason.label} up`}
                            disabled={isReadOnly || movingPair || index === 0}
                            onClick={() => void handleMove(index, -1)}
                          >
                            <ArrowUp className="h-4 w-4" aria-hidden="true" />
                          </Button>
                          <Button
                            type="button"
                            variant="outline"
                            size="icon"
                            aria-label={`Move ${reason.label} down`}
                            disabled={isReadOnly || movingPair || index === sortedReasons.length - 1}
                            onClick={() => void handleMove(index, 1)}
                          >
                            <ArrowDown className="h-4 w-4" aria-hidden="true" />
                          </Button>
                        </div>

                        <div className="flex min-h-11 items-center gap-2">
                          <Switch
                            id={`note-${reason.id}`}
                            aria-label={`${reason.label} needs a note`}
                            checked={reason.requiresNote}
                            disabled={isReadOnly || rowBusy}
                            onCheckedChange={(checked) => void handleToggleRequiresNote(reason, checked)}
                          />
                          <label htmlFor={`note-${reason.id}`} className="text-xs text-ink-muted cursor-pointer">
                            Note
                          </label>
                        </div>

                        <div className="flex min-h-11 items-center gap-2">
                          <Switch
                            id={`active-${reason.id}`}
                            aria-label={`${reason.label} active`}
                            checked={reason.isActive}
                            disabled={isReadOnly || isSystem || rowBusy}
                            onCheckedChange={(checked) => void handleToggleActive(reason, checked)}
                          />
                          <label htmlFor={`active-${reason.id}`} className="text-xs text-ink-muted cursor-pointer">
                            Active
                          </label>
                        </div>
                      </>
                    ) : !canManage ? (
                      <Badge variant={reason.isActive ? "default" : "secondary"}>
                        {reason.isActive ? "Active" : "Inactive"}
                      </Badge>
                    ) : null}
                  </div>
                </div>
              );
            })}
          </CardContent>
        </Card>
      )}
    </div>
  );
}
