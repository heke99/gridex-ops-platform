import { supabaseService } from '@/lib/supabase/service'
import { customerFacingLegalParty } from '@/lib/tenant/customerFacingSupport'
import { EXTERNAL_CONTRACT_COMPANY_CLOSED_MESSAGE, EXTERNAL_CONTRACT_COMPANY_NOT_FOUND_MESSAGE, EXTERNAL_CONTRACT_COMPANY_UNKNOWN_MESSAGE } from './publicIntakeFlash'

/** Who is behind the public application form (DAL 2 kap. 2 § p. 1, MFL 10 §). Only registered details, never guessed ones. */
export type PublicIntakeCompany = { name: string; details: Array<{ label: string; value: string }> }

const text = (value: unknown) => (typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '')

/** The company that receives the application, under the same conditions as the intake itself. */
export async function loadPublicIntakeCompany(slug: string): Promise<{ company: PublicIntakeCompany } | { company: null; message: string }> {
  const { data, error } = await supabaseService
    .from('companies')
    .select('name, legal_name, org_number, support_email, phone, address_line_1, address_line_2, postal_code, city, status, production_status, live_approved_at')
    .eq('slug', slug)
    .maybeSingle()
  if (error) {
    console.error('[teckna-avtal] company lookup failed', { error: error.message })
    return { company: null, message: EXTERNAL_CONTRACT_COMPANY_UNKNOWN_MESSAGE }
  }
  if (!data || !(text(data.legal_name) || text(data.name))) return { company: null, message: EXTERNAL_CONTRACT_COMPANY_NOT_FOUND_MESSAGE }
  if (data.status !== 'active' || data.production_status !== 'live' || !data.live_approved_at) {
    return { company: null, message: EXTERNAL_CONTRACT_COMPANY_CLOSED_MESSAGE }
  }
  const party = customerFacingLegalParty({ legalName: data.legal_name, brandName: data.name })
  const city = [text(data.postal_code), text(data.city)].filter(Boolean).join(' ')
  const details = [
    { label: 'Varumärke', value: party.brandName ?? '' },
    { label: 'Organisationsnummer', value: text(data.org_number) },
    { label: 'Adress', value: [text(data.address_line_1), text(data.address_line_2), city].filter(Boolean).join(', ') },
    { label: 'E-post', value: text(data.support_email) },
    { label: 'Telefon', value: text(data.phone) },
  ].filter((row) => row.value)
  return { company: { name: party.legalName, details } }
}
