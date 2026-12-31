import type { E66BasisIssue, E66BasisUnclear } from '@/lib/ediel/utilts/e66SeriesBasis'
import { settlementRecipientReview } from '@/lib/ediel/utilts/settlementRecipientReview'
import { matchesSentE73Reply } from '@/lib/ediel/utilts/e73ReplyBinding'
import {prepareSourceAckDraft, readRetainedE66FileAck} from '@/lib/ediel/ack/prepareSourceAckDraft'
// Extracted from utiltsDataRequest.ts; keep public imports on the facade module.



import { outgoingE66Messages } from '@/lib/ediel/utilts/canonicalObservationScope'
import { e66PrecisionHolds } from '@/lib/ediel/utilts/quantityPrecision'
import { runUtiltsRuntimeForMessage, utiltsRuntimeSegments, type UtiltsRuntimeFactProjection, type UtiltsRuntimeResult } from '@/lib/ediel/utiltsEngine'
import { localEdifactDateTimeToUtc, parseEdifactTimezoneOffsetFromSegments } from '@/lib/ediel/utilts/timezone'
import { stockholmDateForInstant, strictIsoDate } from '@/lib/time/stockholm'
import { historicalRequestOwner, type E66SupplyRead } from '../utilts/e66SupplyPeriod'
import { supabaseService } from '@/lib/supabase/service'
import { tenantDb } from '@/lib/supabase/tenantDb'
import { createEdielMessageEvent, linkEdielMessage } from '@/lib/ediel/db'
import { createCanonicalAckMessage } from '@/lib/ediel/core/kernel'
import { createOutboxItem } from '@/lib/ediel/outbox/createOutboxItem'
import { formatErrorMessage } from '@/lib/errors'


import { findOpenOutboundBySource, syncGridOwnerDataRequestFromOutbound, applyEdielOutboundProviderStatus } from '@/lib/cis/db'
import type { GridOwnerDataRequestRow, MeteringValueRow, OutboundRequestRow } from '@/lib/cis/types'
import type { EdielMessageRow } from '@/lib/ediel/types'


import { findE66GridOwnerDataRequest, findMatchingGridOwnerDataRequest, matchE66Points, matchMeteringPointForEdielMessage, matchMeteringPointIdByIdentifier, matchSiteAndCustomerForMeteringPoint, type E66RequestReferenceIssue } from '@/lib/ediel/matching'
import { utiltsTgtSelections, utiltsTgtReplyCase, getUtiltsAckTransactionTargets, shouldUseTransactionScopedPositiveAperak, type EdielAckScope, type EdielAperakApplicationError } from '@/lib/ediel/ack'
import { ingestBoundUtiltsMetering, createBoundUtiltsBilling } from '@/lib/ediel/utilts/consumptionSinks'
import { finalizeUtiltsTransactionAck, resolveUtiltsTransactionId, type UtiltsTransactionPersistenceResult } from '@/lib/ediel/utilts/transactionPersistence'
import type { UtiltsTransactionDisposition } from '@/lib/ediel/utiltsEngine'
import { segmentComposite, tokenizeEdifact } from '@/lib/ediel/core/edifactTokenizer'
import {physicalUtiltsReference} from '@/lib/ediel/utilts/physicalReference'

export type UtiltsProcessResult = {
  message: EdielMessageRow
  matchedDataRequest: GridOwnerDataRequestRow | null
  ackIds: string[]
  internalReviewRequired?: boolean
  separatePeakReview?: 'energy_recorded' | 'held'
  outboundRequestId?: string | null
  ingestedMeterValueId?: string | null
  ingestedMeterValueIds?: string[]
  billingUnderlayId?: string | null
  durableQualificationCommitted?: true
}

export function ensureJson(value: unknown): Record<string, unknown> {
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    return value as Record<string, unknown>
  }
  return {}
}

export function stringOrNull(value: unknown): string | null {
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : null
}

export function numberOrNull(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (typeof value === 'string' && value.trim().length > 0) {
    const parsed = Number(value.replace(',', '.'))
    return Number.isFinite(parsed) ? parsed : null
  }
  return null
}

export function normalizedIso(value: string | null): string | null {
  if (!value) return null
  const trimmed = value.trim()
  if (!trimmed) return null

  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return `${trimmed}T00:00:00`
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(trimmed)) return trimmed

  const parsed = new Date(trimmed)
  if (Number.isNaN(parsed.getTime())) return trimmed
  return parsed.toISOString()
}

export function monthAndYearFromPeriod(periodStart: string | null, periodEnd: string | null): {
  month: number | null
  year: number | null
} {
  const value = periodEnd ?? periodStart
  if (!value) return { month: null, year: null }

  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return { month: null, year: null }

  return {
    month: date.getUTCMonth() + 1,
    year: date.getUTCFullYear(),
  }
}

export type UtiltsMeteringSeriesItem = {
  sourceOrder: number
  quantity: number
  readAt: string
  periodStart: string | null
  periodEnd: string | null
  readingType: unknown
  qualityCode: string | null
  transactionReference: string | null
  externalMeteringPointId: string | null
  externalGridAreaId: string | null
  rawItem: Record<string, unknown>
}

export type UtiltsTransactionMatch = {
  transactionReference: string | null
  externalMeteringPointId: string | null
  externalGridAreaId: string | null
  meteringPointId: string | null
  customerId: string | null
  siteId: string | null
  gridOwnerId: string | null
  matchStatus: 'matched' | 'unmatched' | 'not_applicable'
  /** Why the series is refused although the point is known. */
  basisIssue?: E66BasisIssue
  basisUnclear?: E66BasisUnclear
}

export function arrayFromCandidate(value: unknown): unknown[] {
  return Array.isArray(value) ? value : []
}

export function extractSeriesCandidates(payload: Record<string, unknown>): unknown[] {
  const keys = [
    'values',
    'meteringValues',
    'metering_values',
    'readings',
    'series',
    'timeSeries',
    'time_series',
    'intervals',
    'intervalValues',
    'interval_values',
  ]

  for (const key of keys) {
    const candidate = arrayFromCandidate(payload[key])
    if (candidate.length > 0) return candidate
  }

  return []
}

export function readSeriesQuantity(item: Record<string, unknown>): number | null {
  return (
    numberOrNull(item.quantity) ??
    numberOrNull(item.valueKwh) ??
    numberOrNull(item.value_kwh) ??
    numberOrNull(item.value) ??
    numberOrNull(item.kwh) ??
    numberOrNull(item.energy)
  )
}

export function readSeriesTimestamp(item: Record<string, unknown>, fallback: Record<string, unknown>, message: EdielMessageRow): string | null {
  return (
    normalizedIso(stringOrNull(item.readAt)) ??
    normalizedIso(stringOrNull(item.read_at)) ??
    normalizedIso(stringOrNull(item.timestamp)) ??
    normalizedIso(stringOrNull(item.time)) ??
    normalizedIso(stringOrNull(item.registrationTime)) ??
    normalizedIso(stringOrNull(item.registration_time)) ??
    normalizedIso(stringOrNull(item.periodEnd)) ??
    normalizedIso(stringOrNull(item.period_end)) ??
    stringOrNull(fallback.readAt) ??
    message.message_received_at ??
    message.created_at
  )
}

// AV09 / AV11. A projected code or scalar fallback cannot turn a
// bilateral series or forecast into a metering reading.
type PrecisionScope = { allowed?: Set<string> }
function physicalMessageCode(message: EdielMessageRow, precision?: PrecisionScope) {
  if (message.raw_payload == null) return undefined
  try {
    const { segments, una } = tokenizeEdifact(message.raw_payload)
    const headers = segments.filter(segment => segment.tag === 'BGM')
    const code = headers.length === 1 ? segmentComposite(headers[0], 1, una)[0]?.trim().toUpperCase() || null : null
    if (code === 'E66' && precision) {
      for (const { transactions } of outgoingE66Messages(segments, una)) {
        const ids = new Set<string>()
        const excluded = new Set<string>()
        let held = false
        for (const tx of transactions) {
          const invalid = e66PrecisionHolds(tx, una).size > 0
          if (invalid) held = true
          if (!tx.transactionId) continue
          if (invalid || ids.has(tx.transactionId)) excluded.add(tx.transactionId)
          ids.add(tx.transactionId)
        }
        // Once any original is held, only uniquely identified siblings may
        // contribute. Scalar values have no independently proven owner.
        if (held) precision.allowed = new Set([...ids].filter(id => !excluded.has(id)))
      }
    }
    return code
  } catch { return null }
}

