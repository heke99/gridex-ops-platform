import { tenantDb } from '@/lib/supabase/tenantDb'

type Read = PromiseLike<{ data: unknown; error: unknown }>
type CustomerQuery = { or(filter: string): { limit(count: number): Read } }
type ProtectionQuery = { in(column: 'customer_id', ids: string[]): { is(column: 'revoked_at', value: null): { limit(count: number): Read } } }

const LIMIT = 500
const incomplete = () => new Error('customer_protected_identity_read_invalid')

/** R19. The database counts all merged cards of one company as the same person (gridex_protected_customers.person_cards_v1);
 * this is the same rule for the server's own reads. Returns every card, the asked one included. A read that may be
 * incomplete is an error. */
export async function personCustomerCards(companyId: string, customerId: string): Promise<ReadonlySet<string>> {
  const person = new Set([customerId])
  for (let added = [customerId]; added.length > 0;) {
    const ids = added.join(',')
    const query = tenantDb(companyId).from('customers').select('id,merged_into_customer_id') as CustomerQuery
    const { data, error } = await query.or(`id.in.(${ids}),merged_into_customer_id.in.(${ids})`).limit(LIMIT)
    if (error) throw error
    if (!Array.isArray(data) || data.length >= LIMIT) throw incomplete()
    added = []
    for (const card of data as { id: string; merged_into_customer_id: string | null }[]) {
      for (const id of [card.id, card.merged_into_customer_id]) {
        if (id && !person.has(id)) { person.add(id); added.push(id) }
      }
    }
    if (person.size >= LIMIT) throw incomplete()
  }
  return person
}

/** Merging customer cards moves the messages but leaves the protection on the card it was registered on. Returns the
 * active protection rows of the person's other cards. */
export async function mergedCustomerProtection(companyId: string, customerId: string, columns: string): Promise<unknown[]> {
  const others = [...await personCustomerCards(companyId, customerId)].filter(card => card !== customerId)
  if (others.length === 0) return []
  const query = tenantDb(companyId).from('customer_protected_identities').select(columns) as ProtectionQuery
  const { data, error } = await query.in('customer_id', others).is('revoked_at', null).limit(LIMIT)
  if (error) throw error
  if (!Array.isArray(data) || data.length >= LIMIT) throw incomplete()
  return data
}
