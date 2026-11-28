import 'server-only'

import { createHash } from 'node:crypto'
import { z } from 'zod'
import { BILLING_SOURCE_READ_CHUNK, loadQualifiedBillingValues, type BillingSourceBasis } from './sourceBasis'
import { instantMicros, validateIntervalCoverage } from './underlayIntervals'
import { supabaseService } from '@/lib/supabase/service'

const uuid = z.string().regex(/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i)
const sha256 = z.string().regex(/^[a-f0-9]{64}$/)
const instant = z.string().datetime({ offset: true })
const originFields = z.object({
  invoiceId: uuid,
  invoiceNumber: z.string().refine(value => value.trim().length > 0),
  underlayId: uuid,
  environment: z.enum(['test', 'production']),
  customerId: uuid,
  siteId: uuid,
  meteringPointId: uuid,
  supplyPeriodId: uuid,
  contractId: uuid,
  periodStart: instant,
  periodEnd: instant,
  reviewHash: sha256,
  calculationSha256: sha256,
})
const individualOriginSchema = originFields.extend({ fileId: uuid, rowsSha256: sha256, artifactSha256: sha256 }).strict()
const groupedOriginSchema = originFields.extend({
  kind: z.literal('grouped_member'),
  documentSha256: sha256,
  sourceBasisSha256: sha256,
  sourceReference: z.string().regex(/^invoice_source_[A-Za-z0-9_-]{32}$/),
}).strict()
const originSchema = z.union([individualOriginSchema, groupedOriginSchema])
const meterLocatorSchema = z.object({ id: uuid, source_message_id: uuid.nullable() })
type Origin = z.infer<typeof originSchema>
type MeterLocator = z.infer<typeof meterLocatorSchema>
type ReadInput = { companyId: string; invoiceId: string; actorUserId: string; underlayId: string }

// Bounds the operator preview above an entire 31-day quarter-hour month,
// including the fall clock change. A larger cohort remains unqualified for this preview.
const MAX_PREVIEW_SOURCE_ROWS = 5000
const receiptHash = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex')

export class InvoiceCorrectionSourceChanged extends Error {
  constructor() {
    super('invoice_correction_source_changed')
  }
}

async function loadOrigin(input: ReadInput): Promise<Origin> {
  // Additive forward RPC. The generated catalog follows its coordinated replay.
  const { data, error } = await supabaseService.rpc('gridex_read_invoice_correction_origin_v1', {
    p_company_id: input.companyId,
    p_invoice_id: input.invoiceId,
    p_actor_user_id: input.actorUserId,
    p_original_underlay_id: input.underlayId,
  })
  if (error) throw error
  const origin = originSchema.parse(data)
  if (origin.invoiceId !== input.invoiceId || origin.underlayId !== input.underlayId) {
    throw new Error('invoice_correction_origin_scope_mismatch')
  }
  return origin
}

async function listSourceCohort(companyId: string, origin: Origin): Promise<MeterLocator[] | null> {
  const rows: MeterLocator[] = []
  let after: string | null = null
  while (rows.length <= MAX_PREVIEW_SOURCE_ROWS) {
    const query = supabaseService.from('normalized_metering_values')
      .select('id,source_message_id')
      .eq('company_id', companyId).eq('customer_id', origin.customerId)
      .eq('metering_point_id', origin.meteringPointId).eq('supply_period_id', origin.supplyPeriodId)
      .eq('revision_status', 'current').eq('billing_gate_status', 'eligible').eq('billing_status', 'billable')
      .in('direction', ['consumption', 'net_consumption'])
      .lt('period_start', origin.periodEnd).gt('period_end', origin.periodStart)
      .order('id', { ascending: true }).limit(BILLING_SOURCE_READ_CHUNK)
    const { data, error } = await (after ? query.gt('id', after) : query)
    if (error) throw error
    const page = meterLocatorSchema.array().max(BILLING_SOURCE_READ_CHUNK).parse(data)
    if (!page.length) return rows
    for (const row of page) {
      if (after && row.id <= after) throw new InvoiceCorrectionSourceChanged()
      after = row.id
      rows.push(row)
    }
  }
  return null
}

async function sourcesMatchEnvironment(companyId: string, origin: Origin, cohort: MeterLocator[]) {
  const sourceIds = [...new Set(cohort.flatMap(row => row.source_message_id ? [row.source_message_id] : []))]
  if (cohort.some(row => !row.source_message_id)) return false
  // Limit URL size. Exact HEAD counts are independent of the Data API row cap.
  const batchSize = 100
  for (let index = 0; index < sourceIds.length; index += batchSize) {
    const batch = sourceIds.slice(index, index + batchSize)
    const { count, error } = await supabaseService.from('ediel_messages')
      .select('id', { count: 'exact', head: true }).eq('company_id', companyId)
      .eq('environment', origin.environment).eq('direction', 'inbound').in('id', batch)
    if (error) throw error
    if (count === null || !Number.isSafeInteger(count) || count < 0 || count > batch.length) {
      throw new Error('invoice_correction_source_environment_count_invalid')
    }
    if (count !== batch.length) return false
  }
  return true
}