function canProjectReadings(message: EdielMessageRow, projectedCode: unknown, precision: PrecisionScope) {
  if (!shouldIngestMeteringValue(message)) return false
  const code = message.message_code?.toUpperCase()
  if (projectedCode != null && stringOrNull(projectedCode)?.toUpperCase() !== code) return false
  const physical = physicalMessageCode(message, precision)
  return physical === undefined || physical === code
}

function manualS07(message: EdielMessageRow, projectedCode?: unknown) {
  return [message.message_code, projectedCode].some(code => stringOrNull(code)?.toUpperCase() === 'S07')
    || physicalMessageCode(message) === 'S07'
}

export function itemToUtiltsSeriesItem(params: {
  item: unknown
  index: number
  fallback: Record<string, unknown>
  message: EdielMessageRow
}): UtiltsMeteringSeriesItem | null {
  const precision: PrecisionScope = {}
  return canProjectReadings(params.message, params.fallback.messageCode, precision) && !precision.allowed ? projectSeriesItem(params) : null
}

function projectSeriesItem(params: Parameters<typeof itemToUtiltsSeriesItem>[0]): UtiltsMeteringSeriesItem | null {
  if (!params.item || typeof params.item !== 'object' || Array.isArray(params.item)) return null
  const rawItem = params.item as Record<string, unknown>
  const quantity = readSeriesQuantity(rawItem)
  if (quantity === null) return null

  const periodStart =
    normalizedIso(stringOrNull(rawItem.periodStart)) ??
    normalizedIso(stringOrNull(rawItem.period_start)) ??
    normalizedIso(stringOrNull(rawItem.start)) ??
    stringOrNull(params.fallback.periodStart)

  const periodEnd =
    normalizedIso(stringOrNull(rawItem.periodEnd)) ??
    normalizedIso(stringOrNull(rawItem.period_end)) ??
    normalizedIso(stringOrNull(rawItem.end)) ??
    stringOrNull(params.fallback.periodEnd)

  const readAt = readSeriesTimestamp(rawItem, params.fallback, params.message)
  if (!readAt) return null

  return {
    sourceOrder: numberOrNull(rawItem.sourceOrder) ?? numberOrNull(rawItem.source_order) ?? params.index,
    quantity,
    readAt,
    periodStart,
    periodEnd,
    readingType: rawItem.readingType ?? rawItem.reading_type ?? params.fallback.readingType,
    qualityCode:
      stringOrNull(rawItem.qualityCode) ??
      stringOrNull(rawItem.quality_code) ??
      stringOrNull(params.fallback.qualityCode),
    transactionReference: transactionReferenceFromObject(rawItem) ?? transactionReferenceFromObject(params.fallback),
    externalMeteringPointId: externalMeteringPointFromObject(rawItem) ?? externalMeteringPointFromObject(params.fallback),
    externalGridAreaId: externalGridAreaFromObject(rawItem) ?? externalGridAreaFromObject(params.fallback),
    rawItem,
  }
}

export function dateAddMinutes(value: string | null, minutes: number): string | null {
  if (!value) return null
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return value
  return new Date(date.getTime() + minutes * 60000).toISOString()
}

export function resolutionMinutes(value: unknown): number | null {
  const raw = typeof value === 'string' ? value.trim().toUpperCase() : ''
  if (raw === 'PT15M') return 15
  if (raw === 'PT60M') return 60
  const parsed = numberOrNull(value)
  return parsed && parsed > 0 ? parsed : null
}

export function transactionReferenceFromObject(value: Record<string, unknown>): string | null {
  return (
    physicalUtiltsReference(value.transactionReference) ??
    physicalUtiltsReference(value.transaction_reference) ??
    physicalUtiltsReference(value.transactionId) ??
    physicalUtiltsReference(value.transaction_id)
  )
}

export function externalMeteringPointFromObject(value: Record<string, unknown>): string | null {
  return (
    stringOrNull(value.meterPointId) ??
    stringOrNull(value.meteringPointId) ??
    stringOrNull(value.externalMeteringPointId) ??
    stringOrNull(value.external_metering_point_id)
  )
}

export function externalGridAreaFromObject(value: Record<string, unknown>): string | null {
  return (
    stringOrNull(value.gridAreaId) ??
    stringOrNull(value.externalGridAreaId) ??
    stringOrNull(value.external_grid_area_id)
  )
}

export function readTransactionMatches(payload: Record<string, unknown>): UtiltsTransactionMatch[] {
  const value = payload.utiltsTransactionMatches
  if (!Array.isArray(value)) return []

  return value.flatMap((item) => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) return []
    const row = item as Record<string, unknown>
    const status = stringOrNull(row.matchStatus)
    return [{
      transactionReference: transactionReferenceFromObject(row),
      externalMeteringPointId: externalMeteringPointFromObject(row),
      externalGridAreaId: externalGridAreaFromObject(row),
      meteringPointId: stringOrNull(row.meteringPointId),
      customerId: stringOrNull(row.customerId),
      siteId: stringOrNull(row.siteId),
      gridOwnerId: stringOrNull(row.gridOwnerId),
      matchStatus: status === 'matched' || status === 'not_applicable' ? status : 'unmatched',
    }]
  })
}

export function matchForSeriesItem(item: UtiltsMeteringSeriesItem, matches: readonly UtiltsTransactionMatch[]): UtiltsTransactionMatch | null {
  if (matches.length === 0) return null
  if (item.transactionReference) {
    const byTransaction = matches.find((match) => match.transactionReference === item.transactionReference)
    if (byTransaction) return byTransaction
  }
  if (item.externalMeteringPointId) {
    const byMeteringPoint = matches.find((match) => match.externalMeteringPointId === item.externalMeteringPointId)
    if (byMeteringPoint) return byMeteringPoint
  }
  return null
}

/** The real processor always supplies both decision arrays, even when empty.
 * Runtime markers also prevent older/corrupt runtime payloads from masquerading
 * as the pre-runtime scalar/series format understood by the extraction helpers.
 */
function hasUtiltsTransactionDecisionContract(payload: Record<string, unknown>): boolean {
  return payload.engine === 'utilts_runtime' || payload.source === 'ediel_utilts_runtime' ||
    'utiltsTransactionDispositions' in payload || 'utiltsTransactionPersistenceResults' in payload
}

function eligibleUtiltsTransactionIds(payload: Record<string, unknown>): Set<string> {
  const transactions = arrayFromCandidate(payload.transactions).map((row, index) =>
    resolveUtiltsTransactionId(transactionReferenceFromObject(ensureJson(row)), index))
  const dispositions = arrayFromCandidate(payload.utiltsTransactionDispositions).map(ensureJson)
  const results = arrayFromCandidate(payload.utiltsTransactionPersistenceResults).map(ensureJson)
  return new Set(transactions.filter((id) => {
    if (transactions.filter(candidate => candidate === id).length !== 1) return false
    const decisions = dispositions.filter(row => physicalUtiltsReference(row.transactionId) === id)
    const persisted = results.filter(row => physicalUtiltsReference(row.transactionId) === id)
    return decisions.length === 1 && persisted.length === 1 &&
      decisions[0].disposition === 'accepted' && decisions[0].responseType === 'positive_aperak' &&
      persisted[0].disposition === 'accepted' && persisted[0].responseType === 'positive_aperak' &&
      persisted[0].persistenceStatus === 'persisted'
  }))
}

/** Pure pre-persistence projection used to inspect normalized runtime facts.
 * Parsing quantities is not authority to write them; sinks use the gated
 * extractUtiltsMeteringSeries entry point below.
 */
export function flattenUtiltsTransactionSeries(payload: Record<string, unknown>, message: EdielMessageRow): UtiltsMeteringSeriesItem[] {
  const precision: PrecisionScope = {}
  if (!canProjectReadings(message, payload.messageCode, precision)) return []
  return flattenTransactionSeries(payload, message, null, precision.allowed)
}

