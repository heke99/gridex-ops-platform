import { tenantSelect } from '@/lib/supabase/tenantQuery'

type Metering = { review: number; stopped: number; requested: number
  decisions: ReadonlyArray<{ meteringPointId: string; customerId: string | null; decision: string }> }
type Underlays = { results: ReadonlyArray<{ underlayId: string | null; status: string; heldPoint?: unknown; stoppedCustomerId?: string }>
  heldPoints?: ReadonlyArray<{ meteringPointId: string }>; priceTimelineReviewContractIds?: readonly string[]
  priceTimelineReviewOwners?: Readonly<Record<string, string | null>> }

const pointOf = (held: unknown): string | null => {
  const id = held && typeof held === 'object' ? (held as { meteringPointId?: unknown }).meteringPointId : null
  return typeof id === 'string' && id ? id : null
}
const STOPS = new Set(['REVIEW', 'STOP', 'RETRY'])

async function underlayCustomers(companyId: string, rows: Underlays['results']): Promise<Map<string, string>> {
  const ids = [...new Set(rows.flatMap(row => row.underlayId ? [row.underlayId] : []))]
  const customers = new Map<string, string>()
  for (let from = 0; from < ids.length; from += 100) {
    const { data, error } = await tenantSelect(companyId, 'billing_underlays', 'id,customer_id').in('id', ids.slice(from, from + 100))
    if (error) throw error
    for (const row of (data ?? []) as unknown as Array<{ id: string; customer_id: string | null }>) {
      if (row.customer_id) customers.set(row.id, row.customer_id)
    }
  }
  return customers
}

/**
 * Mätvärdeskontrollens stopp för bolag med fakturafil. Fakturaförberedelsen räknar redan varje sparat
 * underlag som stoppar. Kunden på ett sådant underlag räknas därför inte en gång till här. En kund som
 * föll ur körningen förbereds inte och räknas alltid här. Ett stopp utan känd kund räknas för sig.
 */
export async function countMeteringStops(companyId: string, metering: Metering, underlays: Underlays, failedCustomerIds: ReadonlySet<string>): Promise<number> {
  const total = metering.review + metering.stopped + metering.requested
  if (total === 0) return 0
  const known = metering.decisions.flatMap(row => row.customerId && STOPS.has(row.decision) ? [row.customerId] : [])
  const customers = new Set(known)
  if (customers.size) {
    const stopped = underlays.results.filter(row => row.status === 'needs_review')
    // Månadskörningen räknar även stopp som saknar ett sparat underlag.
    for (const row of stopped) if (!row.underlayId && row.stoppedCustomerId) customers.delete(row.stoppedCustomerId)
    for (const customer of (await underlayCustomers(companyId, stopped)).values()) {
      if (!failedCustomerIds.has(customer)) customers.delete(customer)
    }
  }
  return customers.size + Math.max(0, total - known.length)
}

/**
 * Antal kunder som stoppas i månadens interna utkast. En kund räknas en gång, även när både
 * mätvärdeskontrollen och underlaget stoppar. Varje skäl finns kvar i sin uppgift och sitt underlag.
 * Det som inte kan knytas till en kund räknas för sig, så att inget stopp försvinner.
 */
async function stoppedCustomers(companyId: string, metering: Metering, underlays: Underlays, failedCustomerIds: Iterable<string>) {
  const customers = new Set(failedCustomerIds)
  const customersByPoint = new Map<string, Set<string>>()
  let known = 0
  for (const row of metering.decisions) {
    if (!row.customerId) continue
    const owners = customersByPoint.get(row.meteringPointId) ?? new Set<string>()
    owners.add(row.customerId)
    customersByPoint.set(row.meteringPointId, owners)
    if (STOPS.has(row.decision)) { customers.add(row.customerId); known += 1 }
  }
  const meteringWithoutCustomer = Math.max(0, metering.review + metering.stopped + metering.requested - known)

  const stopped = underlays.results.filter(row => row.status !== 'ready_for_pricing')
  const customerByUnderlay = await underlayCustomers(companyId, stopped)
  const heldWithoutCustomer = new Set<string>()
  const hold = (point: string) => {
    // Vid kundbyte kan punkten ha flera kunder. Utan en angiven kund gäller stoppet hela punkten.
    const owners = customersByPoint.get(point)
    if (!owners) heldWithoutCustomer.add(point)
    else for (const customer of owners) customers.add(customer)
  }
  let rowsWithoutCustomer = 0
  for (const row of stopped) {
    const customer = row.underlayId ? customerByUnderlay.get(row.underlayId) : row.stoppedCustomerId
    const point = pointOf(row.heldPoint)
    if (customer) customers.add(customer)
    else if (point) hold(point)
    else rowsWithoutCustomer += 1
  }
  for (const point of underlays.heldPoints ?? []) hold(point.meteringPointId)
  // Avtal med flera prisdelar kan också ha enbart färdiga rader.
  let contractsWithoutCustomer = 0
  for (const id of underlays.priceTimelineReviewContractIds ?? []) {
    const owner = underlays.priceTimelineReviewOwners?.[id]
    if (typeof owner === 'string' && owner) customers.add(owner)
    else contractsWithoutCustomer += 1
  }
  const unknown = meteringWithoutCustomer + heldWithoutCustomer.size
    + Math.max(rowsWithoutCustomer, contractsWithoutCustomer)
  return { customers, unknown, blocked: customers.size + unknown }
}

export async function countStoppedCustomers(companyId: string, metering: Metering, underlays: Underlays, failedCustomerIds: Iterable<string>): Promise<number> {
  return (await stoppedCustomers(companyId, metering, underlays, failedCustomerIds)).blocked
}

export async function selectInternalDrafts(companyId: string, metering: Metering, underlays: Underlays, failedCustomerIds: Iterable<string>) {
  const { customers, unknown, blocked } = await stoppedCustomers(companyId, metering, underlays, failedCustomerIds)
  if (unknown) return { blocked, ids: [] }
  const ready = underlays.results.filter(row => row.status === 'ready_for_pricing')
  if (!blocked) return { blocked, ids: ready.map(row => row.underlayId) }

  // Vid delstopp måste varje utkast ha en styrkt ägare i samma bolag.
  const owners = await underlayCustomers(companyId, ready)
  const ids = ready.flatMap(row => {
    const customer = row.underlayId && owners.get(row.underlayId)
    if (!customer) throw new Error('Kunden på fakturaunderlaget kunde inte bekräftas.')
    return customers.has(customer) ? [] : [row.underlayId]
  })
  return { blocked, ids }
}
