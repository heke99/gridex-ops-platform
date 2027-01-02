import { gridOwnerNameKey } from '@/lib/actor-registry/gridOwnerReconciliation'
import { postgrestEq } from '@/lib/ediel/matching/postgrestFilter'
import { supabaseService } from '@/lib/supabase/service'

const usable = (companyId: string) => supabaseService.from('grid_owners').select('id,company_id,name,is_active')
  .or(`company_id.is.null,${postgrestEq('company_id', companyId)}`)

/** A retired grid owner keeps its name in the history but cannot be chosen for anything new. */
export async function assertActiveGridOwner(companyId: string, gridOwnerId: string | null): Promise<void> {
  if (!gridOwnerId) return
  const { data, error } = await usable(companyId).eq('id', gridOwnerId).maybeSingle()
  if (error) throw error
  if (data?.is_active === false) throw new Error('Nätägaren är ersatt och kan inte väljas. Välj den aktuella nätägaren i listan.')
}

/** The grid owner named in an import file. An exact name wins over the same name without the
 * company form, which wins over a partial match. The company's own entry wins over the shared one. */
export async function importedGridOwnerId(companyId: string, direct: string | null, name: string | null): Promise<string | null> {
  const search = async (column: 'id' | 'name', value: string) => {
    const query = usable(companyId).eq('is_active', true).order('company_id', { ascending: true, nullsFirst: false }).limit(50)
    const { data, error } = await (column === 'id' ? query.eq('id', value) : query.ilike('name', value))
    if (error) throw error
    return data ?? []
  }
  if (direct) {
    const [row] = await search('id', direct)
    if (!row) throw Error('grid_owner_import_unavailable')
    return row.id
  }
  const wanted = name?.trim()
  if (!wanted) return null
  const pattern = wanted.replace(/[\\%_]/g, '\\$&')
  let rows = await search('name', pattern)
  if (!rows.length) {
    const partial = await search('name', `%${pattern}%`), key = gridOwnerNameKey(wanted)
    const same = partial.filter(row => gridOwnerNameKey(row.name) === key)
    rows = same.length ? same : partial
  }
  const own = rows.filter(row => row.company_id !== null)
  const choices = own.length ? own : rows
  if (choices.length > 1) throw Error('grid_owner_import_ambiguous')
  return choices[0]?.id ?? null
}
