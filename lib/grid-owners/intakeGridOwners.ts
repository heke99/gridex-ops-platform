import 'server-only'
import { requireCompanyOperationalActionAccess } from '@/lib/admin/guards'
import { tenantDb } from '@/lib/supabase/tenantDb'
import { verifiedIntakeGridOwners } from './platformGridOwnerResolver'

async function intakeDb(companyId: string, userId: string) {
  const actor = await requireCompanyOperationalActionAccess(companyId, ['customers.write'])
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

/** Only send the id and display name to the browser. */
export async function listIntakeGridOwners(companyId: string, userId: string) {
  const db = await intakeDb(companyId, userId)
  const choices = await verifiedIntakeGridOwners(db.companyId, null)
  return choices.map(({ id, name }) => ({ id, name }))
    .sort((a, b) => a.name.localeCompare(b.name, 'sv') || a.id.localeCompare(b.id))
}
