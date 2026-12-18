// R44.3 NK01–09. Internal reconciliation of verified evidence, never a customer charge.
// One local replay per legal payer. The caller must supply the complete invoice history
// and authorize access before loading evidence. No durable posting or price lookup.
type Basis = {
  network: string
  payer: string
  tariff: string
  agreement: string
  unit: string
  period: string
}
type Handled = { request: string; handled: boolean; outcome: string }
type Service = {
  model: 'P3' | 'P4' | 'P5'
  holder: string
  contractParty: string
  caseId: string
} & (
    | ({ kind: 'request' } & Handled)
    | ({ kind: 'termination'; sender: string; permission: string; reason: string } & Handled)
    | { kind: 'readings'; point: string; series: string; resolution: string; direction: string; history: string; delivery: string }
  )
type Activity = Basis & {
  service: Service
  company: string
  event: string
  quantity: string
  authorized: boolean
  evidence: string
}
type Reference = { invoice: string; row: string }
export type InvoiceLine = Basis & Reference & {
  source: string
  currency: string
  net: string
  tax: string
  total: string
  verified: boolean
  items: readonly Activity[]
  creditOf?: Reference
}
type Share = { company: string; amount: string }
type Result = { status: 'allocated' | 'reversed' | 'investigate' | 'duplicate'; shares: Share[] }

const keys = ['network', 'payer', 'tariff', 'agreement', 'unit', 'period'] as const
const valid = (value: string) => typeof value === 'string' && value.length > 0 && value.trim() === value
const integer = (value: string) => valid(value) && /^-?(0|[1-9]\d*)$/.test(value)
const decimal = (value: string) => valid(value) && /^\d+(?:\.\d+)?$/.test(value)
function quantityKey(value: string) {
  const [whole, fraction = ''] = value.split('.')
  return BigInt(whole).toString() + '.' + fraction.replace(/0+$/, '')
}
const same = (a: Basis, b: Basis) => keys.every(k => a[k] === b[k])
const zero = BigInt(0)
const compare = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0

function supported(s: Service, payer: string, gridex: string) {
  if (!s || s.holder !== payer || s.contractParty !== payer || !valid(s.caseId)) return false
  if (s.model === 'P5' ? payer === gridex : (s.model !== 'P3' && s.model !== 'P4') || payer !== gridex) return false
  if (s.kind === 'readings') return [s.point, s.series, s.resolution, s.direction, s.history, s.delivery].every(valid)
  if (s.kind !== 'request' && s.kind !== 'termination') return false
  if (s.handled !== true || !valid(s.request) || !valid(s.outcome)) return false
  return s.kind === 'request' || (s.sender === payer && valid(s.permission) && valid(s.reason))
}

function allocate(line: InvoiceLine, gridex: string): Share[] | null {
  if (!decimal(line.total) || !Array.isArray(line.items) || !line.items.length) return null
  const events = new Set<string>()
  const places = (value: string) => value.split('.')[1]?.length ?? 0
  let scale = places(line.total)
  for (const item of line.items) {
    if (!item || !supported(item.service, line.payer, gridex) || !same(line, item) || item.authorized !== true || !valid(item.company) ||
      !valid(item.evidence) || !valid(item.event) || events.has(item.event) || !decimal(item.quantity)) return null
    events.add(item.event)
    scale = Math.max(scale, places(item.quantity))
  }
  const units = (value: string) => BigInt(value.replace('.', '') + '0'.repeat(scale - places(value)))
  const total = units(line.total)
  const quantities = new Map<string, bigint>()
  let sum = zero
  for (const { company, quantity } of line.items) {
    const n = units(quantity)
    if (n <= zero) return null
    quantities.set(company, (quantities.get(company) ?? zero) + n)
    sum += n
  }
  if (sum !== total) return null
  const net = BigInt(line.net)
  const magnitude = net < zero ? -net : net
  let left = magnitude
  const rows = Array.from(quantities, ([company, quantity]) => {
    const numerator = quantity * magnitude
    const amount = numerator / total
    left -= amount
    return { company, amount, remainder: numerator % total }
  })
  rows.sort((a, b) => a.remainder === b.remainder ? compare(a.company, b.company) : a.remainder > b.remainder ? -1 : 1)
  // The number of residual minor units is strictly smaller than the company count.
  for (let i = 0; i < Number(left); i++) rows[i].amount += BigInt(1)
  return rows.sort((a, b) => compare(a.company, b.company))
    .map(({ company, amount }) => ({ company, amount: String(net < zero ? -amount : amount) }))
}

