import { zodResolver } from "@hookform/resolvers/zod";
import { useEffect, useState } from "react";
import { useForm } from "react-hook-form";
import { z } from "zod";
import { ErrorState } from "@/components/states/ErrorState";
import { LoadingState } from "@/components/states/LoadingState";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Form, FormControl, FormField, FormItem, FormLabel, FormMessage } from "@/components/ui/form";
import { Input } from "@/components/ui/input";
import { showToast } from "@/components/ui/toast";
import {
  type Team,
  useActiveMembers,
  useCreateTeam,
  useReplaceTeamMembers,
  useTeamMembers,
} from "@/features/team/team-api";
import { useReadOnly } from "@/features/tenant/tenant-api";
import { ApiHttpError, parseApiError } from "@/lib/api-error";

const teamSchema = z.object({
  name: z.string().trim().min(1, "Enter a team name.").max(80, "Use at most 80 characters."),
});

type TeamFormValues = z.infer<typeof teamSchema>;

interface NewTeamDialogProps {
  tenantId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export function NewTeamDialog({ tenantId, open, onOpenChange }: NewTeamDialogProps) {
  const isReadOnly = useReadOnly();
  const createTeamMutation = useCreateTeam(tenantId);
  const [idempotencyKey, setIdempotencyKey] = useState(() => crypto.randomUUID());
  const [dialogError, setDialogError] = useState<string | null>(null);

  const form = useForm<TeamFormValues>({
    resolver: zodResolver(teamSchema),
    defaultValues: { name: "" },
  });

  useEffect(() => {
    if (open) {
      setDialogError(null);
      setIdempotencyKey(crypto.randomUUID());
      form.reset({ name: "" });
    }
  }, [form, open]);

  async function onSubmit(values: TeamFormValues) {
    setDialogError(null);

    try {
      await createTeamMutation.mutateAsync({
        body: { name: values.name.trim() },
        idempotencyKey,
      });
      setIdempotencyKey(crypto.randomUUID());
      showToast({ message: "Team created.", variant: "success" });
      onOpenChange(false);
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
          const nameField = err.parsed.fieldList.find((f) => f.path === "name");
          if (nameField) {
            form.setError("name", { message: nameField.message });
            return;
          }
        }
        setDialogError(err.parsed.message);
        return;
      }
      setDialogError("Something went wrong. Please try again.");
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>New team</DialogTitle>
          <DialogDescription>Create a team to group managers and salespeople.</DialogDescription>
        </DialogHeader>

        <Form {...form}>
          <form onSubmit={form.handleSubmit(onSubmit)} noValidate className="space-y-4">
            {dialogError ? (
              <div
                role="alert"
                className="rounded-md border border-danger/30 bg-danger/10 px-3 py-2 text-sm text-danger"
              >
                {dialogError}
              </div>
            ) : null}

            <FormField
              control={form.control}
              name="name"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Team name</FormLabel>
                  <FormControl>
                    <Input
                      placeholder="e.g. North Region Sales"
                      maxLength={80}
                      className="min-h-11"
                      disabled={isReadOnly || createTeamMutation.isPending}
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

            <DialogFooter>
              <Button type="button" variant="outline" className="min-h-11" onClick={() => onOpenChange(false)}>
                Cancel
              </Button>
              <Button type="submit" className="min-h-11" disabled={isReadOnly || createTeamMutation.isPending}>
                {createTeamMutation.isPending ? "Creating…" : "Create team"}
              </Button>
            </DialogFooter>
          </form>
        </Form>
      </DialogContent>
    </Dialog>
  );
}

interface EditTeamMembersDialogProps {
  tenantId: string;
  team: Team | null;
  onOpenChange: (open: boolean) => void;
}

