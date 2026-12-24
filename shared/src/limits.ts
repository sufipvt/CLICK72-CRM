export const PAGINATION_DEFAULT_LIMIT = 25;
export const PAGINATION_MAX_LIMIT = 100;

export const BULK_ASSIGN_MAX_LEADS = 200;

export const EXPORT_SYNC_MAX_ROWS = 5_000;
export const EXPORT_ASYNC_MAX_ROWS = 50_000;

export const LOGO_MAX_BYTES = 1_048_576;
export const LOGO_MAX_DIMENSION = 2000;

export const JSON_BODY_MAX_BYTES = 102_400;
export const WEBHOOK_BODY_MAX_BYTES_DEFAULT = 65_536;
export const WEBHOOK_BODY_MAX_BYTES_LARGE = 262_144;

export const IDEMPOTENCY_KEY_MIN_LEN = 8;
export const IDEMPOTENCY_KEY_MAX_LEN = 100;
export const IDEMPOTENCY_KEY_PATTERN = /^[A-Za-z0-9_-]{8,100}$/;

export const DEFAULT_REMINDER_OFFSET_MIN = 60;

/** Invitation links work once, for this many days (docs/01 §5.12). */
export const INVITE_TTL_DAYS = 7;
