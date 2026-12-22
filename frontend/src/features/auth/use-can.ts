import { useParams } from "react-router";
import { type MeMembership, useMe } from "@/features/auth/use-me";

export function useCurrentMembership(): MeMembership | undefined {
  const { tenantId } = useParams();
  const { memberships } = useMe();

  if (!tenantId) return undefined;
  return memberships.find((m) => m.tenantId === tenantId);
}

export function useCan(permission: string): boolean {
  const membership = useCurrentMembership();
  if (!membership) return false;
  return membership.permissions.includes(permission);
}
