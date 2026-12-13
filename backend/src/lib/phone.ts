/**
 * Phase 0 phone helpers (full libphonenumber-js parsing lands in Phase 2).
 */
export function maskPhone(phone: string | null | undefined): string | null {
  if (!phone) return null;
  const trimmed = phone.trim();
  if (trimmed.length <= 4) return "****";
  return `${"*".repeat(Math.max(2, trimmed.length - 4))}${trimmed.slice(-4)}`;
}

export function stripPhoneFormatting(raw: string): string {
  return raw.replace(/[\s\-().]/g, "");
}
