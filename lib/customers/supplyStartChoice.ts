import { supplyStartFieldsFromEntry, type SupplyStartType } from '@/lib/operations/supplyStartType'
import type { supabaseService } from '@/lib/supabase/service'
import { tenantDb } from '@/lib/supabase/tenantDb'

type ScopedSelect = ReturnType<ReturnType<typeof supabaseService.from>['select']>
type ScopedUpdate = ReturnType<ReturnType<typeof supabaseService.from>['update']>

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
  const { data: site, error: readError } = await (tenantDb(input.companyId).from('customer_sites').select('id,metadata') as ScopedSelect)
    .eq('customer_id', input.customerId).eq('id', input.siteId).maybeSingle()
  if (readError) throw readError
  if (!site) throw new Error('Anläggningen tillhör inte kunden eller bolaget.')
  const fields = supplyStartFieldsFromEntry({ type: input.type, moveInDate: input.startDate, requestedStartDate: input.startDate })
  const stored = (site as { metadata?: unknown }).metadata
  const metadata = stored && typeof stored === 'object' && !Array.isArray(stored) ? stored as Record<string, unknown> : {}
  const { data: saved, error } = await (tenantDb(input.companyId).from('customer_sites')
    .update({ move_in_date: fields.move_in_date, metadata: { ...metadata, ...fields.metadata }, updated_by: input.actorUserId }) as ScopedUpdate)
    .eq('customer_id', input.customerId).eq('id', input.siteId)
    .select('id').maybeSingle()
  if (error) throw error
  if (!saved) throw new Error('Valet kunde inte sparas. Ladda om sidan och försök igen.')
}
