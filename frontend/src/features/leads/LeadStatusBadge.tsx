import { CheckCircle2, CircleDot, Clock, XCircle } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import type { LeadStatus } from "@/features/leads/leads-api";
import { cn } from "@/lib/utils";

const STATUS_META: Record<
  LeadStatus,
  {
    label: string;
    icon: typeof CircleDot;
    className: string;
  }
> = {
  new: {
    label: "New",
    icon: CircleDot,
    className: "border-brand-500/30 bg-brand-50 text-brand-600",
  },
  pending: {
    label: "Pending",
    icon: Clock,
    className: "border-warning/30 bg-warning/10 text-warning",
  },
  won: {
    label: "Won",
    icon: CheckCircle2,
    className: "border-success/30 bg-success/10 text-success",
  },
  lost: {
    label: "Lost",
    icon: XCircle,
    className: "border-danger/30 bg-danger/10 text-danger",
  },
};

export function LeadStatusBadge({ status, className }: { status: LeadStatus; className?: string }) {
  const meta = STATUS_META[status];
  const Icon = meta.icon;

  return (
    <Badge variant="outline" className={cn("gap-1.5 font-medium", meta.className, className)}>
      <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      <span>{meta.label}</span>
    </Badge>
  );
}
