import { NextRequest, NextResponse } from 'next/server'
import { beforeEach, expect, it, vi } from 'vitest'
import { GET, POST } from '@/app/api/internal/billing/full-credit-reviews/[id]/route'

const io = vi.hoisted(() => ({ access: vi.fn(), company: vi.fn(), rpc: vi.fn() }))
vi.mock('@/lib/admin/apiGuards', () => ({
  requireAdminApiAccess: io.access,
  requireAdminOperationalCompany: io.company,
}))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { rpc: io.rpc } }))

const id = (suffix: number) => `f91c0075-0000-4000-8000-${String(suffix).padStart(12, '0')}`
const [intentId, companyId, actorId, originalInvoiceId, decisionId, otherActorId] = [1, 2, 3, 4, 5, 6].map(id)
const guard = { userId: actorId }
const permission = 'billing_adjustment.full_credit_decide'
const requestedAt = '2026-11-29T20:13:11.123456+00:00'
const decidedAt = '2026-11-29T23:13:27.001+02:00'
const scope = {
  intentId, intentSha256: 'a'.repeat(64), environment: 'test', originalInvoiceId,
  originalReviewHash: 'b'.repeat(64), originalDocumentSha256: 'c'.repeat(64), originalCalculationSha256: 'd'.repeat(64),
}
const reason = 'Kontrollera helkredit mot originalfakturan.'
const readReceipt = {
  ...scope, reason, requestedAt,
  originalInvoiceNumber: 'FX-100001', currency: 'SEK',
  amountExVat: '100.0400', vatAmount: '25.01', amountIncVat: '125.05',
  status: 'pending_finance_review', decisionId: null, outcome: null, decidedAt: null,
}
const decisionReceipt = {
  ...scope, decisionId, decidedBy: actorId, decidedAt,
  status: 'finance_decision_recorded', outcome: 'approved', existing: false,
}
const input = { intent_sha256: scope.intentSha256, outcome: 'approved' }

beforeEach(() => {
  vi.resetAllMocks()
  io.access.mockResolvedValue({ guard })
  io.company.mockResolvedValue(companyId)
})

function get(pathId = intentId, query = '') {
  return GET(new NextRequest(`http://localhost/api/internal/billing/full-credit-reviews/${pathId}${query}`),
    { params: Promise.resolve({ id: pathId }) })
}

function post({
  pathId = intentId, json = JSON.stringify(input), contentType = 'application/json',
}: { pathId?: string; json?: string | null; contentType?: string } = {}) {
  return POST(new NextRequest(`http://localhost/api/internal/billing/full-credit-reviews/${pathId}`, {
    method: 'POST', headers: { 'Content-Type': contentType }, body: json,
  }), { params: Promise.resolve({ id: pathId }) })
}

it.each([get, post])('requires the explicit finance guard and preserves access denial on %p', async request => {
  io.access.mockResolvedValue({ response: NextResponse.json({ error: 'Ej behörig' }, { status: 403 }) })
  const response = await request()
  expect(response.status).toBe(403)
  expect(response.headers.get('Cache-Control')).toBe('no-store')
  expect(io.access).toHaveBeenCalledExactlyOnceWith([permission])
  expect(io.company).not.toHaveBeenCalled()
  expect(io.rpc).not.toHaveBeenCalled()
})

it('reads the current scoped intent and preserves exact frozen decimal strings', async () => {
  io.rpc.mockResolvedValue({ data: readReceipt, error: null })

  const response = await get(intentId.toUpperCase(), `?company_id=${id(77)}`)
  expect(response.status).toBe(200)
  expect(response.headers.get('Cache-Control')).toBe('no-store')
  expect(await response.json()).toEqual({
    intent_id: intentId, intent_sha256: scope.intentSha256, environment: 'test', reason,
    requested_at: requestedAt, status: 'pending_finance_review',
    original: {
      invoice_id: originalInvoiceId, invoice_number: 'FX-100001', currency: 'SEK',
      document_sha256: scope.originalDocumentSha256, review_hash: scope.originalReviewHash,
      calculation_sha256: scope.originalCalculationSha256,
      amount_ex_vat: '100.0400', vat_amount: '25.01', amount_inc_vat: '125.05',
    },
    decision: null,
  })
  expect(io.access).toHaveBeenCalledExactlyOnceWith([permission])
  expect(io.company).toHaveBeenCalledExactlyOnceWith(guard)
  expect(io.rpc).toHaveBeenCalledExactlyOnceWith('gridex_read_group_full_credit_finance_review_v1', {
    p_company_id: companyId, p_intent_id: intentId, p_actor_user_id: actorId,
  })
})

