import 'server-only'
import { supabaseService } from '@/lib/supabase/service'
import type { PermissionRequirement } from '@/lib/admin/accessModel'
import { SAVED_TERMS_REQUIRED } from '@/lib/customer-contracts/ownPriceAuthor'

export const SEND_CONTRACT_SIGNATURE_REQUIREMENT: PermissionRequirement = {
  anyOfGroups: [['contracts.request_signature'], ['contracts.write', 'contracts.create']],
}

export const SIGNATURE_COMPANY_NOT_OPERATIONAL =
  'Bolaget måste vara aktivt innan signeringslänken kan skickas.'

// Narrow permission only dispatches the saved version, without publishing new terms.
export function usesSavedSignatureOnly(actor: { isPlatformAdmin?: boolean; permissions: string[] }) {
  return !actor.isPlatformAdmin && !(actor.permissions.includes('contracts.create') && actor.permissions.includes('contracts.write'))
}

// Kontrollera på nytt före visning och vid inskick. Databasen kontrollerar
// motsvarande villkor under lås även vid omtag av samma kommando.
export async function hasCurrentSignatureMembership(
  actor: { isPlatformAdmin?: boolean; permissions: string[]; userId: string; companyId?: string | null },
  companyId: string,
) {
  if (!usesSavedSignatureOnly(actor)) return true
  if (!actor.userId || !companyId || actor.companyId !== companyId) return false
  const { data: membership, error } = await supabaseService.from('company_memberships')
    .select('status,is_active,accepted_at,disabled_at,removed_at,suspended_at')
    .eq('company_id', companyId).eq('user_id', actor.userId).maybeSingle()
  return !error && membership?.status === 'active' && membership.is_active === true &&
    membership.disabled_at === null && membership.removed_at === null && membership.suspended_at === null &&
    typeof membership.accepted_at === 'string' && Date.parse(membership.accepted_at) <= Date.now()
}

export function savedSignatureBlocker(contract: {
  contract_publication_version_id: string | null
  contract_product_version_id: string | null
  price_plan_version_id: string | null
  legal_bundle_version_id: string | null
}, email: string | null | undefined) {
  if (!contract.contract_publication_version_id || !contract.contract_product_version_id ||
      !contract.price_plan_version_id || !contract.legal_bundle_version_id) {
    return SAVED_TERMS_REQUIRED
  }
  if (!email?.trim().includes('@')) return 'Spara först kundens e-postadress på kundkortet.'
  return null
}