function flattenTransactionSeries(
  payload: Record<string, unknown>,
  message: EdielMessageRow,
  eligibleIds: ReadonlySet<string> | null,
  allowed?: ReadonlySet<string>,
): UtiltsMeteringSeriesItem[] {
  const transactions = arrayFromCandidate(payload.transactions)
  if (transactions.length === 0) return []

  const items: UtiltsMeteringSeriesItem[] = []
  for (const [transactionIndex, transaction] of transactions.entries()) {
    if (!transaction || typeof transaction !== 'object' || Array.isArray(transaction)) continue
    const rawTransaction = transaction as Record<string, unknown>
    if (allowed) {
      const id = transactionReferenceFromObject(rawTransaction)
      const aliases = [rawTransaction.transactionReference, rawTransaction.transaction_reference,
        rawTransaction.transactionId, rawTransaction.transaction_id]
      if (!id || !allowed.has(id) || aliases.some(value => value != null && value !== id)) continue
    }
    const quantities = arrayFromCandidate(rawTransaction.quantities)
    const transactionReference = eligibleIds
      ? resolveUtiltsTransactionId(transactionReferenceFromObject(rawTransaction), transactionIndex)
      : transactionReferenceFromObject(rawTransaction)
    if (eligibleIds && (!transactionReference || !eligibleIds.has(transactionReference))) continue
    const externalMeteringPointId = externalMeteringPointFromObject(rawTransaction)
    const externalGridAreaId = externalGridAreaFromObject(rawTransaction)
    const start = normalizedIso(stringOrNull(rawTransaction.deliveryPeriodStart) ?? stringOrNull(rawTransaction.periodStart)) ?? stringOrNull(payload.periodStart)
    const end = normalizedIso(stringOrNull(rawTransaction.deliveryPeriodEnd) ?? stringOrNull(rawTransaction.periodEnd)) ?? stringOrNull(payload.periodEnd)
    const minutes = resolutionMinutes(rawTransaction.resolution ?? payload.resolution)

    for (const [quantityIndex, quantityCandidate] of quantities.entries()) {
      if (!quantityCandidate || typeof quantityCandidate !== 'object' || Array.isArray(quantityCandidate)) continue
      const rawQuantity = quantityCandidate as Record<string, unknown>
      const quantity = readSeriesQuantity(rawQuantity)
      if (quantity === null) continue

      const periodStart = minutes && start ? dateAddMinutes(start, quantityIndex * minutes) : start
      const periodEnd = minutes && periodStart ? dateAddMinutes(periodStart, minutes) : end
      const readAt = periodEnd ?? normalizedIso(stringOrNull(rawTransaction.registrationTime)) ?? stringOrNull(payload.readAt) ?? message.message_received_at ?? message.created_at
      if (!readAt) continue

      items.push({
        sourceOrder: transactionIndex * 10000 + quantityIndex,
        quantity,
        readAt,
        periodStart,
        periodEnd,
        readingType: rawTransaction.readingType ?? payload.readingType,
        qualityCode: stringOrNull(rawQuantity.qualifier) ?? stringOrNull(rawTransaction.qualityCode) ?? stringOrNull(payload.qualityCode),
        transactionReference,
        externalMeteringPointId,
        externalGridAreaId,
        rawItem: {
          transaction: rawTransaction,
          quantity: rawQuantity,
        },
      })
    }
  }

  return items.sort((a, b) => a.sourceOrder - b.sourceOrder)
}

export function extractUtiltsMeteringSeries(
  normalizedPayload: Record<string, unknown>,
  message: EdielMessageRow
): UtiltsMeteringSeriesItem[] {
  const precision: PrecisionScope = {}
  if (!canProjectReadings(message, normalizedPayload.messageCode, precision)) return []
  return projectMeteringSeries(normalizedPayload, message, precision.allowed)
}

function projectMeteringSeries(normalizedPayload: Record<string, unknown>, message: EdielMessageRow, allowed?: ReadonlySet<string>): UtiltsMeteringSeriesItem[] {
  const transactionSeries = flattenTransactionSeries(
    normalizedPayload,
    message,
    hasUtiltsTransactionDecisionContract(normalizedPayload) ? eligibleUtiltsTransactionIds(normalizedPayload) : null,
    allowed,
  )
  // Never recover excluded runtime quantities from message-level totals/series:
  // these do not prove which persisted physical transaction owns each value.
  if (allowed || hasUtiltsTransactionDecisionContract(normalizedPayload) || transactionSeries.length > 0) return transactionSeries

  const candidates = extractSeriesCandidates(normalizedPayload)
  const series = candidates
    .map((item, index) => projectSeriesItem({ item, index, fallback: normalizedPayload, message }))
    .filter((item): item is UtiltsMeteringSeriesItem => Boolean(item))
    .sort((a, b) => a.sourceOrder - b.sourceOrder)

  if (series.length > 0) return series

  const quantity = numberOrNull(normalizedPayload.quantity)
  const readAt = stringOrNull(normalizedPayload.readAt) ?? message.message_received_at ?? message.created_at
  if (quantity === null || !readAt) return []

  return [
    {
      sourceOrder: 0,
      quantity,
      readAt,
      periodStart: stringOrNull(normalizedPayload.periodStart),
      periodEnd: stringOrNull(normalizedPayload.periodEnd),
      readingType: normalizedPayload.readingType,
      qualityCode: stringOrNull(normalizedPayload.qualityCode),
      transactionReference: physicalUtiltsReference(normalizedPayload.transactionReference),
      externalMeteringPointId: stringOrNull(normalizedPayload.meterPointId) ?? stringOrNull(normalizedPayload.meteringPointId),
      externalGridAreaId: stringOrNull(normalizedPayload.gridAreaId),
      rawItem: normalizedPayload,
    },
  ]
}

export function totalQuantityFromMeteringSeries(normalizedPayload: Record<string, unknown>, message: EdielMessageRow): number | null {
  const precision: PrecisionScope = {}
  if (!canProjectReadings(message, normalizedPayload.messageCode, precision)) return null
  const series = projectMeteringSeries(normalizedPayload, message, precision.allowed)
  if (series.length === 0) return precision.allowed || hasUtiltsTransactionDecisionContract(normalizedPayload)
    ? null
    : numberOrNull(normalizedPayload.quantity)
  return series.reduce((sum, item) => sum + item.quantity, 0)
}

export function toMeteringReadingType(
  value: unknown
): 'consumption' | 'production' | 'estimated' | 'adjustment' {
  const normalized = typeof value === 'string' ? value.toLowerCase() : ''

  if (normalized.includes('production')) return 'production'
  if (normalized.includes('estimated')) return 'estimated'
  if (normalized.includes('adjust')) return 'adjustment'

  return 'consumption'
}

export function shouldIngestMeteringValue(message: EdielMessageRow): boolean {
  const code = String(message.message_code).toUpperCase()
  return code === 'E66' || code === 'E30'
}

export function shouldCreateBillingUnderlay(params: {
  dataRequest: GridOwnerDataRequestRow
  billingUnderlayId?: string | null
  quantity: number | null
}): boolean {
  if (params.dataRequest.request_scope !== 'billing_underlay') return false
  if (params.billingUnderlayId) return false
  return params.quantity !== null
}

export async function markDataRequestOutboundAcknowledged(params: {
  actorUserId: string
  dataRequestId: string
  externalReference: string | null
  edielMessageId: string
  normalizedPayload: Record<string, unknown>
}): Promise<OutboundRequestRow | null> {
  const candidates = await Promise.all([
    findOpenOutboundBySource({
      sourceType: 'grid_owner_data_request',
      sourceId: params.dataRequestId,
      requestType: 'meter_values',
    }),
    findOpenOutboundBySource({
      sourceType: 'grid_owner_data_request',
      sourceId: params.dataRequestId,
      requestType: 'billing_underlay',
    }),
  ])

  const outbound = candidates.find(Boolean)
  if (!outbound) return null

  if (!outbound.company_id) throw new Error('Utskickets bolag saknas för UTILTS-kvittensen.')
  const updatedOutbound = await applyEdielOutboundProviderStatus({
    actorUserId: params.actorUserId,
    companyId: outbound.company_id,
    outboundRequestId: outbound.id,
    gridOwnerRequestId: params.dataRequestId,
    status: 'acknowledged',
    externalReference: params.externalReference,
    responsePatch: {
      edielMessageId: params.edielMessageId,
      acknowledgedVia: 'inbound_utilts',
      normalizedMeteringPayload: params.normalizedPayload,
    },
  })

  await syncGridOwnerDataRequestFromOutbound({
    actorUserId: params.actorUserId,
    outboundRequest: updatedOutbound,
    extraResponsePayload: {
      edielMessageId: params.edielMessageId,
      acknowledgedVia: 'inbound_utilts',
      normalizedMeteringPayload: params.normalizedPayload,
    },
  })

  return updatedOutbound
}

