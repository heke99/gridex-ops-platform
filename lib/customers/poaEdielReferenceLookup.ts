import { tenantSelect } from '@/lib/supabase/tenantQuery'
import { POA_EDIEL_REFERENCE_FORM, POA_EDIEL_REFERENCE_MAX, poaEdielReference, type PoaIdentity } from './poaEdielReference'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

/** The company's fullmakt behind a reference that a grid owner quotes, or null when it is not exactly one. */
export async function findPowerOfAttorneyByEdielReference(companyId: string, value: string): Promise<{ id: string; customer_id: string } | null> {
  const reference = value.trim()
  if (!reference || reference.length > POA_EDIEL_REFERENCE_MAX || !POA_EDIEL_REFERENCE_FORM.test(reference)) return null
  const lower = reference.toLowerCase()
  const wholeId = lower.replace(/^([0-9a-f]{8})([0-9a-f]{4})([0-9a-f]{4})([0-9a-f]{4})([0-9a-f]{12})$/, '$1-$2-$3-$4-$5')
  const found = new Map<string, { id: string; customer_id: string }>()
  const lookups: Array<[string, string]> = [['power_of_attorney_reference', `poa_${lower}`], ['power_of_attorney_reference', reference]]
  if (UUID.test(wholeId)) lookups.push(['id', wholeId])
  for (const [column, wanted] of lookups) {
    const { data, error } = await tenantSelect(companyId, 'powers_of_attorney', 'id,customer_id,power_of_attorney_reference').eq(column, wanted).limit(2)
    if (error) throw error
    for (const row of (data ?? []) as unknown as Array<{ id: string; customer_id: string } & PoaIdentity>) {
      if (poaEdielReference(row).toLowerCase() === lower) found.set(row.id, { id: row.id, customer_id: row.customer_id })
    }
  }
  return found.size === 1 ? [...found.values()][0] : null
}
