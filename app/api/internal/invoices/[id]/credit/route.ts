import { NextResponse, type NextRequest } from 'next/server'
import { z } from 'zod'
import { requireAdminApiAccess, requireAdminOperationalCompany } from '@/lib/admin/apiGuards'
import { ApiInputError, readJsonObject } from '@/lib/api/strictRequest'
import { UUID_PATTERN } from '@/lib/ediel/matching/postgrestFilter'
import { internalApiError } from '@/lib/http/apiError'
import { supabaseService } from '@/lib/supabase/service'
import { readSingleCreditCap, singleCreditExceedsAmountToPay, singleCreditMaxCreditable } from '@/lib/billing/invoiceCreditDeduction'
import { CREDIT_NOTE_EMAIL_STAFF_TEXT, sendCreditNoteEmail } from '@/lib/billing/creditNoteEmail'
import { creditCapExceededMessage } from '@/lib/billing/creditDisplay'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

type Props = { params: Promise<{ id: string }> }

const headers = { 'Cache-Control': 'no-store' }
const uuid = z.string().regex(UUID_PATTERN)
const sha256 = z.string().regex(/^[a-f0-9]{64}$/)
const requestSchema = z.object({
  original_review_hash: sha256,
  original_document_sha256: sha256,
  reason: z.string().trim().min(1).refine(value =>
    Array.from(value).length <= 1_000 && !/[\u0000\uD800-\uDFFF]/u.test(value)),
}).strict()
const receiptSchema = z.object({
  intentId: uuid,
  originalInvoiceId: uuid,
  originalReviewHash: sha256,
  originalDocumentSha256: sha256,
  originalInvoiceNumber: z.string().refine(value => value.trim().length > 0),
  environment: z.enum(['test', 'production']),
  requestedBy: uuid,
  requestedAt: z.string().datetime({ offset: true }),
  status: z.literal('pending_finance_review'),
  existing: z.boolean(),
}).strict()

const originalChanged = {
  status: 409, code: 'group_full_credit_original_changed', error: 'Originalunderlaget har ändrats. Läs om den utfärdade samlingsfakturan.',
}
const expectedFaults = new Map([
  ['42501:invoice_group_full_credit_review_forbidden',
    { status: 403, code: 'group_full_credit_review_forbidden', error: 'Saknar behörighet för bolaget.' }],
  ['P0002:invoice_group_full_credit_original_missing',
    { status: 404, code: 'group_full_credit_original_missing', error: 'Den utfärdade samlingsfakturan hittades inte.' }],
  ['40001:invoice_group_full_credit_original_changed', originalChanged],
  ['23514:invoice_group_file_source_invalid', originalChanged],
  ['23514:invoice_group_file_not_issued', originalChanged],
  ['23505:invoice_group_full_credit_review_conflict',
    { status: 409, code: 'group_full_credit_review_conflict', error: 'Det finns redan en annan begäran om helkredit för samlingsfakturan.' }],
  ['23514:finance_copy_retention_tombstoned',
    { status: 410, code: 'group_full_credit_original_retired', error: 'Originalunderlaget får inte längre användas.' }],
])

