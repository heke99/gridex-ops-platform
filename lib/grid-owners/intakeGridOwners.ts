import 'server-only'
import { CUSTOMER_REGISTRATION_ACCESS } from '@/lib/admin/accessModel'
import { requireCompanyOperationalActionAccess } from '@/lib/admin/guards'
import { tenantDb } from '@/lib/supabase/tenantDb'
import { verifiedIntakeGridOwners } from './platformGridOwnerResolver'

async function intakeDb(companyId: string, userId: string) {
  const actor = await requireCompanyOperationalActionAccess(companyId, CUSTOMER_REGISTRATION_ACCESS)
  if (!companyId || !userId || actor.companyId !== companyId || actor.userId !== userId) throw new Error('Forbidden')
  return tenantDb(companyId)
}

// price_areas is a global reference table. Its codes have no company_id.
export async function listIntakePriceAreas(companyId: string, userId: string) {
  const db = await intakeDb(companyId, userId)
  const { data, error } = await db.unscoped().from('price_areas')
    .select('code,name').order('sort_order').order('code')
  if (error) throw error
  return (data ?? []).map(({ code, name }) => ({ code, name }))
}

/** Shown with the grid owner in the intake list. */
export const SWITCH_CLOSED_BY_REGISTRY = 'Nätägaren tar inte emot leverantörsbyten elektroniskt enligt registret.'

/** Only send the id and display name to the browser. */
export async function listIntakeGridOwners(companyId: string, userId: string) {
  const db = await intakeDb(companyId, userId)
  const choices = await verifiedIntakeGridOwners(db.companyId, null)
  if (!choices.length) return []
  // The list above is already limited to this company and the shared registry. A choice
  // that is open for metering but not for switches has no PRODAT route in the registry file.
  const { data, error } = await db.unscoped().from('grid_owners').select('id')
    .or(`company_id.is.null,company_id.eq.${db.companyId}`)
    .eq('utilts_ready_for_metering_flow', true).eq('supplier_switch_ready', false)
  if (error) throw error
  const closed = new Set((data ?? []).map(row => row.id))
  return choices.map(({ id, name }) => ({ id, name }))
    .map(row => closed.has(row.id) ? { ...row, name: `${row.name} – ${SWITCH_CLOSED_BY_REGISTRY}` } : row)
    .sort((a, b) => a.name.localeCompare(b.name, 'sv') || a.id.localeCompare(b.id))
}