export async function maybeIngestMeteringValue(params: {
  actorUserId: string
  customerId: string | null
  siteId: string | null
  meteringPointId: string | null
  gridOwnerId: string | null
  dataRequestId: string | null
  message: EdielMessageRow
  normalizedPayload: Record<string, unknown>
  boundOutcomes?: readonly UtiltsTransactionPersistenceResult[]
}): Promise<Array<Pick<MeteringValueRow, 'id'>>> {
  return ingestBoundUtiltsMetering(params, 'ids')
}

export async function maybeCreateBillingUnderlay(params: {
  actorUserId: string
  dataRequest: GridOwnerDataRequestRow
  customerId: string | null
  siteId: string | null
  meteringPointId: string | null
  gridOwnerId: string | null
  message: EdielMessageRow
  normalizedPayload: Record<string, unknown>
  boundOutcomes?: readonly UtiltsTransactionPersistenceResult[]
}) {
  return createBoundUtiltsBilling({ ...params, existingBillingUnderlayId: stringOrNull(ensureJson(params.dataRequest.response_payload).billingUnderlayId) })
}

async function e66ReplyMayQueue(source: EdielMessageRow): Promise<boolean> {
  const rpc = supabaseService.rpc.bind(supabaseService) as unknown as (
    name: 'gridex_e66_reply_may_queue_v1', args: { p_company: string | null; p_source: string },
  ) => PromiseLike<{ data: unknown; error: { message: string } | null }>
  const { data, error } = await rpc('gridex_e66_reply_may_queue_v1', { p_company: source.company_id ?? null, p_source: source.id })
  if (error) throw new Error(`e66_reply_age_unavailable:${error.message}`)
  return data === true
}

type UtiltsAckRequest = {
  actorUserId: string
  sourceMessage: EdielMessageRow
  ackFamily: 'CONTRL' | 'APERAK' | 'UTILTS_ERR'
  outcome?: 'positive' | 'negative'
  messageText?: string | null
  applicationErrors?: readonly EdielAperakApplicationError[] | null
  ackScope?: EdielAckScope | null
  relatedTransactionReference?: string | null
  utiltsHeaderRejected?: boolean
  /** Answers already read for this file, family and actor. */
  savedAnswers?: Parameters<typeof prepareSourceAckDraft>[0]['savedAnswers']
}

export async function createAckIfMissing(params: UtiltsAckRequest) {
  // A prior draft can enter the outbox before the database finalizer is called.
  const source = params.sourceMessage
  const code = source.message_code
  if (params.ackFamily === 'APERAK' && params.outcome === 'positive'
    && source.direction === 'inbound' && source.message_family === 'UTILTS'
    && (code === 'E31' || (code === 'S01' && source.environment === 'production'))
    && settlementRecipientReview(source.raw_payload ?? '', code)) {
    throw new Error('utilts_settlement_recipient_review')
  }
  return persistUtiltsAck(params, await prepareSourceAckDraft(params))
}

async function persistUtiltsAck(params: UtiltsAckRequest, prepared: Awaited<ReturnType<typeof prepareSourceAckDraft>>) {
  const source = params.sourceMessage
  // Fynd 025: only an own unqueued draft (queueRepair) re-enters the queue
  // branch; every other existing original is returned untouched.
  if(prepared.kind==='existing'&&prepared.queueRepair!==true)return prepared.message
  // An E66 reply drafted before the transport step existed is never sent by a rerun.
  if(prepared.kind==='existing'&&source.message_code==='E66'&&!await e66ReplyMayQueue(source))return prepared.message

  const ackMessage = prepared.kind==='existing' ? prepared.message : await createCanonicalAckMessage({
    actorUserId: params.actorUserId,
    sourceMessage: params.sourceMessage,
    ackFamily: params.ackFamily,
    outcome: params.outcome,
    draft: prepared.draft,
  })

  // OPS-1811B-21: the kernel only creates the ACK original. Created, queued and durably
  // sent are separate facts; transport is recorded by the send path with its own receipt.
  // Queuing is its own fact: a fresh draft enters the outbox here, and a queue
  // failure is audited as blocked and propagated, never swallowed (#971).
  if (['draft', 'prepared', 'queued', 'failed'].includes(String(ackMessage.status))) {
    try {
      await createOutboxItem({
        actorUserId: params.actorUserId,
        message: ackMessage,
        sourceMessageId: params.sourceMessage.id,
        status: 'queued',
        queueOnlyIfInserted: true,
        payload: {
          createdBy: 'inbound_backend_automation',
          ackFamily: params.ackFamily,
          outcome: params.outcome ?? null,
          sourceMessageId: params.sourceMessage.id,
          messageFamily: params.sourceMessage.message_family,
          messageCode: params.sourceMessage.message_code,
        },
      })
    } catch (error) {
      await createEdielMessageEvent({
        actorUserId: params.actorUserId,
        edielMessageId: params.sourceMessage.id,
        eventType: 'manual_note',
        eventStatus: 'warning',
        message: `${params.ackFamily} skapades inte: outbox queue misslyckades: ${formatErrorMessage(error, 'okänt fel')}`,
        payload: {
          blockedBy: 'canonical_inbound_ack_guard',
          ackFamily: params.ackFamily,
          ackMessageId: ackMessage.id,
          sourceMessageId: params.sourceMessage.id,
          messageFamily: params.sourceMessage.message_family,
          messageCode: params.sourceMessage.message_code,
          ackScope: params.ackScope ?? null,
          relatedTransactionReference: params.relatedTransactionReference ?? null,
        },
      })
      throw error
    }
  }

  // A repaired existing draft was already recorded as created.
  if (prepared.kind !== 'existing') await createEdielMessageEvent({
    actorUserId: params.actorUserId,
    edielMessageId: params.sourceMessage.id,
    eventType: 'created',
    eventStatus: 'info',
    message: `${params.ackFamily}-kvittens skapad via canonical kernel; inte skickad.`,
    payload: {
      ackFamily: params.ackFamily,
      transportState: 'not_sent',
      ackMessageId: ackMessage.id,
      outcome: params.outcome ?? null,
      ackScope: params.ackScope ?? null,
      relatedTransactionReference: params.relatedTransactionReference ?? null,
    },
  })

  return ackMessage
}

export function normalizeTgtCaseCode(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const code = value.trim().toUpperCase()
  return code.length > 0 ? code : null
}

export function readTgtCaseCodeFromObject(value: unknown): string | null {
  const cases = utiltsTgtSelections(value)
  return cases.size === 1 ? [...cases][0] : null
}

export function readTgtCaseCodeFromMessageContext(message: EdielMessageRow): string | null {
  const cases = utiltsTgtSelections(message.parsed_payload, message.validation_report)
  return cases.size === 1 ? [...cases][0] : null
}

export async function resolveActiveUtiltsTgtCaseCodeFromRuns(companyId: string, requested?: string): Promise<string | null> {
  type ScopedSelect = ReturnType<ReturnType<typeof supabaseService.from>['select']>
  const query = tenantDb(companyId).from('ediel_test_runs')
    .select('company_id,environment,test_suite,status,test_case_code,is_stale,completed_at', { count: 'exact' }) as ScopedSelect
  const { data: runs, count, error } = await query.eq('environment', 'test')
    .eq('test_suite', 'UTILTS').in('status', ['draft', 'running'])
  if (error) throw error
  if (!runs || runs.length !== count) return null
  // Same active states as verifyUtiltsTestRunForAckOverride. A second possible
  // run is not evidence that the first (most recently created) run applies.
  const active: (string | null)[] = []
  for (const run of runs) {
    if (!run || typeof run !== 'object' || !('company_id' in run) || !('environment' in run) ||
      !('test_suite' in run) || !('status' in run) || !('test_case_code' in run)) return null
    if (!('is_stale' in run) || !('completed_at' in run)) return null
    if (run.is_stale !== false || run.completed_at !== null) continue
    if (run.company_id !== companyId || run.environment !== 'test' || run.test_suite !== 'UTILTS' ||
      (run.status !== 'running' && run.status !== 'draft')) continue
    const code = normalizeTgtCaseCode(run.test_case_code)
    if (!requested || code === requested) active.push(code)
  }
  return active.length === 1 ? active[0] : null
}