// BILLNEG01.04: kredit av enskild faktura (ägarbeslut 2026-12-05), hel eller delvis.
const singleCreditSchema = z.object({
  idempotency_key: z.string().regex(/^[A-Za-z0-9._:-]{8,200}$/),
  reason: z.string().trim().min(1).refine(value =>
    Array.from(value).length <= 1_000 && !/[\u0000\uD800-\uDFFF]/u.test(value)),
  lines: z.array(z.object({
    line_id: uuid,
    amount_ex_vat: z.string().regex(/^[0-9]{1,12}(\.[0-9]{1,2})?$/).optional(),
  }).strict()).max(500).optional(),
}).strict()
const money = z.string().regex(/^-?[0-9]+\.[0-9]{2}$/)
const singleCreditReceiptSchema = z.object({
  creditNoteId: uuid,
  creditNumber: z.string().regex(/^KR-[0-9]{6,}$/),
  originalInvoiceId: uuid,
  originalInvoiceNumber: z.string().min(1),
  mode: z.enum(['full', 'lines', 'amount']),
  currency: z.literal('SEK'),
  amountExVat: money,
  vatAmount: money,
  amountIncVat: money,
  issuedBy: uuid,
  issuedAt: z.string().min(1),
  existing: z.boolean(),
  // Originalets aktuella läge: 'credited' när hela fakturan är krediterad.
  originalStatus: z.enum(['issued', 'sent', 'paid', 'overdue', 'credited']),
  creditedAmountIncVat: z.string().regex(/^[0-9]+\.[0-9]{2}$/),
  remainingAmountIncVat: money,
  lines: z.array(z.object({
    originalLineId: uuid, vatRate: z.string(), amountExVat: money, vatAmount: money, amountIncVat: money,
  }).strict()).min(1),
}).strict()
// QB8-3: a credit on an invoice with deducted credit notes never exceeds what is left of the invoice's amount.
// The message names the maximum creditable amount when it is known (shared wording: lib/billing/creditDisplay).
function singleCreditExceedsAmountToPayResponse(maxCreditable: number | null) {
  return NextResponse.json({
    code: 'single_credit_exceeds_amount_to_pay',
    error: creditCapExceededMessage(maxCreditable),
    ...(maxCreditable === null ? {} : { max_creditable_inc_vat: maxCreditable.toFixed(2) }),
  }, { status: 409, headers })
}
const singleCreditFaults = new Map([
  ['42501:single_invoice_credit_forbidden',
    { status: 403, code: 'single_credit_forbidden', error: 'Saknar behörighet att kreditera fakturor i bolaget.' }],
  ['22023:single_invoice_credit_input_invalid',
    { status: 400, code: 'single_credit_input_invalid', error: 'Ange giltiga fakturarader och belopp.' }],
  ['P0002:single_invoice_credit_original_missing',
    { status: 404, code: 'single_credit_original_missing', error: 'Fakturan hittades inte.' }],
  ['55000:single_invoice_credit_original_not_creditable',
    { status: 409, code: 'single_credit_original_not_creditable', error: 'Fakturan kan inte krediteras i detta flöde.' }],
  ['23505:single_invoice_credit_already_reconciled',
    { status: 409, code: 'single_credit_already_reconciled', error: 'Fakturan är redan avstämd mot uppmätt förbrukning och krediteras i avstämningen. En kreditnota till skulle ge kunden pengarna två gånger.' }],
  ['23514:single_invoice_credit_exceeds_remaining',
    { status: 409, code: 'single_credit_exceeds_remaining', error: 'Krediten överstiger kvarvarande krediterbart belopp.' }],
  ['23514:single_invoice_credit_line_invalid',
    { status: 409, code: 'single_credit_exceeds_remaining', error: 'Krediten överstiger kvarvarande krediterbart belopp.' }],
  ['23505:single_invoice_credit_idempotency_conflict',
    { status: 409, code: 'single_credit_idempotency_conflict', error: 'Idempotensnyckeln har redan använts för en annan kredit.' }],
])

// N8: the preview is the same calculation without number, id, date or actor. Nothing is stored.
const singleCreditPreviewReceiptSchema = singleCreditReceiptSchema.omit({
  creditNoteId: true, creditNumber: true, issuedBy: true, issuedAt: true, existing: true,
})

const singleCreditRejected = {
  status: 409, code: 'single_credit_rejected', error: 'Krediten stämmer inte med fakturans aktuella läge.',
}

