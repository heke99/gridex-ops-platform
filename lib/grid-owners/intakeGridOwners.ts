import 'server-only'
import { requireCompanyOperationalActionAccess } from '@/lib/admin/guards'
import { tenantDb } from '@/lib/supabase/tenantDb'
import { isCustomerGridOwner } from './customerGridOwner'

type ChoiceRow = Parameters<typeof isCustomerGridOwner>[0] & {
  grid_owner_id: string | null
  name: string | null
  company_id: string | null
}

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

/** The verification view joins platform-only evidence. Never forward the row
 * or its certificate, contact, tenant or route fields to the intake client. */
export async function listIntakeGridOwners(companyId: string, userId: string) {
  const db = await intakeDb(companyId, userId)
  const columns = 'grid_owner_id,name,company_id,is_active,lifecycle_status,excluded_from_electricity_scope,is_electricity_grid_owner_scope,can_start_supplier_switch,ediel_id'
  const choices = new Map<string, { name: string; edielId: string } | null>()
  // A page boundary must not hide a second registration of the same owner.
  for (const scope of [companyId, null]) {
    const size = 250
    for (let offset = 0; ; offset += size) {
      const shared = () => db.unscoped().from('gridex_verified_grid_owners_v').select(columns).is('company_id', null)
      const query = scope === null ? shared() : db.from('gridex_verified_grid_owners_v').select(columns) as ReturnType<typeof shared>
      const { data, error } = await query.order('grid_owner_id').order('ediel_id').range(offset, offset + size - 1)
      if (error) throw error
      if (!Array.isArray(data)) throw new Error('Nätägarregistret kunde inte läsas.')
      for (const row of data as ChoiceRow[]) {
        const id = row.grid_owner_id
        const name = row.name?.trim()
        if (!id || row.company_id !== scope || !isCustomerGridOwner(row)) continue
        const edielId = row.ediel_id
        const other = choices.get(id)
        if (!name || !edielId || !/^[0-9]{5}$/.test(edielId)
          || other === null || (other && (other.edielId !== edielId || other.name !== name))) {
          choices.set(id, null)
        } else {
          choices.set(id, { name, edielId })
        }
      }
      if (data.length < size) break
    }
  }
  return [...choices].flatMap(([id, owner]) => owner ? [{ id, name: owner.name }] : [])
    .sort((a, b) => a.name.localeCompare(b.name, 'sv') || a.id.localeCompare(b.id))
}
