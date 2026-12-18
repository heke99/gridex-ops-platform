import { strictIsoDate } from '@/lib/time/stockholm'
import { validUtiltsEdielIdentity } from '@/lib/ediel/utilts/headerIdentityGuide'

// R44.3 J06–08 / EV05–07. Internal review of already authenticated, complete
// snapshots. A candidate is not a mandate, an authorization or a send decision.
// Adapters normalize the source validity to [from, untilExclusive) in Stockholm.
type Scope = { tenant: string; environment: 'test' | 'live' }
type Evidence = Scope & {
  from: string
  untilExclusive: string
  operator: string
  area: string
  reference: string
  reviewed: boolean
}
type Mapping = Evidence & { point: string; grid: string }
type Publication = Evidence & {
  organisation: string
  ediel: string
  source: string
  publishedOn: string
  retrievedOn: string
}

export type LastResortCase = Scope & {
  eventId: string
  day: string
  reviewedOn: string
  point: string
  grid: string
  party: string
  proof: string
  direction: 'injection' | 'withdrawal'
  forecastKwh: string | null
  event: { kind: 'request'; compensationEvidence: string } |
    { kind: 'takeover'; section: 26 | 27; notifyingOperator: string }
  links: readonly Mapping[]
  publications: readonly Publication[]
}

function present(value: unknown): value is string {
  return typeof value === 'string' && value !== '' && value.trim() === value
}

function date(value: string) {
  try {
    return strictIsoDate(value) === value
  } catch {
    return false
  }
}

// Do not filter away an unreviewed rival or silently ignore an unknown period.
function single<T extends Evidence>(c: LastResortCase, rows: readonly T[], relevant: (row: T) => boolean): T | null {
  let selected: T | null = null
  if (!Array.isArray(rows)) return null
  for (const row of rows) {
    if (!row || !present(row.tenant) || !['test', 'live'].includes(row.environment)) return null
    if (row.tenant !== c.tenant || row.environment !== c.environment || !relevant(row)) continue
    if (!date(row.from) || !date(row.untilExclusive) || row.from >= row.untilExclusive) return null
    if (row.from > c.day || row.untilExclusive <= c.day) continue
    if (selected || row.reviewed !== true || ![row.area, row.operator, row.reference].every(present)) return null
    selected = row
  }
  return selected
}

// The 12:4 threshold is strict. A missing forecast cannot become zero.
function quantityMet(value: string | null) {
  if (!present(value) || !/^\d+(?:\.\d+)?$/.test(value)) return null
  return value.split('.')[0].replace(/^0+/, '').length < 6
}

export function reviewLastResort(c: LastResortCase) {
  const held = { status: 'urgent_review', supplier: null, route: 'manual', marketMessage: null } as const
  if (!date(c.day) || !date(c.reviewedOn) || c.reviewedOn < c.day) return held
  if (c.day < '2027-07-01') return { ...held, status: 'outside_period' } as const
  if (![c.tenant, c.eventId, c.point, c.grid, c.party, c.proof].every(present) ||
      !['test', 'live'].includes(c.environment) || !['withdrawal', 'injection'].includes(c.direction)) return held

  const link = single(c, c.links, m => m.point === c.point)
  if (!link || link.grid !== c.grid) return held
  const p = single(c, c.publications, a => a.area === link.area)
  if (!p || p.operator !== link.operator || !present(p.organisation) || !present(p.ediel) || !validUtiltsEdielIdentity(p.ediel) ||
      !present(p.source) || !date(p.publishedOn) || !date(p.retrievedOn) ||
      p.publishedOn > c.day || p.publishedOn > p.retrievedOn || p.retrievedOn > c.reviewedOn) return held

  const evidence = {
    tenant: c.tenant, environment: c.environment, eventId: c.eventId, day: c.day, direction: c.direction,
    point: c.point, grid: c.grid, party: c.party, proof: c.proof,
    supplier: {
      area: link.area, operator: link.operator, mapping: link.reference, publication: p.reference,
      organisation: p.organisation, ediel: p.ediel, source: p.source, publishedOn: p.publishedOn,
      retrievedOn: p.retrievedOn, from: p.from, untilExclusive: p.untilExclusive,
    },
    route: 'manual', marketMessage: null,
  } as const
  const quantity = quantityMet(c.forecastKwh)
  if (c.event?.kind === 'request') {
    if (c.direction !== 'withdrawal' || !present(c.event.compensationEvidence) || quantity === null) return held
    return { ...evidence, rule: 'J07', status: quantity ? 'request_conditions_met' : 'outside_request_threshold',
      compensationEvidence: c.event.compensationEvidence, choiceQuantityMet: quantity } as const
  }

  // B.INM: preserve the notification and information duties even while
  // investigating the message type. No Z04A/Z26 or Z04D/Z70 inference.
  if (c.event?.kind !== 'takeover' || ![26, 27].includes(c.event.section) || c.event.notifyingOperator !== link.operator) return held
  return {
    ...evidence, rule: 'J06', status: 'takeover_review', section: c.event.section, balanceFrom: c.day,
    inform: c.direction === 'injection' ? 'producer' : 'user', urgency: 'as_soon_as_possible',
    choiceQuantityMet: c.direction === 'withdrawal' ? quantity : null,
  } as const
}
