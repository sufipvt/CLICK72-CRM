import type { LeadSourceType } from "./enums";

// What every new business starts with (docs/01 §5.2, §5.12). Registration (Phase 1) and the dev seed
// both use these lists, so a seeded business looks exactly like a registered one (D-023).

export interface DefaultLeadSource {
  name: string;
  type: LeadSourceType;
}

export const DEFAULT_LEAD_SOURCES: readonly DefaultLeadSource[] = [
  { name: "Manual", type: "manual" },
  { name: "Website", type: "website" },
];

export interface DefaultLostReason {
  label: string;
  requiresNote: boolean;
  /** Set on the two reasons the conversion-rate formula leaves out (docs/01 §6, docs/03 §3.3). */
  isSystemKey: "duplicate" | "invalid_enquiry" | null;
}

/** Array order is the display order (`sort_order`). */
export const DEFAULT_LOST_REASONS: readonly DefaultLostReason[] = [
  { label: "Not interested", requiresNote: false, isSystemKey: null },
  { label: "Budget issue", requiresNote: false, isSystemKey: null },
  { label: "Purchased elsewhere", requiresNote: false, isSystemKey: null },
  { label: "Invalid enquiry", requiresNote: false, isSystemKey: "invalid_enquiry" },
  { label: "Unreachable", requiresNote: false, isSystemKey: null },
  { label: "Service unavailable", requiresNote: false, isSystemKey: null },
  { label: "Duplicate", requiresNote: false, isSystemKey: "duplicate" },
  { label: "Other", requiresNote: true, isSystemKey: null },
];