it('projects a previously recorded rejection separately from the original', async () => {
  io.rpc.mockResolvedValue({
    data: { ...readReceipt, status: 'finance_decision_recorded', decisionId, outcome: 'rejected', decidedAt },
    error: null,
  })
  expect(await (await get()).json()).toMatchObject({
    status: 'finance_decision_recorded',
    decision: { decision_id: decisionId, outcome: 'rejected', decided_at: decidedAt },
    original: { invoice_id: originalInvoiceId, amount_inc_vat: '125.05' },
  })
})

it.each([
  { intentId: id(88) },
  { intentSha256: 'wrong' },
  { status: 'pending_finance_review', decisionId },
  { status: 'finance_decision_recorded', outcome: 'approved' },
  { amountIncVat: 125.05 },
  { vatAmount: 'Infinity' },
  { originalDocumentSha256: 'invalid' },
  { environment: 'staging' },
  { issuedCreditId: id(88) },
])('refuses to expose a malformed or wrong-intent read receipt (%j)', async change => {
  io.rpc.mockResolvedValue({ data: { ...readReceipt, ...change }, error: null })
  const response = await get()
  expect(response.status).toBe(500)
  expect(response.headers.get('Cache-Control')).toBe('no-store')
  expect(await response.json()).toMatchObject({ code: 'group_full_credit_finance_read_failed' })
})

it('submits only the finance decision and validates its exact actor, intent and outcome', async () => {
  io.rpc.mockResolvedValue({ data: decisionReceipt, error: null })
  const response = await post({
    pathId: intentId.toUpperCase(), contentType: 'application/json; charset=UTF-8',
    json: JSON.stringify({ ...input, note: '  Beslutsunderlaget granskat.  ' }),
  })

  expect(response.status).toBe(201)
  expect(response.headers.get('Cache-Control')).toBe('no-store')
  expect(await response.json()).toEqual({
    decision_id: decisionId, intent_id: intentId, intent_sha256: scope.intentSha256,
    original_invoice_id: originalInvoiceId, outcome: 'approved', status: 'finance_decision_recorded',
    environment: 'test', decided_at: decidedAt, replayed: false,
  })
  expect(io.access).toHaveBeenCalledExactlyOnceWith([permission])
  expect(io.company).toHaveBeenCalledExactlyOnceWith(guard)
  expect(io.rpc).toHaveBeenCalledExactlyOnceWith('gridex_record_group_full_credit_finance_decision_v1', {
    p_company_id: companyId, p_intent_id: intentId, p_actor_user_id: actorId,
    p_intent_sha256: scope.intentSha256, p_outcome: 'approved', p_note: 'Beslutsunderlaget granskat.',
  })
})

it('acknowledges an exact recorded rejection replay and canonicalizes an empty optional note', async () => {
  io.rpc.mockResolvedValue({ data: { ...decisionReceipt, outcome: 'rejected', existing: true }, error: null })
  const response = await post({ json: JSON.stringify({ ...input, outcome: 'rejected', note: '   ' }) })
  expect(response.status).toBe(200)
  expect(await response.json()).toMatchObject({ decision_id: decisionId, outcome: 'rejected', replayed: true })
  expect(io.rpc).toHaveBeenCalledExactlyOnceWith('gridex_record_group_full_credit_finance_decision_v1',
    expect.objectContaining({ p_note: null, p_outcome: 'rejected' }))
})