function finalSourceFact(
  companyId: string, origin: Origin, locator: MeterLocator, row: Record<string, unknown>,
) {
  const basis = row.billing_source_basis as BillingSourceBasis
  const start = typeof row.period_start === 'string' ? instantMicros(row.period_start) : null
  const end = typeof row.period_end === 'string' ? instantMicros(row.period_end) : null
  if (row.company_id !== companyId || row.customer_id !== origin.customerId ||
    row.metering_point_id !== origin.meteringPointId || row.supply_period_id !== origin.supplyPeriodId ||
    (row.customer_site_id ?? row.site_id) !== origin.siteId || (row.site_id !== null && row.site_id !== origin.siteId) ||
    row.revision_status !== 'current' || row.billing_gate_status !== 'eligible' || row.billing_status !== 'billable' ||
    (row.direction !== 'consumption' && row.direction !== 'net_consumption') || row.unit !== 'kWh' ||
    !locator.source_message_id || row.source_message_id !== locator.source_message_id ||
    basis.sourceMessageId !== locator.source_message_id || basis.qualified !== true ||
    basis.qualityEstablished !== true || basis.quality !== null || basis.quantityType !== '136' || basis.quantityKwh.startsWith('-') ||
    !sha256.safeParse(basis.contractHash).success || !sha256.safeParse(basis.sourcePayloadHash).success ||
    basis.observationOrdinal === null || !Number.isSafeInteger(basis.observationOrdinal) ||
    basis.observationOrdinal < 0 || start === null || end === null || end <= start) {
    return null
  }
  return {
    id: locator.id, sourceId: locator.source_message_id, payloadSha256: basis.sourcePayloadHash,
    contractSha256: basis.contractHash, ordinal: basis.observationOrdinal,
    start: start.toString(), end: end.toString(), quantityKwh: basis.quantityKwh,
  }
}

async function readFinalMetering(companyId: string, origin: Origin, cohort: MeterLocator[]) {
  const sourceByValue = new Map(cohort.map(row => [row.id, row.source_message_id ?? '']))
  const values = await loadQualifiedBillingValues(companyId, [...sourceByValue.keys()], sourceByValue)
  const rows = cohort.map(locator => values.get(locator.id)!)
  const facts = cohort.map((locator, index) => finalSourceFact(companyId, origin, locator, rows[index]))
  return { rows, facts }
}

export async function readInvoiceCorrectionPreparation(input: ReadInput) {
  const origin = await loadOrigin(input)
  const { invoiceId, invoiceNumber, underlayId, environment, periodStart, periodEnd, reviewHash, calculationSha256 } = origin
  const common = { invoiceId, invoiceNumber, underlayId, environment, periodStart, periodEnd, reviewHash, calculationSha256 }
  const original = 'kind' in origin ? {
    ...common,
    kind: origin.kind,
    documentSha256: origin.documentSha256,
    sourceBasisSha256: origin.sourceBasisSha256,
    sourceReference: origin.sourceReference,
  } : {
    // Preserve the existing individual digest's serialized field order.
    invoiceId, invoiceNumber, underlayId, fileId: origin.fileId, environment, periodStart, periodEnd,
    reviewHash, calculationSha256, rowsSha256: origin.rowsSha256, artifactSha256: origin.artifactSha256,
  }
  const start = instantMicros(periodStart)
  const end = instantMicros(periodEnd)
  if (start === null || end === null || end <= start) throw new Error('invoice_correction_origin_period_invalid')

  const cohort = await listSourceCohort(input.companyId, origin)
  if (cohort === null) return { status: 'awaiting_metering_evidence', original, reason: 'source_cohort_too_large' } as const
  if (!cohort.length) return { status: 'awaiting_metering_evidence', original, reason: 'missing_final_values' } as const

  if (!await sourcesMatchEnvironment(input.companyId, origin, cohort)) {
    return { status: 'awaiting_metering_evidence', original, reason: 'unqualified_final_values' } as const
  }

  const { rows, facts } = await readFinalMetering(input.companyId, origin, cohort)
  if (!facts.every(fact => fact !== null)) {
    return { status: 'awaiting_metering_evidence', original, reason: 'unqualified_final_values' } as const
  }
  const endMicros = end.toString()
  if (facts.some(fact => BigInt(fact.start) < start || BigInt(fact.end) > end) ||
    !facts.some(fact => fact.end === endMicros) ||
    validateIntervalCoverage(rows, periodStart, periodEnd).warnings.length) {
    return { status: 'awaiting_metering_evidence', original, reason: 'incomplete_final_period' } as const
  }

  const [reviewedOrigin, reviewedCohort] = await Promise.all([
    loadOrigin(input),
    listSourceCohort(input.companyId, origin),
  ])
  if (receiptHash(reviewedOrigin) !== receiptHash(origin) || receiptHash(reviewedCohort) !== receiptHash(cohort)) {
    throw new InvoiceCorrectionSourceChanged()
  }
  // Normalized state may change under the same ID. Requalify the canonical
  // source facts, not merely the set of IDs, before presenting a preview.
  const reviewed = await readFinalMetering(input.companyId, origin, cohort)
  if (receiptHash(reviewed.facts) !== receiptHash(facts) ||
    !await sourcesMatchEnvironment(input.companyId, origin, cohort)) {
    throw new InvoiceCorrectionSourceChanged()
  }
  return {
    status: 'awaiting_finance_review',
    original,
    finalMetering: { sourceCount: cohort.length, sourceSha256: receiptHash({ original, facts }) },
  } as const
}
