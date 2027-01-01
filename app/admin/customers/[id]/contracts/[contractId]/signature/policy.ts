import 'server-only'
import type { PermissionRequirement } from '@/lib/admin/accessModel'

export const SEND_CONTRACT_SIGNATURE_REQUIREMENT: PermissionRequirement = {
  anyOfGroups: [['contracts.request_signature'], ['contracts.write', 'contracts.create']],
}

export const SIGNATURE_COMPANY_NOT_OPERATIONAL =
  'Bolaget måste vara aktivt innan signeringslänken kan skickas.'

// Narrow permission only dispatches the saved version, without publishing new terms.
export function usesSavedSignatureOnly(actor: { isPlatformAdmin?: boolean; permissions: string[] }) {
  return !actor.isPlatformAdmin && !(actor.permissions.includes('contracts.create') && actor.permissions.includes('contracts.write'))
}

export function savedSignatureBlocker(contract: {
  contract_publication_version_id: string | null
  contract_product_version_id: string | null
  price_plan_version_id: string | null
  legal_bundle_version_id: string | null
}, email: string | null | undefined) {
  if (!contract.contract_publication_version_id || !contract.contract_product_version_id ||
      !contract.price_plan_version_id || !contract.legal_bundle_version_id) {
    return 'En avtalsansvarig behöver först färdigställa avtalets priser och villkor.'
  }
  if (!email?.trim().includes('@')) return 'Spara först kundens e-postadress på kundkortet.'
  return null
}
