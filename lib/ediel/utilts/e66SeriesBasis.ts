import { readDatedSourceMeasurements } from '@/lib/ediel/sources/datedSourceMeasurements'
import { readQualifiedCustomerStructure } from '@/lib/ediel/sources/qualifiedCustomerStructure'
import type { UtiltsRuntimeFactProjection } from '@/lib/ediel/utiltsEngine'

/** Why a series for a known point is still refused. The point itself (E10) is checked before this. */
export type E66BasisIssue = 'sender_not_grid_owner' | 'outside_supply' | 'longer_than_day'

export type E66SeriesQuestion = { transactionId: string; meteringPointId: string; start: string | null; end: string | null }
/** The database compares the sender and the supply with the company's own register. */
export type ReadE66SeriesBasis = (series: E66SeriesQuestion[]) => Promise<ReadonlyArray<{
  transactionId: string; foreignSender: boolean; outsideSupply: boolean
}>>

type SeriesMatch = {
  transactionReference: string | null; meteringPointId: string | null; customerId: string | null; siteId: string | null
  basisIssue?: E66BasisIssue
}

// The day with 25 hours is one day too.
const LONGEST_DAY = 25 * 3_600_000
const HOURLY = new Set(['15:806', '60:806', '1:805'])

/** The confirmed switch (Z04) for this supply says Z32, and nothing received about the point says otherwise. */
async function isConfirmedDaily(input: {
  companyId: string; actorUserId: string; environment: 'test' | 'production'; match: SeriesMatch; period: { start: string }
}): Promise<boolean> {
  const { companyId, actorUserId, environment, match } = input
  const readset = await readDatedSourceMeasurements({ companyId, actorUserId, environment, cutoffAt: new Date().toISOString() })
  if (readset.unresolvedSources) return false
  const confirmed = readset.sources.flatMap(source => source.objects).find(({ disposition, business }) => disposition === 'accepted'
    && business?.owner === 'inbound-z04-switch-confirmation-v1' && business.companyId === companyId && business.environment === environment
    && business.meteringPointId === match.meteringPointId && business.customerId === match.customerId
    && Date.parse(String((business.effectiveFrom as { utc?: unknown } | null)?.utc)) <= Date.parse(input.period.start))
  if (!confirmed) return false
  return readset.versions.filter(({ wire }) => wire.object.objectId === confirmed.object.objectId && wire.object.identityAgency === confirmed.object.identityAgency)
    .every(version => version.measurements?.settlementMethod === 'Z32')
}

/** A series in hours or quarters holds one day (UTL-04), when the point is settled per day (Z32). Without proof nothing is refused. */
async function isLongerThanDay(input: {
  companyId: string; actorUserId: string; environment: 'test' | 'production'
  match: SeriesMatch; period: { start: string; end: string }; resolution: string | null; resolutionFormat: string | null
}): Promise<boolean> {
  const { match, period } = input
  if (!HOURLY.has(`${input.resolution}:${input.resolutionFormat}`)) return false
  if (Date.parse(period.end) - Date.parse(period.start) <= LONGEST_DAY || !match.meteringPointId || !match.customerId || !match.siteId) return false
  const structure = await readQualifiedCustomerStructure({
    companyId: input.companyId, actorUserId: input.actorUserId, environment: input.environment,
    customerId: match.customerId, siteId: match.siteId, meteringPointId: match.meteringPointId,
    periodStart: period.start, periodEnd: period.start,
  }).catch(() => null)
  if (structure?.status === 'selected') return structure.fields.settlementMethod === 'Z32'
  return isConfirmedDaily(input).catch(() => false)
}

/** Adds the first reason to refuse each series: wrong sender, then outside the supply, then more than one day. */
export async function addE66SeriesBasis(input: {
  companyId: string; actorUserId: string; environment: 'test' | 'production'; service: boolean
  matches: SeriesMatch[]; facts: UtiltsRuntimeFactProjection['facts']
  periods: ReadonlyMap<string, { start: string; end: string }>
  read: ReadE66SeriesBasis; mayRead?: () => boolean
}): Promise<void> {
  const known = input.matches.flatMap(match => match.transactionReference && match.meteringPointId
    ? [{ match, transactionId: match.transactionReference, meteringPointId: match.meteringPointId }] : [])
  if (!known.length) return
  const basis = new Map((await input.read(known.map(({ transactionId, meteringPointId }) => ({
    transactionId, meteringPointId,
    start: input.periods.get(transactionId)?.start ?? null, end: input.periods.get(transactionId)?.end ?? null,
  })))).map(row => [row.transactionId, row]))
  for (const { match, transactionId } of known) {
    const own = basis.get(transactionId), period = input.periods.get(transactionId)
    if (own?.foreignSender) match.basisIssue = 'sender_not_grid_owner'
    else if (own?.outsideSupply) match.basisIssue = 'outside_supply'
    else if (!input.service && period && (input.mayRead?.() ?? true)) {
      const transaction = input.facts.transactions.find(row => row.transactionId === transactionId)
      if (transaction && await isLongerThanDay({ ...input, match, period, resolution: transaction.resolution, resolutionFormat: transaction.resolutionFormat }))
        match.basisIssue = 'longer_than_day'
    }
  }
}
