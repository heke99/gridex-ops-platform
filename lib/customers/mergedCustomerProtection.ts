import { tenantDb } from '@/lib/supabase/tenantDb'

type Read = PromiseLike<{ data: unknown; error: unknown }>
type CustomerQuery = { or(filter: string): { limit(count: number): Read } }
type ProtectionQuery = { in(column: 'customer_id', ids: string[]): { is(column: 'revoked_at', value: null): { limit(count: number): Read } } }

const LIMIT = 500
const incomplete = () => new Error('customer_protected_identity_read_invalid')

type Card = { id: string; merged_into_customer_id: string | null }

/** R19. The database counts all merged cards of one company as the same person (gridex_protected_customers.person_cards_v1);
 * this is the same rule for the server's own reads. Returns every card, the asked one included. A read that may be
 * incomplete is an error. The database does not check the company of a link, so a link is followed only when the card it
 * points at was itself read in this company. */
export async function personCustomerCards(companyId: string, customerId: string): Promise<ReadonlySet<string>> {
  const cards = new Map<string, Card>(), asked = new Set<string>()
  const person = new Set([customerId])
  for (let ask = [customerId]; ask.length > 0;) {
    const ids = ask.join(',')
    const query = tenantDb(companyId).from('customers').select('id,merged_into_customer_id') as CustomerQuery
    const { data, error } = await query.or(`id.in.(${ids}),merged_into_customer_id.in.(${ids})`).limit(LIMIT)
    if (error) throw error
    if (!Array.isArray(data) || data.length >= LIMIT) throw incomplete()
    for (const id of ask) asked.add(id)
    for (const card of data as Card[]) cards.set(card.id, card)
    // A set visits what is added to it on the way, so this reaches every linked card read so far.
    const links = new Set<string>()
    for (const id of person) {
      const into = cards.get(id)?.merged_into_customer_id
      if (into) links.add(into)
      if (into && cards.has(into)) person.add(into)
      if (cards.has(id)) for (const card of cards.values()) if (card.merged_into_customer_id === id) person.add(card.id)
    }
    if (person.size >= LIMIT) throw incomplete()
    ask = [...new Set([...person, ...links])].filter(id => !asked.has(id))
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