export async function resolveUtiltsRuntimeTestCaseCode(params: {
  sourceMessage: EdielMessageRow
  explicitTestCaseCode?: string | null
}): Promise<string | null> {
  const source = params.sourceMessage
  if (source.environment !== 'test' || source.message_family !== 'UTILTS') return null
  if (!source.company_id?.trim()) throw new Error('UTILTS testmeddelande saknar tenantkoppling')
  const cases = utiltsTgtSelections(source.parsed_payload, source.validation_report, { testCaseCode: params.explicitTestCaseCode })
  if (cases.size > 1) return null
  return resolveActiveUtiltsTgtCaseCodeFromRuns(source.company_id, [...cases][0])
}

export function isUtiltsBTestCaseMessage(message: EdielMessageRow, testCaseCode?: string | null): boolean {
  return !!utiltsTgtReplyCase(message, 'utilts_err', testCaseCode)
}

export function shouldCreatePositiveAperakPerTransaction(params: {
  sourceMessage: EdielMessageRow
  outcome?: string | null
  testCaseCode?: string | null
}): boolean {
  if (params.outcome !== 'positive') return false

  return shouldUseTransactionScopedPositiveAperak({
    sourceMessage: params.sourceMessage,
    testCaseCode: params.testCaseCode ?? null,
  })
}

export function sourceRequestsApplicationAcknowledgement(sourceMessage: EdielMessageRow): boolean {
  const bgm = tokenizeEdifact(sourceMessage.raw_payload).segments.find((segment) => segment.tag === 'BGM')
  return String(bgm?.elements[4] ?? '').trim().toUpperCase() === 'AB'
}

/** The national errors that the reply for one series carries. An error without a reference applies to every series. */
export function utiltsSeriesReplyErrors(
  ackPlan: Pick<ReturnType<typeof runUtiltsRuntimeForMessage>['ackPlan'], 'utiltsErrDetails' | 'aperakApplicationErrors'>,
  transactionReference: string,
) {
  const own = (item: { referenceNumber?: string | null; lineItemReference?: string | null }) => {
    const reference = physicalUtiltsReference(item.referenceNumber ?? item.lineItemReference)
    return reference === null || reference === transactionReference
  }
  return {
    codes: ackPlan.utiltsErrDetails.filter(own).map(detail => detail.code),
    applicationErrors: ackPlan.aperakApplicationErrors.filter(own),
  }
}

