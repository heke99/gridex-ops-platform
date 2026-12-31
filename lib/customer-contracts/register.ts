import type { SupabaseClient } from '@supabase/supabase-js'
import { databaseSearch, readAllRows, readByIds } from '@/lib/db/completeRead'

type ContractKey = { id: string; created_at: string }

/** Bolagets avtalsregister. Sökningen får inte tappa avtal när många kunder passar. */
export async function readContractRegisterPage<Row extends { id: string }>(client: Pick<SupabaseClient, 'from'>, options: {
  companyId: string; search: string; status: string | null; page: number; pageSize: number
}): Promise<{ rows: Row[]; total: number }> {
  const { companyId, search, status, page, pageSize } = options
  const offset = (page - 1) * pageSize
  if (!search) {
    let query = client.from('customer_contracts').select('*', { count: 'exact' }).eq('company_id', companyId)
    if (status) query = query.eq('status', status)
    const { data, error, count } = await query.order('created_at', { ascending: false }).order('id', { ascending: false })
      .range(offset, offset + pageSize - 1)
    if (error) throw error
    if (typeof count !== 'number') throw new Error('Avtalens antal kunde inte läsas.')
    return { rows: (data ?? []) as unknown as Row[], total: count }
  }

  const keys = () => {
    const query = client.from('customer_contracts').select('id,created_at').eq('company_id', companyId)
    return status ? query.eq('status', status) : query
  }
  const customers = await readAllRows<{ id: string }>((from, to) => client.from('customers').select('id').eq('company_id', companyId)
    .or(databaseSearch(search, { texts: ['full_name', 'company_name', 'customer_number', 'email'] })!)
    .order('id').range(from, to))
  const [byName, byCustomer] = await Promise.all([
    readAllRows<ContractKey>((from, to) => keys().or(databaseSearch(search, { texts: ['contract_name'] })!).order('id').range(from, to)),
    readByIds<ContractKey>(customers.map((row) => row.id), (ids, from, to) => keys().in('customer_id', ids).order('id').range(from, to)),
  ])
  const found = [...new Map([...byName, ...byCustomer].map((row) => [row.id, row])).values()]
    .sort((left, right) => right.created_at.localeCompare(left.created_at) || right.id.localeCompare(left.id))
  const pageIds = found.slice(offset, offset + pageSize).map((row) => row.id)
  const rows = await readByIds<Row>(pageIds, (ids, from, to) => client.from('customer_contracts').select('*')
    .eq('company_id', companyId).in('id', ids).order('id').range(from, to))
  const byId = new Map(rows.map((row) => [row.id, row]))
  return { rows: pageIds.flatMap((id) => byId.get(id) ?? []), total: found.length }
}
