import { supabaseService } from '@/lib/supabase/service'
import type { GridOwnerInsert, GridOwnerPatch, GridOwnerPort, GridOwnerRow } from '@/lib/actor-registry/gridOwnerReconciliation'

const COLUMNS = 'id,name,company_id,ediel_id,org_number,communication_email,default_prodat_subaddress,default_utilts_subaddress,is_active,verified_for_customer_flow'
const PAGE = 1000

/** Service-role port for the platform-admin registry import. Every grid_owners
 * row is read (all tenants) so creation can never duplicate an Ediel ID, org
 * number or name; writes are limited to platform rows (company_id IS NULL) and
 * are compare-and-set on the previous values of every changed column. */
export function createSupabaseGridOwnerPort(actorUserId: string): GridOwnerPort {
  return {
    async listGridOwners() {
      const rows: GridOwnerRow[] = []
      let after: string | null = null
      for (;;) {
        let query = supabaseService.from('grid_owners').select(COLUMNS)
        if (after !== null) query = query.gt('id', after)
        const { data, error } = await query.order('id').limit(PAGE)
        if (error) throw error
        // The server may cap a page below PAGE. Only an empty page is the end of the registry.
        const page = (data ?? []) as unknown as GridOwnerRow[]
        if (page.length === 0) return rows
        const last = page[page.length - 1].id
        if (after !== null && last <= after) throw new Error('grid_owner_page_not_advancing')
        rows.push(...page)
        after = last
      }
    },
    async updateGridOwner(id: string, expected: GridOwnerPatch, patch: GridOwnerPatch) {
      let query = supabaseService.from('grid_owners')
        .update({ ...patch, updated_at: new Date().toISOString(), updated_by: actorUserId })
        .eq('id', id).is('company_id', null)
      for (const [column, previous] of Object.entries(expected)) query = previous === null || previous === undefined ? query.is(column, null) : query.eq(column, previous)
      const { data, error } = await query.select('id')
      if (error) throw error
      return (data ?? []).length === 1
    },
    async insertGridOwner(row: GridOwnerInsert) {
      const { data, error } = await supabaseService.from('grid_owners').insert({ ...row, created_by: actorUserId, updated_by: actorUserId }).select('id').single()
      if (error) throw error
      return { id: String(data.id) }
    },
  }
}