export async function createUtiltsRuntimeAcks(params: {
  /** Durable E66 replies can stop between series. Their next read selects unfinalized rows. */
  waitingReplyDeadline?: number
  pointCheckpoint?: () => Promise<void>
  actorUserId: string
  sourceMessage: EdielMessageRow
  ackPlan: ReturnType<typeof runUtiltsRuntimeForMessage>['ackPlan']
  transactionDispositions?: readonly UtiltsTransactionDisposition[]
  testCaseCode?: string | null
}) {
  const createdIds: string[] = []
  const expired = () => params.waitingReplyDeadline !== undefined && Date.now() >= params.waitingReplyDeadline
  const fileReply = async (input: UtiltsAckRequest & {
    ackFamily: 'CONTRL' | 'APERAK'; outcome: 'positive' | 'negative'
  }) => {
    if (params.waitingReplyDeadline === undefined || input.sourceMessage.message_code !== 'E66') return createAckIfMissing(input)
    // This reading belongs only to this source, actor and file-level reply.
    const savedAnswers = {}
    const retained = await readRetainedE66FileAck({ ...input, expired, savedAnswers })
    if (expired()) return null
    if (retained) return persistUtiltsAck(input, retained)
    return createAckIfMissing({ ...input, savedAnswers })
  }
  const mayStartSeries = async () => {
    if (expired()) return false
    // Saving a checkpoint can itself consume the remaining time.
    if (params.pointCheckpoint) await params.pointCheckpoint()
    return !expired()
  }
  const transactionDispositions = params.transactionDispositions ?? []
  const hasSyntaxRejection = transactionDispositions.some((item) => item.disposition === 'syntax_rejected')
  const headerRejection = !hasSyntaxRejection ? params.ackPlan.utiltsHeaderRejection : undefined
  if (headerRejection && (!params.ackPlan.shouldSendAperak || params.ackPlan.aperakOutcome !== 'negative'
    || params.ackPlan.shouldSendUtiltsErr || params.ackPlan.contrlOutcome !== 'positive'
    || headerRejection.applicationErrors.length === 0
    || transactionDispositions.some(item => item.disposition !== 'guide_rejected' || item.responseType !== 'negative_aperak'))) {
    throw new Error('utilts_header_ack_plan_inconsistent')
  }

  if (expired()) return createdIds
  if (params.ackPlan.shouldSendContrl && params.ackPlan.contrlOutcome) {
    const contrl = await fileReply({
      actorUserId: params.actorUserId,
      sourceMessage: params.sourceMessage,
      ackFamily: 'CONTRL',
      outcome: params.ackPlan.contrlOutcome,
      messageText: params.ackPlan.reason,
    })
    if (!contrl) return createdIds
    createdIds.push(contrl.id)
  }

  if (expired()) return createdIds
  if (headerRejection) {
    const companyId = stringOrNull(params.sourceMessage.company_id)
    if (!companyId) throw new Error('UTILTS huvudkvittens saknar tenantkoppling')
    const aperak = await fileReply({
      actorUserId: params.actorUserId, sourceMessage: params.sourceMessage,
      ackFamily: 'APERAK', outcome: 'negative', messageText: params.ackPlan.reason,
      applicationErrors: headerRejection.applicationErrors, ackScope: 'message',
      relatedTransactionReference: null, utiltsHeaderRejected: true,
    })
    if (!aperak) return createdIds
    createdIds.push(aperak.id)
    // A resumed turn reuses this message-level APERAK. Only unfinished
    // series are linked to it, and each link has its own durable receipt.
    for (const [index, disposition] of transactionDispositions.entries()) {
      if (!await mayStartSeries()) break
      await finalizeUtiltsTransactionAck({ companyId, environment: params.sourceMessage.environment,
        sourceMessageId: params.sourceMessage.id,
        transactionId: resolveUtiltsTransactionId(disposition.transactionId, index),
        responseType: 'negative_aperak', responseMessageId: aperak.id })
    }
    return createdIds
  }
  if (transactionDispositions.length > 0 && !hasSyntaxRejection) {
    const companyId = stringOrNull(params.sourceMessage.company_id)
    if (!companyId) throw new Error('UTILTS transaktionskvittens saknar tenantkoppling')

    // The answers to the other series of the file are read once per call. A series that is
    // answered here is read again, and the database refuses a second answer in any case.
    const read = new Map<string, { savedAnswers: NonNullable<Parameters<typeof createAckIfMissing>[0]['savedAnswers']>; answered: Set<string> }>()
    // A file that is answered a few series at a time does not read the answers to all its other series.
    const references = params.pointCheckpoint
      ? transactionDispositions.map((item, index) => resolveUtiltsTransactionId(item.transactionId, index)) : undefined
    const savedAnswersFor = (family: 'APERAK' | 'UTILTS_ERR', reference: string) => {
      let own = read.get(family)
      if (!own || own.answered.has(reference)) read.set(family, own = { savedAnswers: { references }, answered: new Set() })
      own.answered.add(reference)
      return own.savedAnswers
    }

    for (const [dispositionIndex, disposition] of transactionDispositions.entries()) {
      if (!await mayStartSeries()) break
      // Unknown internal evidence is not a national rejection and must never
      // fall through to positive APERAK, even when the sender requested one.
      if (disposition.disposition === 'internal_review' || disposition.responseType === 'none') continue
      const transactionReference = resolveUtiltsTransactionId(
        disposition.transactionId,
        dispositionIndex,
      )

      if (disposition.disposition === 'processability_rejected') {
        // Match disposition attribution: unreferenced functional issues apply to
        // every transaction, so keep those codes on each transaction-scoped ERR.
        const { codes } = utiltsSeriesReplyErrors(params.ackPlan, transactionReference)
        const utiltsErr = await createAckIfMissing({
          actorUserId: params.actorUserId,
          sourceMessage: params.sourceMessage,
          ackFamily: 'UTILTS_ERR',
          outcome: 'negative',
          messageText: (codes.length > 0 ? codes : ['E14']).join('|'),
          ackScope: 'transaction',
          relatedTransactionReference: transactionReference,
          savedAnswers: savedAnswersFor('UTILTS_ERR', transactionReference),
        })
        createdIds.push(utiltsErr.id)
        await finalizeUtiltsTransactionAck({
          companyId,
          environment: params.sourceMessage.environment,
          sourceMessageId: params.sourceMessage.id,
          transactionId: transactionReference,
          responseType: 'utilts_err',
          responseMessageId: utiltsErr.id,
        })
        continue
      }

      if (disposition.disposition === 'guide_rejected') {
        const { applicationErrors } = utiltsSeriesReplyErrors(params.ackPlan, transactionReference)
        const aperak = await createAckIfMissing({
          actorUserId: params.actorUserId,
          sourceMessage: params.sourceMessage,
          ackFamily: 'APERAK',
          outcome: 'negative',
          messageText: params.ackPlan.reason,
          applicationErrors,
          ackScope: 'transaction',
          relatedTransactionReference: transactionReference,
          savedAnswers: savedAnswersFor('APERAK', transactionReference),
        })
        createdIds.push(aperak.id)
        await finalizeUtiltsTransactionAck({
          companyId,
          environment: params.sourceMessage.environment,
          sourceMessageId: params.sourceMessage.id,
          transactionId: transactionReference,
          responseType: 'negative_aperak',
          responseMessageId: aperak.id,
        })
        continue
      }

      if (params.ackPlan.shouldSendAperak || sourceRequestsApplicationAcknowledgement(params.sourceMessage)) {
        const aperak = await createAckIfMissing({
          actorUserId: params.actorUserId,
          sourceMessage: params.sourceMessage,
          ackFamily: 'APERAK',
          outcome: 'positive',
          messageText: 'OK',
          ackScope: 'transaction',
          relatedTransactionReference: transactionReference,
          savedAnswers: savedAnswersFor('APERAK', transactionReference),
        })
        createdIds.push(aperak.id)
        await finalizeUtiltsTransactionAck({
          companyId,
          environment: params.sourceMessage.environment,
          sourceMessageId: params.sourceMessage.id,
          transactionId: transactionReference,
          responseType: 'positive_aperak',
          responseMessageId: aperak.id,
        })
      }
    }
    return createdIds
  }

  // Legacy path without per-IDE dispositions. Check the tenant's active
  // run before creating a single draft. Never split by the number or order
  // of error codes, which need not correspond to the physical IDE groups.
  const targetsFor = async (reply: 'positive_aperak' | 'negative_aperak' | 'utilts_err') => {
    const source = params.sourceMessage
    if (hasSyntaxRejection || !source.company_id || !normalizeTgtCaseCode(params.testCaseCode)) return []
    const selected = utiltsTgtReplyCase(source, reply, params.testCaseCode)
    if (!selected || !await resolveActiveUtiltsTgtCaseCodeFromRuns(source.company_id, selected)) return []
    return getUtiltsAckTransactionTargets(source)
  }
  const splitIssues = <T extends { referenceNumber?: string | null; lineItemReference?: string | null }>(
    targets: ReturnType<typeof getUtiltsAckTransactionTargets>, issues: readonly T[],
  ) => {
    const ref = (issue: T) => physicalUtiltsReference(issue.referenceNumber) ?? physicalUtiltsReference(issue.lineItemReference)
    if (issues.some(issue => physicalUtiltsReference(issue.referenceNumber) !== null &&
      physicalUtiltsReference(issue.lineItemReference) !== null && issue.referenceNumber !== issue.lineItemReference)) return []
    if (issues.some(issue => ref(issue) !== null && !targets.some(target => target.reference === ref(issue)))) return []
    const groups = targets.map(({ reference }) => ({
      reference, own: issues.filter(issue => ref(issue) === null || ref(issue) === reference),
    }))
    return groups.every(group => group.own.length > 0) ? groups : []
  }

  if (params.ackPlan.shouldSendUtiltsErr) {
    const codes = params.ackPlan.utiltsErrCodes.length > 0 ? params.ackPlan.utiltsErrCodes : ['E14']
    const groups = splitIssues(await targetsFor('utilts_err'), params.ackPlan.utiltsErrDetails ?? [])
    const complete = groups.length && groups.every(group => group.own.every(detail => codes.includes(detail.code))) &&
      codes.every(code => groups.some(group => group.own.some(detail => detail.code === code)))
    const replies = complete ? groups.map(({ reference, own }) => ({
      ackScope: 'transaction' as const, relatedTransactionReference: reference, messageText: own.map(detail => detail.code).join('|'),
    })) : [{ messageText: codes.join('|') }]
    for (const reply of replies) {
      const utiltsErr = await createAckIfMissing({
        actorUserId: params.actorUserId, sourceMessage: params.sourceMessage,
        ackFamily: 'UTILTS_ERR', outcome: 'negative', ...reply,
      })
      createdIds.push(utiltsErr.id)
    }
  }

  if (params.ackPlan.shouldSendAperak && params.ackPlan.aperakOutcome) {
    const outcome = params.ackPlan.aperakOutcome
    const errors = params.ackPlan.aperakApplicationErrors
    const targets = await targetsFor(outcome === 'positive' ? 'positive_aperak' : 'negative_aperak')
    const groups = outcome === 'positive' ? targets.map(({ reference }) => ({ reference, own: errors }))
      : splitIssues(targets, errors ?? [])
    const replies = groups.length ? groups.map(({ reference, own }) => ({
      ackScope: 'transaction' as const, relatedTransactionReference: reference, applicationErrors: own,
    })) : [{ applicationErrors: errors }]
    for (const reply of replies) {
      const aperak = await createAckIfMissing({
        actorUserId: params.actorUserId, sourceMessage: params.sourceMessage,
        ackFamily: 'APERAK', outcome, messageText: params.ackPlan.reason, ...reply,
      })
      createdIds.push(aperak.id)
    }
  }

  return createdIds
}

type TenantMatchInput = {
  onPointReadError?: (point: string) => void
  mayReadPoints?: () => boolean
  message: EdielMessageRow
  facts: ReturnType<typeof runUtiltsRuntimeForMessage>['facts']
}

