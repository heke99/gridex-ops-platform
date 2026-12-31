import { tenantSelect } from '@/lib/supabase/tenantQuery'

type Metering = { review: number; stopped: number; requested: number
  decisions: ReadonlyArray<{ meteringPointId: string; customerId: string | null; decision: string }> }
type Underlays = { results: ReadonlyArray<{ underlayId: string | null; status: string; heldPoint?: unknown }>
  heldPoints?: ReadonlyArray<{ meteringPointId: string }>; priceTimelineReviewContractIds?: readonly string[] }

const pointOf = (held: unknown): string | null => {
  const id = held && typeof held === 'object' ? (held as { meteringPointId?: unknown }).meteringPointId : null
  return typeof id === 'string' && id ? id : null
}
const STOPS = new Set(['REVIEW', 'STOP', 'RETRY'])

/**
 * Antal kunder som stoppas i månadens interna utkast. En kund räknas en gång, även när både
 * mätvärdeskontrollen och underlaget stoppar. Varje skäl finns kvar i sin uppgift och sitt underlag.
 * Det som inte kan knytas till en kund räknas för sig, så att inget stopp försvinner.
 */
export async function countStoppedCustomers(companyId: string, metering: Metering, underlays: Underlays, failedCustomerIds: Iterable<string>): Promise<number> {
  const customers = new Set(failedCustomerIds)
  const customerByPoint = new Map<string, string>()
  let known = 0
  for (const row of metering.decisions) {
    if (!row.customerId) continue
    customerByPoint.set(row.meteringPointId, row.customerId)
    if (STOPS.has(row.decision)) { customers.add(row.customerId); known += 1 }
  }
  const meteringWithoutCustomer = Math.max(0, metering.review + metering.stopped + metering.requested - known)

  const stopped = underlays.results.filter(row => row.status !== 'ready_for_pricing')
  const ids = [...new Set(stopped.flatMap(row => row.underlayId ? [row.underlayId] : []))]
  const customerByUnderlay = new Map<string, string>()
  for (let from = 0; from < ids.length; from += 100) {
    const { data, error } = await tenantSelect(companyId, 'billing_underlays', 'id,customer_id').in('id', ids.slice(from, from + 100))
    if (error) throw error
    for (const row of (data ?? []) as unknown as Array<{ id: string; customer_id: string | null }>) {
      if (row.customer_id) customerByUnderlay.set(row.id, row.customer_id)
    }
  }
  const heldWithoutCustomer = new Set<string>()
  const hold = (point: string) => {
    const customer = customerByPoint.get(point)
    if (customer) customers.add(customer)
    else heldWithoutCustomer.add(point)
  }
  let rowsWithoutCustomer = 0
  for (const row of stopped) {
    const customer = row.underlayId ? customerByUnderlay.get(row.underlayId) : undefined
    const point = pointOf(row.heldPoint)
    if (customer) customers.add(customer)
    else if (point) hold(point)
    else rowsWithoutCustomer += 1
  }
  for (const point of underlays.heldPoints ?? []) hold(point.meteringPointId)
  // Ett avtal vars prisversioner ändrades har alltid minst en egen rad ovan.
  return customers.size + meteringWithoutCustomer + heldWithoutCustomer.size
    + Math.max(rowsWithoutCustomer, underlays.priceTimelineReviewContractIds?.length ?? 0)
}