// A new transport reference does not change the invoice. Retain the original
// line and compare the underlying activities independently of their order.
function samePosting(original: InvoiceLine, next: InvoiceLine): boolean {
  if (!same(original, next) || original.currency !== next.currency || original.net !== next.net || original.tax !== next.tax ||
    !decimal(next.total) || quantityKey(original.total) !== quantityKey(next.total) ||
    original.creditOf?.invoice !== next.creditOf?.invoice || original.creditOf?.row !== next.creditOf?.row ||
    (original.creditOf === undefined) !== (next.creditOf === undefined) ||
    !Array.isArray(next.items)) return false
  return sameActivities(original, next)
}

function sameActivities(original: InvoiceLine, next: InvoiceLine): boolean {
  if (original.items.length !== next.items.length) return false
  const activities = new Map(original.items.map(item => [item.event, item]))
  for (const item of next.items) {
    const prior = item && activities.get(item.event)
    if (!prior || !same(prior, item) || prior.company !== item.company || prior.authorized !== item.authorized ||
      prior.evidence !== item.evidence || !decimal(item.quantity) || quantityKey(prior.quantity) !== quantityKey(item.quantity) ||
      !item.service || Object.keys(prior.service).length !== Object.keys(item.service).length ||
      !Object.entries(prior.service).every(([key, value]) => Object.hasOwn(item.service, key) && Reflect.get(item.service, key) === value)) return false
    activities.delete(item.event)
  }
  return activities.size === 0
}

export function networkCostReview(payer: string, gridex: string) {
  const originals = new Map<string, { line: InvoiceLine; shares: Share[]; events: string[] }>()
  const used = new Set<string>()
  const posted = new Map<string, InvoiceLine>()
  return (line: InvoiceLine): Result => {
    const hold: Result = { status: 'investigate', shares: [] }
    if (!line || !valid(gridex) || line.payer !== payer || line.verified !== true || !keys.every(k => valid(line[k])) ||
      !valid(line.invoice) || !valid(line.row) || !valid(line.source) || !valid(line.currency) ||
      !integer(line.net) || !integer(line.tax)) return hold
    const key = (r: Reference) => JSON.stringify([payer, line.network, r.invoice, r.row])
    const id = key(line)
    const prior = posted.get(id)
    if (prior) return samePosting(prior, line) ? { status: 'duplicate', shares: [] } : hold
    if (!Array.isArray(line.items)) return hold
    let snapshot: InvoiceLine
    try { snapshot = structuredClone(line) } catch { return hold }
    if (line.creditOf !== undefined) {
      if (!line.creditOf || !valid(line.creditOf.invoice) || !valid(line.creditOf.row)) return hold
      const ref = key(line.creditOf)
      const original = originals.get(ref)
      if (!original || !same(line, original.line) || original.line.currency !== line.currency ||
        !decimal(line.total) || quantityKey(line.total) !== quantityKey(original.line.total) ||
        BigInt(line.net) !== -BigInt(original.line.net) || BigInt(line.tax) !== -BigInt(original.line.tax)) return hold
      if (line.items.length && !sameActivities(original.line, line)) return hold
      for (const event of original.events) used.delete(event)
      originals.delete(ref)
      posted.set(id, snapshot)
      return { status: 'reversed', shares: original.shares.map(s => ({ company: s.company, amount: String(-BigInt(s.amount)) })) }
    }
    const shares = allocate(line, gridex)
    if (!shares) return hold
    const events = line.items.flatMap(({ event, service }) => {
      const ids = [JSON.stringify([line.network, 'event', event])]
      if (service.kind === 'readings') {
        ids.push(JSON.stringify([line.network, service.kind, service.point, service.series, line.period, service.delivery]))
      } else {
        ids.push(JSON.stringify([line.network, service.kind, service.request]))
      }
      return ids
    })
    if (new Set(events).size !== events.length || events.some(e => used.has(e))) return hold
    for (const event of events) used.add(event)
    posted.set(id, snapshot)
    originals.set(id, { events, line: snapshot, shares: shares.map(s => ({ ...s })) })
    return { status: 'allocated', shares }
  }
}

type Statistic = {
  company: string
  event: string
  kind: 'sent' | 'signed' | 'requested' | 'permitted' | 'series'
  authorized: boolean
}

// Allowlist projection for API, export and totals over a preselected reporting period.
export function supplierActivityCounts(company: string, activities: readonly Statistic[]) {
  const counts = { sent: 0, signed: 0, requested: 0, permitted: 0, series: 0 }
  const seen = new Set<string>()
  for (const a of activities) {
    if (!a || !valid(company) || a.company !== company || a.authorized !== true ||
      !valid(a.event) || typeof a.kind !== 'string' || !Object.hasOwn(counts, a.kind)) continue
    const key = JSON.stringify([a.kind, a.event])
    if (seen.has(key)) continue
    seen.add(key)
    counts[a.kind]++
  }
  return counts
}
