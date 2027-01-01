import type { SupabaseClient } from '@supabase/supabase-js'
import { readAllRows } from '@/lib/db/completeRead'
import { mapWithConcurrency } from '@/lib/performance/mapWithConcurrency'
import { searchCustomersAndPoints } from './pointSearch'
import { protectedCustomerIds } from './protectedIdentity'

/** Bolag och läsrätt kommer från meddelandet och den inloggades behörighet. */
export async function searchReplyPoints(
  client: Pick<SupabaseClient, 'from'>,
  view: { companyId: string; companyName: string },
  reader: { isPlatformAdmin: boolean; canReadCustomer: boolean },
  query: string,
) {
  const companies = reader.isPlatformAdmin
    ? (await readAllRows<{ id: string; name: string | null }>((from, to) => client.from('companies').select('id,name').order('id').range(from, to))).map(row => ({ id: String(row.id), name: row.name?.trim() || 'Bolag utan namn' }))
    : [{ id: view.companyId, name: view.companyName }]
  return mapWithConcurrency(companies, 2, async company => ({ company, ...await searchCustomersAndPoints(client, {
    companyId: company.id, query, mode: 'customer_or_point', canReadCustomer: reader.canReadCustomer, protectedIds: await protectedCustomerIds(company.id),
  }) }))
}
