import { isPlatformAdminContext, requireAdminActionAccess, type GuardResult } from "@/lib/admin/guards";
import { normalizeRoleKey } from "@/lib/rbac/roleKeys";

const DELEGATABLE_CONTRACT_ROLES = new Set([
  "pricing_manager",
  "contract_manager",
  // Ägarbeslut 2027-01-02: bolagets ägare och bolagsansvariga skapar bolagets egna avtal.
  "owner",
  "company_admin",
]);

export function isContractSuperAdmin(context: Pick<GuardResult, "roles" | "permissions" | "isPlatformAdmin">): boolean {
  return isPlatformAdminContext(context);
}

/** The membership roles requireContractPermissionAction accepts besides platform admins. */
export function hasDelegatableContractRole(roles: readonly string[]): boolean {
  return roles.some((role) => {
    const normalized = normalizeRoleKey(role);
    return Boolean(normalized && DELEGATABLE_CONTRACT_ROLES.has(normalized));
  });
}

/**
 * Behörigheterna i kontexten gäller bara det valda bolaget (F-1). Den som är ägare i ett bolag och
 * har en annan roll i ett annat får därför inte ändra avtal i det andra bolaget med ägarens rätt.
 * Ange alltid bolaget som ändringen gäller.
 */
export async function requireContractPermissionAction(
  permission: string,
  companyId: string | null | undefined,
): Promise<GuardResult> {
  const context = await requireAdminActionAccess();
  if (isContractSuperAdmin(context)) return context;
  if (!companyId || context.companyId !== companyId) {
    throw new Error("Du saknar aktiv ändringsbehörighet för valt bolag.");
  }

  const hasDelegatableRole = hasDelegatableContractRole(context.roles);
  if (!hasDelegatableRole || !context.permissions.includes(permission)) {
    throw new Error(`Du saknar behörigheten ${permission}.`);
  }
  return context;
}
