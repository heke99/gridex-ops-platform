import { z } from 'zod'
import { UTILTS_25_A_3_STATIC_APPLICATION_REFERENCES } from '@/lib/ediel/rulebook/operationalGuideProjection'
import { parseSourceReceiptInstant } from '@/lib/ediel/utilts/receivedSourceInventory'
import { supabaseService } from '@/lib/supabase/service'
import type { EdielProjectionPage, EdielProjectionRequest } from './types'

/** One source series, several scoped reads. No copying owner rows, raw bytes or upstream ACK. */
export async function projectEdielSeriesToBeneficiary(input: EdielProjectionRequest): Promise<EdielProjectionPage> {
  if (!Number.isInteger(input.expectedGrantVersion) || input.expectedGrantVersion < 1) throw new Error('ediel_grant_version_required')
  const { data, error } = await supabaseService.rpc('ediel_beneficiary_series_page_v1', {
    p_beneficiary_company_id: input.beneficiaryCompanyId, p_actor_user_id: input.actorUserId,
    p_grant_id: input.grantId, p_expected_grant_version: input.expectedGrantVersion,
    p_purpose: input.purpose, p_series_id: input.seriesId, p_fields: [...input.fields],
    p_start: input.startInclusive, p_end: input.endExclusive, p_limit: input.limit ?? 100,
    p_after_at: input.after?.readingAt ?? null, p_after_id: input.after?.valueId ?? null,
  })
  if (error) throw error
  return parseBeneficiaryPage(data, input)
}

// Match beneficiary_series_page_filtered_v2. Strip non-public envelope properties
// and reject unrequested columns, including nested data in a scalar column.
const uuid = z.guid()
const hash = z.string().regex(/^[0-9a-f]{64}$/)
const field = z.enum(['reading_at', 'quantity', 'unit', 'quality', 'qualifier', 'registration_date', 'resolution', 'product_id'])
const projection = z.object({
  grantId: uuid, grantVersion: z.int().positive(), seriesId: uuid, consumerReceiptId: uuid,
  rows: z.array(z.record(z.string(), z.string().nullable())).max(500),
  next: z.object({ readingAt: z.iso.datetime({ offset: true }), valueId: uuid }).nullable(),
  provenance: z.object({
    version: z.literal(1), sourceMessageId: uuid, sourceRawHash: hash,
    sourceFamily: z.literal('UTILTS'), sourceCode: z.literal('E66'),
    sourceEnvironment: z.enum(['test', 'production']), sourceRole: z.enum(['DDQ', 'DGI']),
    sourceApplicationReference: z.string(), sourceSenderEdielId: z.string().regex(/^\d{5}$/),
    receiverActorId: uuid, receiverRole: z.literal('energy_service_company'),
    contractVersion: z.int().positive(), contractHash: hash, purpose: z.string().min(1),
    fields: z.array(field).nonempty(),
    qualityOrigin: z.object({ sourceMessageId: uuid, seriesId: uuid, column: z.literal('meter_reading_values.quality') }).nullable(),
  }),
})

// Mirror the SQL half-open window and (reading_at, id) ordering without
// rounding PostgreSQL microseconds. Exports provide no request window here.
function validReadingWindow(page: z.output<typeof projection>, input?: EdielProjectionRequest) {
  const start = input ? parseSourceReceiptInstant(input.startInclusive) : null
  const end = input ? parseSourceReceiptInstant(input.endExclusive) : null
  if (input && (start === null || end === null || start >= end)) return false
  const within = (value: bigint) => (start === null || value >= start) && (end === null || value < end)
  const after = input?.after ? parseSourceReceiptInstant(input.after.readingAt) : null
  if (input?.after && (after === null || !within(after))) return false

  let last: bigint | null = null
  if (page.provenance.fields.includes('reading_at')) {
    for (const row of page.rows) {
      const time = parseSourceReceiptInstant(row.reading_at)
      if (time === null || !within(time) || (after !== null && time < after) ||
        (last !== null && time < last)) return false
      last = time
    }
  }
  if (!page.next) return true
  const next = parseSourceReceiptInstant(page.next.readingAt)
  if (page.rows.length === 0 || next === null || !within(next) || (last !== null && next !== last)) return false
  if (input?.after && after !== null && (next < after ||
    (next === after && page.next.valueId.toLowerCase() <= input.after.valueId.toLowerCase()))) return false
  return true
}

// For exports SQL rechecks the saved grant and compares the current page with
// the stored page under the job lock. Direct reads also bind the request here.
export function parseBeneficiaryPage(data: unknown, input?: EdielProjectionRequest): EdielProjectionPage {
  if (!data || typeof data !== 'object' || !('rows' in data) || !Array.isArray(data.rows)) {
    throw new Error('ediel_beneficiary_projection_invalid')
  }
  const parsed = projection.safeParse(data)
  if (!parsed.success) throw new Error('ediel_beneficiary_provenance_invalid')
  const page = parsed.data
  const { fields, qualityOrigin, sourceMessageId, sourceApplicationReference, sourceRole, purpose } = page.provenance
  const allowed = new Set<string>(fields)
  if (!validReadingWindow(page, input) || allowed.size !== fields.length ||
      !UTILTS_25_A_3_STATIC_APPLICATION_REFERENCES.E66.includes(sourceApplicationReference) ||
      sourceApplicationReference.split('-')[1] !== sourceRole ||
      (input && (page.grantId !== input.grantId || page.grantVersion !== input.expectedGrantVersion ||
        page.seriesId !== input.seriesId || purpose !== input.purpose || fields.length !== input.fields.length ||
        fields.some(key => !input.fields.includes(key)) || page.rows.length > (input.limit ?? 100))) ||
      (allowed.has('quality')
        ? qualityOrigin?.sourceMessageId !== sourceMessageId || qualityOrigin.seriesId !== page.seriesId
        : qualityOrigin !== null) ||
      page.rows.some(row => Object.keys(row).length !== allowed.size || Object.keys(row).some(key => !allowed.has(key)))) {
    throw new Error('ediel_beneficiary_provenance_invalid')
  }
  return page
}
