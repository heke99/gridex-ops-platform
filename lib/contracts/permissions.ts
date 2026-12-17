import { isPlatformAdminContext, requireAdminActionAccess, type GuardResult } from "@/lib/admin/guards";
import { normalizeRoleKey } from "@/lib/rbac/roleKeys";

const DELEGATABLE_CONTRACT_ROLES = new Set([
  "pricing_manager",
  "contract_manager",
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

export async function requireContractPermissionAction(permission: string): Promise<GuardResult> {
  const context = await requireAdminActionAccess();
  if (isContractSuperAdmin(context)) return context;

  const hasDelegatableRole = hasDelegatableContractRole(context.roles);
  if (!hasDelegatableRole || !context.permissions.includes(permission)) {
    throw new Error(`Du saknar behörigheten ${permission}.`);
  }
  return context;
}
