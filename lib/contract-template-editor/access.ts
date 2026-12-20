/**
 * Who may do what in the contract template editor (avtalsmallar step B).
 *
 * - Reading: everyone who may open the company settings (page key
 *   company.settings), in the selected company only.
 * - Saving and publishing: only an active owner of that company (owner
 *   decision 1, 2026-12-20), with the same membership rule as the database
 *   (isContractDocumentTemplateOwner). The database checks the owner again on
 *   every write.
 * - Platform admins: their platform role gives no right to edit. A platform
 *   admin who also holds an active owner membership in the company is that
 *   company's owner; any other platform admin reads only. The code base has
 *   no pattern that lets a platform admin act as a company owner.
 *
 * The company always comes from the user's own scope (the company the
 * permissions were resolved for), never from the request.
 */
import 'server-only'
import { unstable_rethrow } from 'next/navigation'
import { getAdminPageRequirement } from '@/lib/admin/accessModel'
import { requireAdminActionAccess } from '@/lib/admin/guards'
import { ContractDocumentTemplateError, isContractDocumentTemplateOwner } from '@/lib/contract-documents/db'

export const CONTRACT_TEMPLATE_PAGE_KEY = 'company.settings' as const
export const CONTRACT_TEMPLATE_LIST_PATH = '/admin/company-settings/avtalsmallar'

export function contractTemplateEditorPath(productKey: string, customerKind: string): string {
  return `${CONTRACT_TEMPLATE_LIST_PATH}/${encodeURIComponent(productKey)}/${encodeURIComponent(customerKind)}`
}

export const CONTRACT_TEMPLATE_ACCESS_MESSAGES = Object.freeze({
  noAccess: 'Du saknar behörighet till bolagets avtalsmallar.',
  companyRequired: 'Välj ett bolag innan avtalsmallarna kan visas eller ändras.',
  ownerRequired: new ContractDocumentTemplateError('contract_document_template_owner_required').message,
  companyPaused: 'Bolaget är pausat eller inte operativt. Ändringar är blockerade tills bolaget återaktiveras.',
})

export class ContractTemplateEditorAccessError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ContractTemplateEditorAccessError'
  }
}

export type ContractTemplateActionScope = {
  userId: string
  companyId: string
  isPlatformAdmin: boolean
  isOwner: boolean
}

/**
 * The scope of a server action. Throws ContractTemplateEditorAccessError with
 * a Swedish message; with `requireOwner`, anyone but an active owner of the
 * selected company is refused before the database is asked.
 */
export async function requireContractTemplateActionScope(options: { requireOwner?: boolean } = {}): Promise<ContractTemplateActionScope> {
  let admin
  try {
    admin = await requireAdminActionAccess(getAdminPageRequirement(CONTRACT_TEMPLATE_PAGE_KEY))
  } catch (error) {
    // A redirect to the login page (no session) is Next's own control flow, not a refusal.
    unstable_rethrow(error)
    const message = error instanceof Error ? error.message : ''
    throw new ContractTemplateEditorAccessError(/pausat/.test(message) ? CONTRACT_TEMPLATE_ACCESS_MESSAGES.companyPaused : CONTRACT_TEMPLATE_ACCESS_MESSAGES.noAccess)
  }
  const companyId = admin.companyId
  if (!companyId) throw new ContractTemplateEditorAccessError(CONTRACT_TEMPLATE_ACCESS_MESSAGES.companyRequired)
  const isOwner = await isContractDocumentTemplateOwner(companyId, admin.userId)
  if (options.requireOwner && !isOwner) throw new ContractTemplateEditorAccessError(CONTRACT_TEMPLATE_ACCESS_MESSAGES.ownerRequired)
  return { userId: admin.userId, companyId, isPlatformAdmin: admin.isPlatformAdmin === true, isOwner }
}