it.each([
  { intentId: id(12) },
  { intentSha256: scope.originalDocumentSha256 },
  { outcome: 'rejected' },
  { decidedBy: otherActorId, existing: true },
  { status: 'issued' },
  { decidedAt: 'later' },
  { existing: null },
  { originalReviewHash: 'invalid' },
])('withholds an invalid or mismatched decision receipt (%j)', async change => {
  io.rpc.mockResolvedValue({ data: { ...decisionReceipt, ...change }, error: null })
  const response = await post()
  expect(response.status).toBe(500)
  expect(await response.json()).toMatchObject({ code: 'group_full_credit_finance_decision_failed' })
})

it.each([
  ['unrecognized outcome', { ...input, outcome: 'issue_credit' }],
  ['foreign company', { ...input, company_id: id(99) }],
  ['caller actor', { ...input, actor_user_id: otherActorId }],
  ['monetary payload', { ...input, amount: -125.05 }],
  ['stale-looking malformed digest', { ...input, intent_sha256: 'bad' }],
  ['NUL note', { ...input, note: 'nul\u0000note' }],
  ['overlong note', { ...input, note: '🚀'.repeat(1_001) }],
])('rejects %s before the operational lookup', async (_, value) => {
  const response = await post({ json: JSON.stringify(value) })
  expect(response.status).toBe(400)
  expect(response.headers.get('Cache-Control')).toBe('no-store')
  expect(io.company).not.toHaveBeenCalled()
  expect(io.rpc).not.toHaveBeenCalled()
})

it('rejects malformed route IDs, bodies, and media type before calling native', async () => {
  expect((await get('bad-id')).status).toBe(400)
  expect((await post({ pathId: 'bad-id' })).status).toBe(400)
  expect((await post({ contentType: 'text/plain' })).status).toBe(415)
  expect((await post({ json: '{ invalid' })).status).toBe(400)
  expect((await post({ json: null })).status).toBe(400)
  expect((await post({ json: JSON.stringify({ ...input, note: 'x'.repeat(8_193) }) })).status).toBe(413)
  expect(io.company).not.toHaveBeenCalled()
  expect(io.rpc).not.toHaveBeenCalled()
})

it.each([
  ['42501', 'invoice_group_full_credit_finance_forbidden', 403, 'group_full_credit_finance_forbidden'],
  ['P0002', 'invoice_group_full_credit_intent_missing', 404, 'group_full_credit_intent_missing'],
  ['40001', 'invoice_group_full_credit_intent_changed', 409, 'group_full_credit_intent_changed'],
  ['40001', 'invoice_group_full_credit_original_changed', 409, 'group_full_credit_original_changed'],
  ['23514', 'invoice_group_file_source_invalid', 409, 'group_full_credit_original_changed'],
  ['23514', 'invoice_group_file_not_issued', 409, 'group_full_credit_original_changed'],
  ['23505', 'invoice_group_full_credit_finance_conflict', 409, 'group_full_credit_finance_conflict'],
  ['23514', 'finance_copy_retention_tombstoned', 410, 'group_full_credit_original_retired'],
  ['22023', 'invoice_group_full_credit_finance_input_invalid', 400, 'group_full_credit_finance_input_invalid'],
])('maps a known native outcome on both methods (%s %s)', async (code, message, status, publicCode) => {
  io.rpc.mockResolvedValue({ data: null, error: { code, message } })
  for (const request of [get, post]) {
    const response = await request()
    expect(response.status).toBe(status)
    expect(response.headers.get('Cache-Control')).toBe('no-store')
    expect(await response.json()).toMatchObject({ code: publicCode })
  }
})

it('fails closed when operational company cannot be resolved', async () => {
  io.company.mockRejectedValue(new Error('Synthetic operational company unavailable'))
  for (const request of [get, post]) expect((await request()).status).toBe(500)
  expect(io.rpc).not.toHaveBeenCalled()
})

it('redacts unexpected DB fault details and does not fall back to issuing a credit', async () => {
  io.rpc.mockResolvedValue({ data: null, error: { code: '42501', message: 'Internal test detail' } })
  const response = await post()
  expect(response.status).toBe(500)
  expect(response.headers.get('Cache-Control')).toBe('no-store')
  expect(await response.json()).toEqual({
    error: 'Ekonomibeslutet kunde inte registreras.',
    code: 'group_full_credit_finance_decision_failed',
    trace_id: expect.any(String),
  })
  expect(io.rpc).toHaveBeenCalledTimes(1)
})