export function matchUtiltsTransactionsForTenant(params: TenantMatchInput & { mayReadPoints?: undefined }): Promise<UtiltsTransactionMatch[]>
export function matchUtiltsTransactionsForTenant(params: TenantMatchInput): Promise<UtiltsTransactionMatch[] | null>
export async function matchUtiltsTransactionsForTenant(params: TenantMatchInput): Promise<UtiltsTransactionMatch[] | null> {
  const companyId = stringOrNull(params.message.company_id)
  if (!companyId) return []

  const transactions = params.facts.transactions.length > 0
    ? params.facts.transactions
    : [{
        transactionId: params.facts.transactionId,
        meterPointId: params.facts.meterPointId,
        gridAreaId: params.facts.gridAreaId,
      }]

  const registry = params.onPointReadError && params.facts.messageCode === 'E66' && transactions.length > 1
    ? await matchE66Points({
        companyId, identifiers: transactions.flatMap(tx => stringOrNull(tx.meterPointId) ?? []),
        mayRead: params.mayReadPoints ?? (() => true), onPointReadError: params.onPointReadError,
      })
    : undefined
  if (registry === null) return null

  const matches: UtiltsTransactionMatch[] = []
  for (const [transactionIndex, transaction] of transactions.entries()) {
    const transactionReference = resolveUtiltsTransactionId(
      transaction.transactionId,
      transactionIndex,
    )
    const externalMeteringPointId = stringOrNull(transaction.meterPointId)
    const externalGridAreaId = stringOrNull(transaction.gridAreaId)
    const registered = externalMeteringPointId ? registry?.get(externalMeteringPointId) : undefined
    let meteringPointId: string | null
    if (registry) {
      meteringPointId = registered?.meteringPointId ?? null
    } else if (!externalMeteringPointId) {
      meteringPointId = transactions.length === 1 ? stringOrNull(params.message.metering_point_id) : null
    } else {
      try {
        meteringPointId = await matchMeteringPointIdByIdentifier({
          companyId, identifiers: [externalMeteringPointId], requireUnique: params.facts.messageCode === 'E66',
        })
      } catch (error) {
        if (!params.onPointReadError || params.facts.messageCode !== 'E66' ||
          (error && typeof error === 'object' && 'code' in error && error.code === '42501')) throw error
        params.onPointReadError(externalMeteringPointId)
        meteringPointId = null
      }
    }
    const siteAndCustomer = registered ?? (meteringPointId
      ? await matchSiteAndCustomerForMeteringPoint({ meteringPointId, companyId })
      : null)

    matches.push({
      transactionReference,
      externalMeteringPointId,
      externalGridAreaId,
      meteringPointId,
      customerId: siteAndCustomer?.customerId ?? null,
      siteId: siteAndCustomer?.siteId ?? null,
      gridOwnerId: siteAndCustomer?.gridOwnerId ?? null,
      matchStatus: externalMeteringPointId ? (meteringPointId ? 'matched' : 'unmatched') : 'not_applicable',
    })
  }

  return matches
}

export function allUtiltsTransactionMeteringPointsMatched(matches: readonly UtiltsTransactionMatch[]): boolean {
  const relevant = matches.filter((match) => Boolean(match.externalMeteringPointId))
  return relevant.length > 0 && relevant.every((match) => Boolean(match.meteringPointId))
}

export type SentE73Period = {from: string; until: string}

/** Matching reads only parsed facts and the header timezone verdict: the pure
 * fact projection, or (compatibility) a full runtime result for the source. */
type UtiltsMatchingFacts = Pick<UtiltsRuntimeFactProjection, 'facts' | 'timezoneInvalid'>

function utiltsMatchingFacts(source: UtiltsRuntimeFactProjection | UtiltsRuntimeResult): UtiltsMatchingFacts {
  return 'timezoneInvalid' in source ? source : {
    facts: source.facts,
    timezoneInvalid: source.validation.issues.some(issue => issue.code === 'UTILTS_TIMEZONE_INVALID'),
  }
}

function readE66DeliveryPeriods(source: UtiltsMatchingFacts) {
  if (source.timezoneInvalid) return null
  const timezone = parseEdifactTimezoneOffsetFromSegments(utiltsRuntimeSegments(source.facts))
  if (!timezone || source.facts.transactions.length === 0) return null

  const periods = source.facts.transactions.flatMap(transaction => {
    if (transaction.deliveryPeriodFormat !== '719') return []
    const start = localEdifactDateTimeToUtc(transaction.deliveryPeriodStart, timezone)
    const end = localEdifactDateTimeToUtc(transaction.deliveryPeriodEnd, timezone)
    return start && end && start < end ? [{start, end}] : []
  })
  return periods.length===source.facts.transactions.length ? periods : null
}

/** The delivery period of every series that can be read on its own. */
export function e66SeriesPeriods(source: UtiltsMatchingFacts): ReadonlyMap<string, { start: string; end: string }> {
  return new Map(source.facts.transactions.flatMap(({ transactionId }) => {
    const [period] = transactionId ? readE66DeliveryPeriods(transactionFacts(source, id => id === transactionId)) ?? [] : []
    return transactionId && period ? [[transactionId, period] as const] : []
  }))
}

function transactionFacts(source: UtiltsMatchingFacts, keep: (id: string) => boolean): UtiltsMatchingFacts {
  return { ...source, facts: { ...source.facts,
    transactions: source.facts.transactions.filter(row => row.transactionId && keep(row.transactionId)) } }
}

function transactionsWithin(source: UtiltsMatchingFacts, period: SentE73Period): string[] {
  return source.facts.transactions.flatMap(({ transactionId }) => {
    const delivered = transactionId ? readE66DeliveryPeriods(transactionFacts(source, id => id === transactionId)) : null
    return transactionId && delivered?.some(row => Date.parse(row.end) > Date.parse(period.from) && Date.parse(row.start) < Date.parse(period.until))
      ? [transactionId] : []
  })
}

async function readE66RequestPeriodMatch(
  runtime: UtiltsMatchingFacts,
  request: GridOwnerDataRequestRow,
  message: EdielMessageRow,
  actorUserId: string,
): Promise<{disjoint: boolean; sentPeriod: SentE73Period | null}> {
  const unresolved = {disjoint: false, sentPeriod: null}
  if (runtime.facts.messageCode !== 'E66' || !message.company_id) return unresolved
  const periods = readE66DeliveryPeriods(runtime)
  if (!periods) return unresolved

  if (request.request_scope === 'meter_values' || request.request_scope === 'billing_underlay') {
    const {data, error} = await supabaseService.rpc('gridex_read_sent_e73_period_v1', {
      p_company_id: message.company_id,
      p_request_id: request.id,
      p_environment: message.environment,
      p_actor_user_id: actorUserId,
    })
    if (error) throw error
    if (data != null) {
      const start = typeof data.requestedFrom === 'string' ? Date.parse(data.requestedFrom) : NaN
      const end = typeof data.requestedUntil === 'string' ? Date.parse(data.requestedUntil) : NaN
      if (!Number.isFinite(start) || !Number.isFinite(end) || start >= end) throw new Error('ediel_sent_e73_period_invalid')
      // Never use a period from another role or party. Older RPC results
      // without a binding must follow the existing request-review path.
      if (!matchesSentE73Reply(message, request.id, data.replyBinding)) return unresolved
      return {
        sentPeriod: {from: new Date(start).toISOString(), until: new Date(end).toISOString()},
        disjoint: periods.every(period => Date.parse(period.end) <= start || Date.parse(period.start) >= end),
      }
    }
  }

  if (!request.requested_period_start || !request.requested_period_end) return unresolved
  let requestStart: string
  let requestEnd: string
  try {
    requestStart = strictIsoDate(request.requested_period_start)
    requestEnd = strictIsoDate(request.requested_period_end)
  } catch {
    // Older stored dates outside the supported calendar prove no contradiction.
    return unresolved
  }
  if (requestEnd < requestStart) return unresolved
  const disjoint = periods.every(({start, end}) => {
    // The stored end date can include the entire day. The measured interval is end-exclusive.
    const firstReadDate = stockholmDateForInstant(start)
    const lastReadDate = stockholmDateForInstant(new Date(Date.parse(end) - 1))
    return lastReadDate < requestStart || firstReadDate > requestEnd
  })
  return {disjoint, sentPeriod: null}
}

export type E66RequestCorrelationReview = {
  reason: E66RequestReferenceIssue
  requestReference: string | null
  pointReference: string | null
  periodFrom: string | null
  periodUntil: string | null
}

function readOriginalE66RequestReferences(message: EdielMessageRow) {
  const {segments, una} = tokenizeEdifact(message.raw_payload ?? '')
  const transaction = segments.findIndex(segment => segment.tag === 'IDE')
  if (transaction<0) return []
  return [...new Set(segments.slice(0, transaction).flatMap(segment => {
    if (segment.tag!=='RFF') return []
    const [qualifier, value] = segmentComposite(segment,1,una)
    return qualifier==='ACW' && value && value.length<=70 ? [value] : []
  }))]
}

export type InboundUtiltsCanonicalLinks = {
  meteringPointId: string | null
  siteAndCustomer: Awaited<ReturnType<typeof matchSiteAndCustomerForMeteringPoint>>
  matchedDataRequest: GridOwnerDataRequestRow | null
  requestReview: E66RequestCorrelationReview | null
  /** The file refers to no request, but one is open for the point. The values are stored and a person is told. */
  openRequestNotReferenced?: boolean
  sentRequestPeriod: SentE73Period | null
  /** The IDEs of a file with several series that answer the matched request. */
  requestedTransactions?: string[]
  /** The file could not be tied to a request. It is read as an ordinary delivery, and the reason is recorded. */
  requestDeviation?: E66RequestReferenceIssue
}

