import 'server-only'
import { readListRows } from '@/lib/db/readListRows'
import { z } from 'zod'
import { reviewSeriesAgreement } from '@/lib/ediel/operations/messages166'
import { isEvidenceUuid } from '@/lib/ediel/utilts/durableSourceDiscovery'
import { supabaseService } from '@/lib/supabase/service'

// R04 / AV10. Reads the held E66 pairs with the company's own terms, registers
// or revokes terms and records the operator's decision. The database repeats
// every check. Nothing here sends a message or creates a billing underlay.

export type PeakEnvironment = 'test' | 'production'
export type PeakScope = { companyId: string; environment: PeakEnvironment; actorUserId: string }

const id = z.string().refine(isEvidenceUuid)
const text = z.string().min(1)
// The screen renders Swedish standard time by adding one hour before toISOString.
const standardTime = z.union([z.iso.date(), z.iso.datetime({ offset: true })]).refine(value => {
  const local = new Date(Date.parse(value) + 3_600_000)
  return local.getUTCFullYear() >= 1 && local.getUTCFullYear() <= 9999
})
const series = z.object({
  companyId: id, environment: z.enum(['test', 'production']), caseId: id, legalPartyId: text, objectId: text,
  role: z.enum(['DDQ', 'DGI']), purpose: text, actor: text, start: standardTime, end: standardTime,
  product: z.enum(['E66-peak', 'E66-timed-peak']),
})
const decision = z.object({
  id, decision: z.enum(['approved', 'rejected']), reason: text, agreementId: id.nullable(), decidedBy: id, decidedAt: text,
})
const review = z.object({
  sourceId: id, receivedAt: z.string().nullable(), status: z.enum(['matched', 'held']), missing: z.array(text),
  series: series.nullable(), transactionId: text.optional(), energyTransactionId: text.optional(),
  observations: z.array(z.object({ kw: text, at: standardTime.nullable() })).default([]),
  meteringPointId: id.nullish(), customerId: id.nullish(), agreementId: id.nullish(),
  // Kept open on purpose: a damaged row must reach the comparison and hold it.
  terms: z.array(z.record(z.string(), z.unknown())), permission: z.string().nullable(), decision: decision.nullable(),
})
export type E66PeakReview = z.infer<typeof review>

export class E66PeakReviewError extends Error {
  constructor(readonly code: string) { super(code) }
}

type Rpc = (name: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: { message?: string } | null }>
async function call(name: string, args: Record<string, unknown>): Promise<unknown> {
  const rpc = supabaseService.rpc.bind(supabaseService) as unknown as Rpc
  const { data, error } = await rpc(name, args)
  if (error) throw new E66PeakReviewError(/^e66_[a-z0-9_]+/.exec(error.message ?? '')?.[0] ?? 'e66_peak_unavailable')
  return data
}

/** Both the database and the shared series comparison must accept the terms. */
function compared(row: E66PeakReview): E66PeakReview {
  if (row.status !== 'matched') return row
  const terms = row.terms.map(term => ({ ...term, permission: row.permission }))
  const matched = row.series && reviewSeriesAgreement(row.series, terms as never).status === 'matched'
  return matched ? row : { ...row, status: 'held', missing: ['agreement'] }
}

export async function listE66PeakReviews(scope: PeakScope, sourceId?: string): Promise<E66PeakReview[]> {
  const data = await call('gridex_read_e66_peak_reviews_v1', {
    p_company_id: scope.companyId, p_environment: scope.environment, p_actor_user_id: scope.actorUserId,
    ...(sourceId ? { p_source_id: sourceId } : {}),
  })
  const scoped = review.refine(row => !row.series ||
    (row.series.companyId === scope.companyId && row.series.environment === scope.environment))
  if (!Array.isArray(data)) throw new E66PeakReviewError('e66_peak_unavailable')
  // An individual source feeds both automatic and manual approval. Never
  // select one valid record from an ambiguous or partly malformed answer.
  if (sourceId !== undefined) {
    const exact = z.array(scoped).max(1).safeParse(data)
    if (!exact.success || exact.data.some(row => row.sourceId !== sourceId)) throw new E66PeakReviewError('e66_peak_unavailable')
    return exact.data.map(compared)
  }
  const visible = readListRows<E66PeakReview>('e66_peak_reviews', data, scoped)
  if (data.length && !visible.length) throw new E66PeakReviewError('e66_peak_unavailable')
  return visible.map(compared)
}

/** The saved answer for a later run of the same source. A failed read never releases the hold. */
export async function savedE66PeakDecision(scope: PeakScope, sourceId: string): Promise<'approved' | 'rejected' | null> {
  try {
    const rows = await listE66PeakReviews(scope, sourceId)
    return rows.length === 1 && rows[0].sourceId === sourceId ? rows[0].decision?.decision ?? null : null
  } catch { return null }
}

export async function decideE66Peak(scope: PeakScope, input: {
  sourceId: string; decision: 'approved' | 'rejected'; reason: string; previousId: string | null
}): Promise<void> {
  if (input.decision === 'approved') {
    const [row] = await listE66PeakReviews(scope, input.sourceId)
    // The database makes the final check. This keeps the shared comparison in the approval path.
    if (!row) throw new E66PeakReviewError('e66_peak_review_not_found')
    if (row.status !== 'matched') throw new E66PeakReviewError('e66_peak_not_agreed')
  }
  await call('gridex_decide_e66_peak_v1', {
    p_company_id: scope.companyId, p_environment: scope.environment, p_actor_user_id: scope.actorUserId,
    p_source_id: input.sourceId, p_decision: input.decision, p_reason: input.reason, p_previous_id: input.previousId,
  })
}

export async function registerE66Av10Terms(scope: PeakScope, input: {
  meteringPointId: string; role: 'DDQ' | 'DGI'; product: 'E66-peak' | 'E66-timed-peak'
  validFrom: string; validTo: string | null; sourceReference: string
}): Promise<void> {
  await call('gridex_register_e66_av10_terms_v1', {
    p_company_id: scope.companyId, p_environment: scope.environment, p_actor_user_id: scope.actorUserId,
    p_metering_point_id: input.meteringPointId, p_role: input.role, p_product: input.product,
    p_valid_from: input.validFrom, p_valid_to: input.validTo, p_source_reference: input.sourceReference,
  })
}

export async function revokeE66Av10Terms(scope: PeakScope, agreementId: string, reason: string): Promise<void> {
  await call('gridex_revoke_e66_av10_terms_v1', {
    p_company_id: scope.companyId, p_environment: scope.environment, p_actor_user_id: scope.actorUserId,
    p_agreement_id: agreementId, p_reason: reason,
  })
}

/** Ediel periods use Swedish standard time (+01:00) all year. The last day is included. */
export function av10Period(from: string, through: string | null): { validFrom: string; validTo: string | null } {
  const day = (value: string, add: number) => {
    const parsed = /^\d{4}-\d{2}-\d{2}$/.test(value) ? new Date(value + 'T00:00:00Z') : null
    if (!parsed || Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== value) throw new E66PeakReviewError('e66_av10_terms_invalid')
    parsed.setUTCDate(parsed.getUTCDate() + add)
    return parsed.toISOString().slice(0, 10) + 'T00:00:00+01:00'
  }
  return { validFrom: day(from, 0), validTo: through ? day(through, 1) : null }
}
