import type { GuardResult } from "@/lib/admin/guards";
import { isContractSuperAdmin, requireContractPermissionAction } from "@/lib/contracts/permissions";
import { assertUserCanOperateCompany } from "@/lib/tenant/scope";

export const CONTRACT_PERMISSION_OTHER_COMPANY_MESSAGE =
  "Din behörighet gäller ett annat bolag än det du försöker ändra. Byt till det bolaget och försök igen.";

/**
 * H20 (F-1): requireContractPermissionAction checks permissions resolved for the selected
 * company only. A contract action that names another company the actor merely belongs to must
 * not borrow those permissions. Platform admins keep acting in the company they name.
 */
export async function requireContractPermissionForCompany(
  permissions: readonly string[],
  companyIdInput: string | null | undefined,
): Promise<{ actor: GuardResult; companyId: string }> {
  if (permissions.length === 0) throw new Error("Behörighet saknas för åtgärden.");
  let actor: GuardResult | null = null;
  for (const permission of permissions) {
    actor = await requireContractPermissionAction(permission);
  }
  const resolvedActor = actor as GuardResult;
  const companyId = await assertUserCanOperateCompany(resolvedActor.userId, companyIdInput);
  if (!isContractSuperAdmin(resolvedActor) && resolvedActor.companyId !== companyId) {
    throw new Error(CONTRACT_PERMISSION_OTHER_COMPANY_MESSAGE);
  }
  return { actor: resolvedActor, companyId };
}