/** Read-only canonical business links for one received UTILTS source. Writes
 * nothing; persistUtiltsSourceLink stores the result once the caller decides. */
export async function readInboundUtiltsCanonicalLinks(params: {
  actorUserId: string
  message: EdielMessageRow
  supply?: E66SupplyRead
  transactionMatches?: readonly UtiltsTransactionMatch[]
  /** Pure fact projection (projectUtiltsRuntimeFacts) or a runtime result. */
  projection?: UtiltsRuntimeFactProjection | UtiltsRuntimeResult
  /** The caller stores each series on its own, so one of several points may be the requested one. */
  severalSeries?: boolean
  /** The caller records the deviation itself, and no request is bound. */
  receiveWithoutRequest?: boolean
}): Promise<InboundUtiltsCanonicalLinks> {
  const {message} = params
  const provisionalRuntime = params.projection ? utiltsMatchingFacts(params.projection) : undefined
  if (manualS07(message, provisionalRuntime?.facts.messageCode)) {
    return { meteringPointId: null, siteAndCustomer: null, matchedDataRequest: null, requestReview: null, sentRequestPeriod: null }
  }
  const isE66 = provisionalRuntime?.facts.messageCode==='E66' && Boolean(message.company_id)
  const physicalMatches = params.transactionMatches?.filter(match => match.externalMeteringPointId) ?? []
  const physicalPoints = new Set(physicalMatches.map(match => match.meteringPointId))
  const exactPoint = physicalMatches.length && physicalPoints.size===1 ? physicalMatches[0].meteringPointId : null
  const transactionMeteringPointId = params.transactionMatches?.find(match => match.meteringPointId)?.meteringPointId ?? null
  let meteringPointId = isE66 ? exactPoint : await matchMeteringPointForEdielMessage(message) ?? transactionMeteringPointId
  let siteAndCustomer = await matchSiteAndCustomerForMeteringPoint({meteringPointId,companyId:message.company_id ?? null})
  const requestReferences = isE66 ? readOriginalE66RequestReferences(message) : []
  const reference = requestReferences.length===1 ? requestReferences[0] : null
  const severalSeries = Boolean(params.severalSeries && isE66 && reference && physicalMatches.length>1)
  const e66 = isE66 && message.company_id ? await findE66GridOwnerDataRequest({
    companyId:message.company_id,environment:message.environment,actorUserId:params.actorUserId,
    reference,hasAmbiguousReferences:requestReferences.length>1,meteringPointId,
    ...(severalSeries ? {meteringPointIds:[...physicalPoints].filter(point => point !== null)} : {}),
  }) : null
  const requestCandidate = e66 ? e66.request : await findMatchingGridOwnerDataRequest(
    meteringPointId && !message.metering_point_id ? {...message,metering_point_id:meteringPointId} : message,
  )
  if (severalSeries && requestCandidate && meteringPointId !== requestCandidate.metering_point_id) {
    meteringPointId = requestCandidate.metering_point_id
    siteAndCustomer = await matchSiteAndCustomerForMeteringPoint({meteringPointId,companyId:message.company_id ?? null})
  }
  // Series for another point cannot say anything about the requested period.
  const pointTransactions = new Set(physicalMatches.flatMap(match =>
    match.meteringPointId === requestCandidate?.metering_point_id && match.transactionReference ? [match.transactionReference] : []))
  const requestFacts = provisionalRuntime && severalSeries && requestCandidate
    ? transactionFacts(provisionalRuntime, id => pointTransactions.has(id)) : provisionalRuntime
  const periodMatch = requestCandidate && requestFacts
    ? await readE66RequestPeriodMatch(requestFacts,requestCandidate,message,params.actorUserId)
    : null
  let issue: E66RequestReferenceIssue | null = e66?.issue ?? null
  if (isE66 && requestCandidate) {
    if (!issue && !periodMatch?.disjoint && periodMatch?.sentPeriod && meteringPointId && message.company_id &&
        siteAndCustomer?.customerId !== requestCandidate.customer_id) {
      siteAndCustomer = await historicalRequestOwner(message.company_id, meteringPointId, siteAndCustomer?.gridOwnerId ?? null,
        requestCandidate, periodMatch.sentPeriod, params.supply) ?? siteAndCustomer
    }
    if (siteAndCustomer?.customerId !== requestCandidate.customer_id ||
      (requestCandidate.site_id !== null && siteAndCustomer?.siteId !== requestCandidate.site_id)) issue='point_mismatch'
    else if (periodMatch?.disjoint) issue='disjoint_period'
    else if (!periodMatch?.sentPeriod) issue='unverified_period'
  }
  const matchedDataRequest = issue || periodMatch?.disjoint ? null : requestCandidate
  const sourcePeriods = issue && provisionalRuntime ? readE66DeliveryPeriods(provisionalRuntime) : null
  const sourcePeriod = sourcePeriods?.length===1 ? sourcePeriods[0] : null
  const requestReview: E66RequestCorrelationReview | null = issue && !params.receiveWithoutRequest ? {
    reason:issue,requestReference:reference,pointReference:physicalMatches[0]?.externalMeteringPointId ?? null,
    periodFrom:sourcePeriod?.start ?? null,periodUntil:sourcePeriod?.end ?? null,
  } : null

  return {
    meteringPointId,
    siteAndCustomer,
    matchedDataRequest,
    requestReview,
    ...(e66 && 'openRequest' in e66 && e66.openRequest ? { openRequestNotReferenced: true } : {}),
    sentRequestPeriod: matchedDataRequest ? periodMatch?.sentPeriod ?? null : null,
    ...(severalSeries && matchedDataRequest && periodMatch?.sentPeriod && requestFacts
      ? {requestedTransactions: transactionsWithin(requestFacts, periodMatch.sentPeriod)} : {}),
    ...(issue && params.receiveWithoutRequest ? {requestDeviation: issue} : {}),
  }
}

/** Stores the canonical business links read by readInboundUtiltsCanonicalLinks. */
export async function persistUtiltsSourceLink(params: {
  actorUserId: string
  message: EdielMessageRow
  links: InboundUtiltsCanonicalLinks
}) {
  if (manualS07(params.message)) return
  const {siteAndCustomer, matchedDataRequest, meteringPointId} = params.links
  await linkEdielMessage({
    actorUserId: params.actorUserId,
    edielMessageId: params.message.id,
    gridOwnerDataRequestId: matchedDataRequest?.id ?? null,
    customerId: siteAndCustomer?.customerId ?? matchedDataRequest?.customer_id ?? null,
    siteId: siteAndCustomer?.siteId ?? matchedDataRequest?.site_id ?? null,
    meteringPointId: meteringPointId ?? matchedDataRequest?.metering_point_id ?? null,
    gridOwnerId: siteAndCustomer?.gridOwnerId ?? matchedDataRequest?.grid_owner_id ?? null,
    relatedMessageId: null,
  })
}

export async function linkInboundUtiltsMessageCanonically(params: {
  actorUserId: string
  message: EdielMessageRow
  supply?: E66SupplyRead
  transactionMatches?: readonly UtiltsTransactionMatch[]
  projection?: UtiltsRuntimeFactProjection | UtiltsRuntimeResult
  persistSourceLink?: boolean
  severalSeries?: boolean
  receiveWithoutRequest?: boolean
}): Promise<InboundUtiltsCanonicalLinks> {
  const links = await readInboundUtiltsCanonicalLinks({
    actorUserId: params.actorUserId, message: params.message, transactionMatches: params.transactionMatches,
    supply: params.supply,
    projection: params.projection, ...(params.severalSeries ? { severalSeries: true } : {}),
    ...(params.receiveWithoutRequest ? { receiveWithoutRequest: true } : {}),
  })
  if (params.persistSourceLink !== false && !manualS07(params.message, params.projection?.facts.messageCode)) await persistUtiltsSourceLink({actorUserId: params.actorUserId, message: params.message, links})
  return links
}