async function issueSingleCredit(request: NextRequest, id: string, preview = false) {
  try {
    const access = await requireAdminApiAccess(['billing_underlay.export'])
    if (access.response) {
      access.response.headers.set('Cache-Control', 'no-store')
      return access.response
    }
    if (request.headers.get('content-type')?.split(';', 1)[0]?.trim().toLowerCase() !== 'application/json') {
      throw new ApiInputError('Kredit kräver JSON.', 'single_credit_media_type', 415)
    }
    if (!UUID_PATTERN.test(id)) {
      throw new ApiInputError('Ange ett giltigt faktura-ID.', 'single_credit_invoice_id_invalid', 400, 'id')
    }
    const invoiceId = id.toLowerCase()
    const body = await readJsonObject(request, 65_536)
    // A preview takes the lines only; the fixed key and reason satisfy the shared schema and are never sent.
    const input = singleCreditSchema.safeParse(preview && !('idempotency_key' in body) && !('reason' in body)
      ? { ...body, idempotency_key: 'preview-', reason: 'preview' } : preview ? null : body)
    if (!input.success) {
      throw new ApiInputError('Ange idempotensnyckel, motivering och giltiga rader.', 'single_credit_input_invalid', 400)
    }
    const companyId = await requireAdminOperationalCompany(access.guard)
    // QB8-3: refuse early what certainly exceeds the rest of the invoice; the database enforces the cap itself.
    const cap = await readSingleCreditCap(companyId, invoiceId)
    if (singleCreditExceedsAmountToPay(cap, input.data.lines)) {
      return singleCreditExceedsAmountToPayResponse(singleCreditMaxCreditable(cap))
    }
    const requestedLines = input.data.lines?.map(line => ({ line_id: line.line_id.toLowerCase(), amount_ex_vat: line.amount_ex_vat ?? null })) ?? []
    const { data, error } = preview ? await supabaseService.rpc('gridex_preview_single_invoice_credit_v1', {
      p_company_id: companyId, p_original_invoice_id: invoiceId, p_actor_user_id: access.guard.userId, p_lines: requestedLines,
    }) : await supabaseService.rpc('gridex_issue_single_invoice_credit_v1', {
      p_company_id: companyId,
      p_original_invoice_id: invoiceId,
      p_actor_user_id: access.guard.userId,
      p_idempotency_key: input.data.idempotency_key,
      p_reason: input.data.reason,
      p_lines: requestedLines,
    })
    if (error) {
      if (`${error.code}:${error.message}` === '23514:single_invoice_credit_exceeds_amount_to_pay') {
        // The database names the maximum in the error detail ("300.00").
        const detail = typeof error.details === 'string' && /^[0-9]{1,12}\.[0-9]{2}$/.test(error.details) ? Number(error.details) : null
        return singleCreditExceedsAmountToPayResponse(detail ?? singleCreditMaxCreditable(cap))
      }
      const fault = singleCreditFaults.get(`${error.code}:${error.message}`) ??
        (error.code === '23514' ? singleCreditRejected : undefined)
      if (fault) return NextResponse.json({ code: fault.code, error: fault.error }, { status: fault.status, headers })
      throw error
    }
    if (preview) {
      const shown = singleCreditPreviewReceiptSchema.safeParse(data)
      if (!shown.success || shown.data.originalInvoiceId !== invoiceId) throw new Error('single_credit_preview_invalid')
      const p = shown.data
      return NextResponse.json({
        original_invoice_id: p.originalInvoiceId, original_invoice_number: p.originalInvoiceNumber, mode: p.mode, currency: p.currency,
        amount_ex_vat: p.amountExVat, vat_amount: p.vatAmount, amount_inc_vat: p.amountIncVat,
        lines: p.lines.map(line => ({
          original_line_id: line.originalLineId, vat_rate: line.vatRate,
          amount_ex_vat: line.amountExVat, vat_amount: line.vatAmount, amount_inc_vat: line.amountIncVat,
        })),
        original_status: p.originalStatus, credited_amount_inc_vat: p.creditedAmountIncVat, remaining_amount_inc_vat: p.remainingAmountIncVat,
      }, { headers })
    }
    const receipt = singleCreditReceiptSchema.safeParse(data)
    if (!receipt.success || receipt.data.originalInvoiceId !== invoiceId ||
      (!receipt.data.existing && receipt.data.issuedBy !== access.guard.userId)) {
      throw new Error('single_credit_receipt_invalid')
    }
    const r = receipt.data
    const customerNotice = CREDIT_NOTE_EMAIL_STAFF_TEXT[await sendCreditNoteEmail({ companyId, invoiceId, creditNoteId: r.creditNoteId, actorUserId: access.guard.userId })]
    return NextResponse.json({
      customer_notice: customerNotice,
      credit_note_id: r.creditNoteId,
      credit_number: r.creditNumber,
      original_invoice_id: r.originalInvoiceId,
      original_invoice_number: r.originalInvoiceNumber,
      mode: r.mode,
      currency: r.currency,
      amount_ex_vat: r.amountExVat,
      vat_amount: r.vatAmount,
      amount_inc_vat: r.amountIncVat,
      issued_at: r.issuedAt,
      lines: r.lines.map(line => ({
        original_line_id: line.originalLineId, vat_rate: line.vatRate,
        amount_ex_vat: line.amountExVat, vat_amount: line.vatAmount, amount_inc_vat: line.amountIncVat,
      })),
      original_status: r.originalStatus,
      credited_amount_inc_vat: r.creditedAmountIncVat,
      remaining_amount_inc_vat: r.remainingAmountIncVat,
      replayed: r.existing,
    }, { status: r.existing ? 200 : 201, headers })
  } catch (error) {
    if (error instanceof ApiInputError) {
      return NextResponse.json({ error: error.message, code: error.code, ...(error.field ? { field: error.field } : {}) },
        { status: error.status, headers })
    }
    const response = internalApiError({
      context: 'single_invoice_credit',
      error,
      code: 'single_credit_failed',
      message: 'Krediten kunde inte registreras.',
    })
    response.headers.set('Cache-Control', 'no-store')
    return response
  }
}

