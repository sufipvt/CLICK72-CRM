export const TENANT_STATUSES = ["trial", "active", "past_due", "read_only", "suspended", "closed"] as const;
export type TenantStatus = (typeof TENANT_STATUSES)[number];

export const USER_STATUSES = ["active", "locked", "disabled"] as const;
export type UserStatus = (typeof USER_STATUSES)[number];

export const TENANT_USER_STATUSES = ["invited", "active", "deactivated"] as const;
export type TenantUserStatus = (typeof TENANT_USER_STATUSES)[number];

export const SYSTEM_ROLE_KEYS = ["owner", "manager", "salesperson"] as const;
export type SystemRoleKey = (typeof SYSTEM_ROLE_KEYS)[number];

export const LEAD_STATUSES = ["new", "pending", "won", "lost"] as const;
export type LeadStatus = (typeof LEAD_STATUSES)[number];

export const CALL_OUTCOMES = [
  "connected",
  "not_answered",
  "busy",
  "switched_off",
  "invalid_number",
  "call_back_requested",
  "not_interested",
  "other",
] as const;
export type CallOutcome = (typeof CALL_OUTCOMES)[number];

export const ACTIVITY_TYPES = [
  "created",
  "call",
  "remark",
  "status_change",
  "assignment",
  "followup_scheduled",
  "followup_completed",
  "followup_rescheduled",
  "followup_cancelled",
  "repeat_enquiry",
  "field_update",
  "archived",
  "restored",
  "merged",
] as const;
export type ActivityType = (typeof ACTIVITY_TYPES)[number];

export const FOLLOW_UP_TYPES = ["call", "meeting", "whatsapp", "email", "other"] as const;
export type FollowUpType = (typeof FOLLOW_UP_TYPES)[number];

export const FOLLOW_UP_STATUSES = ["scheduled", "reminder_sent", "completed", "rescheduled", "cancelled"] as const;
export type FollowUpStatus = (typeof FOLLOW_UP_STATUSES)[number];

export const LEAD_SOURCE_TYPES = ["manual", "website", "google_ads", "meta", "zapier", "import", "other"] as const;
export type LeadSourceType = (typeof LEAD_SOURCE_TYPES)[number];

export const LEAD_SOURCE_STATUSES = ["active", "inactive"] as const;
export type LeadSourceStatus = (typeof LEAD_SOURCE_STATUSES)[number];

export const AUTO_ASSIGN_MODES = ["none", "round_robin", "fixed_user"] as const;
export type AutoAssignMode = (typeof AUTO_ASSIGN_MODES)[number];

export const INTEGRATION_PROVIDERS = ["website", "google_ads", "meta", "zapier"] as const;
export type IntegrationProvider = (typeof INTEGRATION_PROVIDERS)[number];

export const PLATFORM_ADMIN_ROLES = ["superadmin", "support", "billing_ops"] as const;
export type PlatformAdminRole = (typeof PLATFORM_ADMIN_ROLES)[number];
