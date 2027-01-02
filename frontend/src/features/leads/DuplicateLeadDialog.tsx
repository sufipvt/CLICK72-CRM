import { Link, useParams } from "react-router";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useCan } from "@/features/auth/use-can";
import { LeadStatusBadge } from "@/features/leads/LeadStatusBadge";
import type { DuplicateLeadSummary } from "@/features/leads/leads-api";

interface DuplicateLeadDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  existing?: DuplicateLeadSummary;
  message: string;
  isSubmitting: boolean;
  onAddAnyway: () => void;
}

export function DuplicateLeadDialog({
  open,
  onOpenChange,
  existing,
  message,
  isSubmitting,
  onAddAnyway,
}: DuplicateLeadDialogProps) {
  const { tenantId = "" } = useParams();
  const canCreateDespiteDuplicate = useCan("lead.create_despite_duplicate");

  if (!existing) {
    return (
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Duplicate phone number</DialogTitle>
            <DialogDescription>{message}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button type="button" onClick={() => onOpenChange(false)} className="min-h-11">
              OK
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    );
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>This number is already a lead</DialogTitle>
          <DialogDescription>Review the existing lead before deciding whether to add another copy.</DialogDescription>
        </DialogHeader>

        <div className="space-y-3 rounded-lg border border-border bg-surface-muted p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-mono text-xs font-medium text-ink-muted">{existing.displayNumber}</span>
            <LeadStatusBadge status={existing.status} />
          </div>
          <p className="text-base font-semibold text-ink">{existing.customerName}</p>
          <p className="text-sm text-ink-muted">
            {existing.assigneeName ? `Assigned to ${existing.assigneeName}` : "Unassigned"}
          </p>
        </div>

        <DialogFooter className="flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <Button
            type="button"
            variant="outline"
            onClick={() => onOpenChange(false)}
            disabled={isSubmitting}
            className="min-h-11"
          >
            Cancel
          </Button>
          <Button variant="outline" asChild className="min-h-11">
            <Link to={`/t/${tenantId}/leads/${existing.id}`}>Open existing lead</Link>
          </Button>
          {canCreateDespiteDuplicate ? (
            <Button type="button" onClick={onAddAnyway} disabled={isSubmitting} className="min-h-11">
              {isSubmitting ? "Saving…" : "Add anyway"}
            </Button>
          ) : null}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