export function EditTeamMembersDialog({ tenantId, team, onOpenChange }: EditTeamMembersDialogProps) {
  const isReadOnly = useReadOnly();
  const open = team !== null;

  const activeMembersQuery = useActiveMembers(tenantId, open);
  const currentTeamMembersQuery = useTeamMembers(tenantId, team?.id ?? "", open);
  const replaceMutation = useReplaceTeamMembers(tenantId);

  const [selections, setSelections] = useState<Record<string, { included: boolean; isManager: boolean }>>({});
  const [initializedForKey, setInitializedForKey] = useState<string>("");
  const [dialogError, setDialogError] = useState<string | null>(null);

  const initKey =
    team && activeMembersQuery.data && currentTeamMembersQuery.data
      ? `${team.id}:${currentTeamMembersQuery.dataUpdatedAt}`
      : "";

  useEffect(() => {
    if (!open) {
      setInitializedForKey("");
      setDialogError(null);
      return;
    }
    if (!team || !activeMembersQuery.data || !currentTeamMembersQuery.data) return;
    if (initializedForKey === initKey) return;

    const currentMap = new Map<string, boolean>();
    for (const member of currentTeamMembersQuery.data) {
      const teamEntry = member.teams.find((t) => t.id === team.id);
      if (teamEntry) {
        currentMap.set(member.membershipId, teamEntry.isManager);
      }
    }

    const next: Record<string, { included: boolean; isManager: boolean }> = {};
    for (const m of activeMembersQuery.data) {
      const manager = currentMap.get(m.membershipId);
      next[m.membershipId] = {
        included: manager !== undefined,
        isManager: Boolean(manager),
      };
    }
    setSelections(next);
    setInitializedForKey(initKey);
    setDialogError(null);
  }, [activeMembersQuery.data, currentTeamMembersQuery.data, initKey, initializedForKey, open, team]);

  function toggleIncluded(membershipId: string) {
    setSelections((prev) => {
      const existing = prev[membershipId] ?? { included: false, isManager: false };
      const included = !existing.included;
      return {
        ...prev,
        [membershipId]: {
          included,
          isManager: included ? existing.isManager : false,
        },
      };
    });
  }

  function toggleManager(membershipId: string) {
    setSelections((prev) => {
      const existing = prev[membershipId] ?? { included: false, isManager: false };
      return {
        ...prev,
        [membershipId]: {
          included: true,
          isManager: !existing.isManager,
        },
      };
    });
  }

  async function handleSave() {
    if (!team) return;
    setDialogError(null);

    const members = Object.entries(selections)
      .filter(([, value]) => value.included)
      .map(([membershipId, value]) => ({
        membershipId,
        isManager: value.isManager,
      }));

    try {
      await replaceMutation.mutateAsync({
        id: team.id,
        body: { members },
      });
      showToast({ message: `Updated members for ${team.name}.`, variant: "success" });
      onOpenChange(false);
    } catch (err) {
      if (err instanceof ApiHttpError) {
        if (err.status === 403 && err.parsed.code === "TENANT_READ_ONLY") {
          return;
        }
        setDialogError(err.parsed.message);
        return;
      }
      setDialogError("Something went wrong. Please try again.");
    }
  }

  const loading = activeMembersQuery.isPending || currentTeamMembersQuery.isPending;
  const loadError = activeMembersQuery.error ?? currentTeamMembersQuery.error;
  const activeMembers = activeMembersQuery.data ?? [];

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-xl">
        <DialogHeader>
          <DialogTitle>Edit members · {team?.name ?? ""}</DialogTitle>
          <DialogDescription>Select active members for this team and mark any team managers.</DialogDescription>
        </DialogHeader>

        {loading ? (
          <LoadingState label="Loading team members..." />
        ) : loadError ? (
          <ErrorState
            message={parseApiError(loadError).message}
            requestId={parseApiError(loadError).requestId}
            onRetry={() => {
              void activeMembersQuery.refetch();
              void currentTeamMembersQuery.refetch();
            }}
          />
        ) : (
          <div className="space-y-4">
            {dialogError ? (
              <div
                role="alert"
                className="rounded-md border border-danger/30 bg-danger/10 px-3 py-2 text-sm text-danger"
              >
                {dialogError}
              </div>
            ) : null}

            {activeMembers.length === 0 ? (
              <p className="text-sm text-ink-muted">No active members available.</p>
            ) : (
              <div className="max-h-72 space-y-2 overflow-y-auto pr-1">
                {activeMembers.map((member) => {
                  const state = selections[member.membershipId] ?? { included: false, isManager: false };
                  const displayName = member.displayName?.trim() || member.name;
                  return (
                    <div
                      key={member.membershipId}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border px-3 py-2"
                    >
                      <label className="flex min-h-10 min-w-0 flex-1 items-center gap-2.5 cursor-pointer">
                        <input
                          type="checkbox"
                          className="h-4 w-4 rounded border-border accent-brand-500"
                          checked={state.included}
                          disabled={isReadOnly || replaceMutation.isPending}
                          onChange={() => toggleIncluded(member.membershipId)}
                        />
                        <span className="min-w-0">
                          <span className="block truncate text-sm font-medium text-ink">{displayName}</span>
                          <span className="block truncate text-xs text-ink-muted">{member.email}</span>
                        </span>
                      </label>

                      <label className="flex min-h-10 items-center gap-2 text-xs font-medium text-ink-muted cursor-pointer">
                        <input
                          type="checkbox"
                          className="h-4 w-4 rounded border-border accent-brand-500"
                          checked={state.isManager}
                          disabled={isReadOnly || replaceMutation.isPending || !state.included}
                          onChange={() => toggleManager(member.membershipId)}
                        />
                        <span>Manager</span>
                      </label>
                    </div>
                  );
                })}
              </div>
            )}

            <DialogFooter>
              <Button type="button" variant="outline" className="min-h-11" onClick={() => onOpenChange(false)}>
                Cancel
              </Button>
              <Button
                type="button"
                className="min-h-11"
                disabled={isReadOnly || replaceMutation.isPending || loading}
                onClick={handleSave}
              >
                {replaceMutation.isPending ? "Saving…" : "Save members"}
              </Button>
            </DialogFooter>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
