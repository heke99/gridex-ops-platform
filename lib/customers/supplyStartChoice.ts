import { supplyStartFieldsFromEntry, type SupplyStartType } from '@/lib/operations/supplyStartType'
import { supabaseService } from '@/lib/supabase/service'

/**
 * Saves the type a person has chosen for one site, in the one place every
 * process reads it (see supplyStartType.ts). Other metadata is kept.
 */
export async function saveSupplyStartChoice(input: {
  companyId: string
  customerId: string
  siteId: string
  type: SupplyStartType
  startDate: string | null
  actorUserId: string | null
}): Promise<void> {
  const { data: site, error: readError } = await supabaseService.from('customer_sites').select('id,metadata')
    .eq('company_id', input.companyId).eq('customer_id', input.customerId).eq('id', input.siteId).maybeSingle()
  if (readError) throw readError
  if (!site) throw new Error('Anläggningen tillhör inte kunden eller bolaget.')
  const fields = supplyStartFieldsFromEntry({ type: input.type, moveInDate: input.startDate, requestedStartDate: input.startDate })
  const metadata = site.metadata && typeof site.metadata === 'object' && !Array.isArray(site.metadata) ? site.metadata as Record<string, unknown> : {}
  const { data: saved, error } = await supabaseService.from('customer_sites')
    .update({ move_in_date: fields.move_in_date, metadata: { ...metadata, ...fields.metadata }, updated_by: input.actorUserId })
    .eq('company_id', input.companyId).eq('customer_id', input.customerId).eq('id', input.siteId)
    .select('id').maybeSingle()
  if (error) throw error
  if (!saved) throw new Error('Valet kunde inte sparas. Ladda om sidan och försök igen.')
}
