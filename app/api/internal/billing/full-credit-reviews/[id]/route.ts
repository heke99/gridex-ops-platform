import { withProtectedCustomerMask } from '@/lib/customers/protectedCustomerMask'
import { NextResponse, type NextRequest } from 'next/server'
import { z } from 'zod'
import { requireAdminApiAccess, requireAdminOperationalCompany } from '@/lib/admin/apiGuards'
import { ApiInputError, readJsonObject } from '@/lib/api/strictRequest'
import { UUID_PATTERN } from '@/lib/ediel/matching/postgrestFilter'
import { internalApiError } from '@/lib/http/apiError'
import { supabaseService } from '@/lib/supabase/service'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

type Props = { params: Promise<{ id: string }> }

const permission = 'billing_adjustment.full_credit_decide'
const headers = { 'Cache-Control': 'no-store' }
const uuid = z.string().regex(UUID_PATTERN)
const sha256 = z.string().regex(/^[a-f0-9]{64}$/)
const environment = z.enum(['test', 'production'])
const outcome = z.enum(['approved', 'rejected'])
const instant = z.string().datetime({ offset: true })
const decimal = z.string().regex(/^-?[0-9]+(?:\.[0-9]+)?$/)

const originalBinding = {
  intentId: uuid,
  intentSha256: sha256,
  environment,
  originalInvoiceId: uuid,
  originalReviewHash: sha256,
  originalDocumentSha256: sha256,
  originalCalculationSha256: sha256,
}

const review = z.object({
  ...originalBinding,
  reason: z.string().refine(value => value.trim().length > 0),
  requestedAt: instant,
  originalInvoiceNumber: z.string().refine(value => value.trim().length > 0),
  currency: z.literal('SEK'),
  amountExVat: decimal,
  vatAmount: decimal,
  amountIncVat: decimal,
})
const reviewReceipt = z.discriminatedUnion('status', [
  review.extend({
    status: z.literal('pending_finance_review'),
    decisionId: z.null(),
    outcome: z.null(),
    decidedAt: z.null(),
  }).strict(),
  review.extend({
    status: z.literal('finance_decision_recorded'),
    decisionId: uuid,
    outcome,
    decidedAt: instant,
  }).strict(),
])

const decisionInput = z.object({
  intent_sha256: sha256,
  outcome,
  note: z.string().trim().refine(value =>
    Array.from(value).length <= 1_000 && !/[\u0000\uD800-\uDFFF]/u.test(value)).nullish(),
}).strict()
const decisionReceipt = z.object({
  ...originalBinding,
  decisionId: uuid,
  decidedBy: uuid,
  decidedAt: instant,
  status: z.literal('finance_decision_recorded'),
  outcome,
  existing: z.boolean(),
}).strict()

const originalChanged = {
  status: 409, code: 'group_full_credit_original_changed', error: 'Originalunderlaget har ändrats. Läs om helkreditbegäran.',
}
const expectedFaults = new Map([
  ['42501:invoice_group_full_credit_finance_forbidden',
    { status: 403, code: 'group_full_credit_finance_forbidden', error: 'Saknar behörighet att besluta om helkredit för bolaget.' }],
  ['P0002:invoice_group_full_credit_intent_missing',
    { status: 404, code: 'group_full_credit_intent_missing', error: 'Begäran om helkredit hittades inte.' }],
  ['40001:invoice_group_full_credit_intent_changed',
    { status: 409, code: 'group_full_credit_intent_changed', error: 'Begärans underlag har ändrats. Läs om helkreditbegäran.' }],
  ['40001:invoice_group_full_credit_original_changed', originalChanged],
  ['23514:invoice_group_file_source_invalid', originalChanged],
  ['23514:invoice_group_file_not_issued', originalChanged],
  ['23505:invoice_group_full_credit_finance_conflict',
    { status: 409, code: 'group_full_credit_finance_conflict', error: 'Ett annat ekonomibeslut finns redan för den här begäran.' }],
  ['23514:finance_copy_retention_tombstoned',
    { status: 410, code: 'group_full_credit_original_retired', error: 'Originalunderlaget får inte längre användas.' }],
  ['22023:invoice_group_full_credit_finance_input_invalid',
    { status: 400, code: 'group_full_credit_finance_input_invalid', error: 'Begäran om helkredit har ett ogiltigt ID eller beslut.' }],
])

function withoutCache(response: NextResponse) {
  response.headers.set('Cache-Control', 'no-store')
  return response
}

