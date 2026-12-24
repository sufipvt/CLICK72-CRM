import { zodResolver } from "@hookform/resolvers/zod";
import { useEffect, useState } from "react";
import { useForm } from "react-hook-form";
import { useParams } from "react-router";
import { z } from "zod";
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
import { Select } from "@/components/ui/select";
import { showToast } from "@/components/ui/toast";
import { formatRetryWait, useCountdown } from "@/features/auth/account-ui";
import { useInviteMember, useTeams } from "@/features/team/team-api";
import { useReadOnly } from "@/features/tenant/tenant-api";
import { ApiHttpError } from "@/lib/api-error";

const inviteSchema = z.object({
  email: z
    .string()
    .trim()
    .min(1, "Enter an email address.")
    .max(254, "Use at most 254 characters.")
    .email("Enter a valid email address."),
  roleKey: z.enum(["manager", "salesperson"]),
  teamId: z.string(),
});

type InviteFormValues = z.infer<typeof inviteSchema>;

interface InviteDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export function InviteDialog({ open, onOpenChange }: InviteDialogProps) {
  const { tenantId = "" } = useParams();
  const isReadOnly = useReadOnly();
  const teamsQuery = useTeams(tenantId, open);
  const inviteMutation = useInviteMember(tenantId);

  const [idempotencyKey, setIdempotencyKey] = useState(() => crypto.randomUUID());
  const [dialogError, setDialogError] = useState<{
    message: string;
    requestId?: string;
    rateLimited?: boolean;
  } | null>(null);
  const [retryRemainingSeconds, setRetryRemainingSeconds] = useCountdown(0);

  const form = useForm<InviteFormValues>({
    resolver: zodResolver(inviteSchema),
    defaultValues: {
      email: "",
      roleKey: "salesperson",
      teamId: "",
    },
  });

  useEffect(() => {
    if (open) {
      setDialogError(null);
      setIdempotencyKey(crypto.randomUUID());
      form.reset({
        email: "",
        roleKey: "salesperson",
        teamId: "",
      });
    }
  }, [form, open]);

  const isRateLimited = retryRemainingSeconds > 0;

  async function onSubmit(values: InviteFormValues) {
    setDialogError(null);
    const trimmedEmail = values.email.trim();

    try {
      await inviteMutation.mutateAsync({
        body: {
          email: trimmedEmail,
          roleKey: values.roleKey,
          ...(values.teamId ? { teamId: values.teamId } : {}),
        },
        idempotencyKey,
      });

      setIdempotencyKey(crypto.randomUUID());
      showToast({ message: `Invitation sent to ${trimmedEmail}.`, variant: "success" });
      onOpenChange(false);
    } catch (err) {
      if (err instanceof ApiHttpError) {
        const { status, parsed } = err;
        if (status === 403 && parsed.code === "TENANT_READ_ONLY") {
          return;
        }
        if (status === 429 && parsed.code === "RATE_LIMITED") {
          setRetryRemainingSeconds(parsed.retryAfterSeconds ?? 60);
          setDialogError({ message: parsed.message, rateLimited: true });
          return;
        }
        if (status === 409) {
          form.setError("email", { message: parsed.message });
          return;
        }
        if (status === 422 && parsed.fieldList.length > 0) {
          let unmapped = false;
          for (const field of parsed.fieldList) {
            if (field.path === "email" || field.path === "roleKey" || field.path === "teamId") {
              form.setError(field.path, { message: field.message });
            } else {
              unmapped = true;
            }
          }
          if (unmapped) {
            setDialogError({ message: parsed.message, requestId: parsed.requestId });
          }
          return;
        }
        setDialogError({ message: parsed.message, requestId: parsed.requestId });
        return;
      }
      setDialogError({ message: "Something went wrong. Please try again." });
    }
  }

  const teams = teamsQuery.data?.items ?? [];

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Invite teammate</DialogTitle>
          <DialogDescription>Send a 7-day invitation link by email to join this business.</DialogDescription>
        </DialogHeader>

        <Form {...form}>
          <form onSubmit={form.handleSubmit(onSubmit)} noValidate className="space-y-4">
            {dialogError ? (
              <div
                role="alert"
                className="rounded-md border border-danger/30 bg-danger/10 px-3 py-2.5 text-sm text-danger"
              >
                <p className="font-medium">{dialogError.message}</p>
                {dialogError.rateLimited && isRateLimited ? (
                  <p className="mt-1">{formatRetryWait(retryRemainingSeconds)}</p>
                ) : null}
                {dialogError.requestId ? (
                  <p className="mt-1 text-xs text-ink-muted">Request ID: {dialogError.requestId}</p>
                ) : null}
              </div>
            ) : null}

            <FormField
              control={form.control}
              name="email"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Email</FormLabel>
                  <FormControl>
                    <Input
                      type="email"
                      autoComplete="email"
                      placeholder="teammate@company.com"
                      maxLength={254}
                      className="min-h-11"
                      disabled={isReadOnly || inviteMutation.isPending}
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
              name="roleKey"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Role</FormLabel>
                  <FormControl>
                    <Select
                      disabled={isReadOnly || inviteMutation.isPending}
                      {...field}
                      onChange={(e) => {
                        field.onChange(e);
                        setIdempotencyKey(crypto.randomUUID());
                      }}
                    >
                      <option value="salesperson">Salesperson</option>
                      <option value="manager">Manager</option>
                    </Select>
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />

            <FormField
              control={form.control}
              name="teamId"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Team (optional)</FormLabel>
                  <FormControl>
                    <Select
                      disabled={isReadOnly || inviteMutation.isPending}
                      {...field}
                      onChange={(e) => {
                        field.onChange(e);
                        setIdempotencyKey(crypto.randomUUID());
                      }}
                    >
                      <option value="">No team yet</option>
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

            <DialogFooter>
              <Button type="button" variant="outline" className="min-h-11" onClick={() => onOpenChange(false)}>
                Cancel
              </Button>
              <Button
                type="submit"
                className="min-h-11"
                disabled={isReadOnly || inviteMutation.isPending || isRateLimited}
              >
                {inviteMutation.isPending
                  ? "Sending…"
                  : isRateLimited
                    ? `Send invitation (${retryRemainingSeconds}s)`
                    : "Send invitation"}
              </Button>
            </DialogFooter>
          </form>
        </Form>
      </DialogContent>
    </Dialog>
  );
}