export async function POST(request: NextRequest, { params }: Props) {
  const modes = request.nextUrl.searchParams.getAll('mode')
  if (modes.length === 1 && modes[0] === 'single_invoice_credit') {
    return issueSingleCredit(request, (await params).id)
  }
  if (modes.length === 1 && modes[0] === 'single_invoice_credit_preview') {
    return issueSingleCredit(request, (await params).id, true)
  }
  const fullCreditReview = modes.length === 1 && modes[0] === 'group_full_credit_review'
  try {
    const { id } = await params
    const access = await requireAdminApiAccess(['billing_underlay.export'])
    if (access.response) {
      if (fullCreditReview) access.response.headers.set('Cache-Control', 'no-store')
      return access.response
    }
    if (!fullCreditReview) {
      return NextResponse.json({ error: 'Kreditfaktura kräver separat kreditunderlag och är därför blockerad tills kreditflödet är aktiverat.' }, { status: 409 })
    }
    if (request.headers.get('content-type')?.split(';', 1)[0]?.trim().toLowerCase() !== 'application/json') {
      throw new ApiInputError('Begäran om granskning kräver JSON.', 'group_full_credit_review_media_type', 415)
    }
    if (!UUID_PATTERN.test(id)) {
      throw new ApiInputError('Ange ett giltigt faktura-ID.', 'group_full_credit_invoice_id_invalid', 400, 'id')
    }
    const invoiceId = id.toLowerCase()
    const input = requestSchema.safeParse(await readJsonObject(request, 8_192))
    if (!input.success) {
      throw new ApiInputError('Ange originalets båda kontrollsummor och en giltig motivering.', 'group_full_credit_review_input_invalid', 400)
    }
    const companyId = await requireAdminOperationalCompany(access.guard)
    const { data, error } = await supabaseService.rpc('gridex_request_group_full_credit_review_v1', {
      p_company_id: companyId,
      p_original_invoice_id: invoiceId,
      p_actor_user_id: access.guard.userId,
      p_original_review_hash: input.data.original_review_hash,
      p_original_document_sha256: input.data.original_document_sha256,
      p_reason: input.data.reason,
    })
    if (error) {
      const fault = expectedFaults.get(`${error.code}:${error.message}`)
      if (fault) return NextResponse.json({ code: fault.code, error: fault.error }, { status: fault.status, headers })
      throw error
    }
    const receipt = receiptSchema.safeParse(data)
    if (!receipt.success || receipt.data.originalInvoiceId !== invoiceId ||
      receipt.data.originalReviewHash !== input.data.original_review_hash ||
      receipt.data.originalDocumentSha256 !== input.data.original_document_sha256 ||
      (!receipt.data.existing && receipt.data.requestedBy !== access.guard.userId)) {
      throw new Error('group_full_credit_review_receipt_invalid')
    }
    return NextResponse.json({
      intent_id: receipt.data.intentId,
      original_invoice_id: invoiceId,
      original_invoice_number: receipt.data.originalInvoiceNumber,
      status: receipt.data.status,
      approval_required: true,
      replayed: receipt.data.existing,
    }, { status: receipt.data.existing ? 200 : 201, headers })
  } catch (error) {
    if (error instanceof ApiInputError) {
      return NextResponse.json({ error: error.message, code: error.code, ...(error.field ? { field: error.field } : {}) },
        { status: error.status, headers })
    }
    const response = internalApiError({
      context: 'group_full_credit_review',
      error,
      code: 'group_full_credit_review_failed',
      message: 'Begäran om helkredit kunde inte registreras.',
    })
    response.headers.set('Cache-Control', 'no-store')
    return response
  }
}