function routeFailure(error: unknown, operation: 'read' | 'decision') {
  if (error instanceof ApiInputError) {
    return NextResponse.json({
      error: error.message, code: error.code, ...(error.field ? { field: error.field } : {}),
    }, { status: error.status, headers })
  }
  if (error && typeof error === 'object') {
    const native = error as { code?: unknown; message?: unknown }
    if (typeof native.code === 'string' && typeof native.message === 'string') {
      const fault = expectedFaults.get(`${native.code}:${native.message}`)
      if (fault) return NextResponse.json({ error: fault.error, code: fault.code }, { status: fault.status, headers })
    }
  }
  return withoutCache(internalApiError({
    context: `group_full_credit_finance_${operation}`, error,
    code: `group_full_credit_finance_${operation}_failed`,
    message: operation === 'read' ? 'Begäran om helkredit kunde inte läsas.' : 'Ekonomibeslutet kunde inte registreras.',
  }))
}

async function requireIntentId(params: Props['params']) {
  const { id } = await params
  if (!UUID_PATTERN.test(id)) {
    throw new ApiInputError('Ange ett giltigt ID för helkreditbegäran.', 'group_full_credit_intent_id_invalid', 400, 'id')
  }
  return id.toLowerCase()
}

export const GET = withProtectedCustomerMask(async function GET(_request: NextRequest, { params }: Props) {
  try {
    const access = await requireAdminApiAccess([permission])
    if (access.response) return withoutCache(access.response)
    const intentId = await requireIntentId(params)
    const companyId = await requireAdminOperationalCompany(access.guard)
    const { data, error } = await supabaseService.rpc('gridex_read_group_full_credit_finance_review_v1', {
      p_company_id: companyId,
      p_intent_id: intentId,
      p_actor_user_id: access.guard.userId,
    })
    if (error) throw error
    const parsed = reviewReceipt.safeParse(data)
    if (!parsed.success || parsed.data.intentId !== intentId) {
      throw new Error('group_full_credit_finance_read_receipt_invalid')
    }
    const receipt = parsed.data
    return NextResponse.json({
      intent_id: receipt.intentId,
      intent_sha256: receipt.intentSha256,
      environment: receipt.environment,
      reason: receipt.reason,
      requested_at: receipt.requestedAt,
      status: receipt.status,
      original: {
        invoice_id: receipt.originalInvoiceId,
        invoice_number: receipt.originalInvoiceNumber,
        review_hash: receipt.originalReviewHash,
        document_sha256: receipt.originalDocumentSha256,
        calculation_sha256: receipt.originalCalculationSha256,
        currency: receipt.currency,
        amount_ex_vat: receipt.amountExVat,
        vat_amount: receipt.vatAmount,
        amount_inc_vat: receipt.amountIncVat,
      },
      decision: receipt.status === 'finance_decision_recorded' ? {
        decision_id: receipt.decisionId, outcome: receipt.outcome, decided_at: receipt.decidedAt,
      } : null,
    }, { headers })
  } catch (error) {
    return routeFailure(error, 'read')
  }
})

export async function POST(request: NextRequest, { params }: Props) {
  try {
    const access = await requireAdminApiAccess([permission])
    if (access.response) return withoutCache(access.response)
    const intentId = await requireIntentId(params)
    if (request.headers.get('content-type')?.split(';', 1)[0]?.trim().toLowerCase() !== 'application/json') {
      throw new ApiInputError('Ekonomibeslutet kräver JSON.', 'group_full_credit_finance_media_type', 415)
    }
    const input = decisionInput.safeParse(await readJsonObject(request, 8_192))
    if (!input.success) {
      throw new ApiInputError('Ange begärans kontrollsumma och ett giltigt ekonomibeslut.', 'group_full_credit_finance_input_invalid', 400)
    }
    const companyId = await requireAdminOperationalCompany(access.guard)
    const { data, error } = await supabaseService.rpc('gridex_record_group_full_credit_finance_decision_v1', {
      p_company_id: companyId,
      p_intent_id: intentId,
      p_actor_user_id: access.guard.userId,
      p_intent_sha256: input.data.intent_sha256,
      p_outcome: input.data.outcome,
      p_note: input.data.note || null,
    })
    if (error) throw error
    const parsed = decisionReceipt.safeParse(data)
    if (!parsed.success || parsed.data.intentId !== intentId ||
      parsed.data.intentSha256 !== input.data.intent_sha256 || parsed.data.outcome !== input.data.outcome ||
      parsed.data.decidedBy !== access.guard.userId) {
      throw new Error('group_full_credit_finance_decision_receipt_invalid')
    }
    const receipt = parsed.data
    return NextResponse.json({
      decision_id: receipt.decisionId,
      intent_id: receipt.intentId,
      intent_sha256: receipt.intentSha256,
      original_invoice_id: receipt.originalInvoiceId,
      environment: receipt.environment,
      outcome: receipt.outcome,
      decided_at: receipt.decidedAt,
      status: receipt.status,
      replayed: receipt.existing,
    }, { status: receipt.existing ? 200 : 201, headers })
  } catch (error) {
    return routeFailure(error, 'decision')
  }
}
