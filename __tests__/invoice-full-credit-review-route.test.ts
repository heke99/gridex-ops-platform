import { NextRequest, NextResponse } from 'next/server'
import { beforeEach, expect, it, vi } from 'vitest'
import { POST } from '@/app/api/internal/invoices/[id]/credit/route'

const io = vi.hoisted(() => ({ access: vi.fn(), company: vi.fn(), rpc: vi.fn() }))
vi.mock('@/lib/admin/apiGuards', () => ({
  requireAdminApiAccess: io.access,
  requireAdminOperationalCompany: io.company,
}))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { rpc: io.rpc } }))

const invoiceId = '38fb0075-0000-4000-8000-000000000001'
const companyId = '38fb0075-0000-4000-8000-000000000002'
const actorId = '38fb0075-0000-4000-8000-000000000003'
const otherActorId = '38fb0075-0000-4000-8000-000000000004'
const intentId = '38fb0075-0000-4000-8000-000000000005'
const reviewHash = 'd'.repeat(64)
const documentSha = 'a'.repeat(64)
const reason = 'Felaktigt underlag behöver granskas.'
const guard = { userId: actorId }
const body = { original_review_hash: reviewHash, original_document_sha256: documentSha, reason }
const receipt = {
  intentId, originalInvoiceId: invoiceId, originalReviewHash: reviewHash,
  originalDocumentSha256: documentSha, originalInvoiceNumber: 'FX-100001',
  environment: 'test', requestedBy: actorId, requestedAt: '2026-11-29T20:13:11.123456+00:00',
  status: 'pending_finance_review', existing: false,
}
const optIn = '?mode=group_full_credit_review'
const legacyMessage = 'Kreditfaktura kräver separat kreditunderlag och är därför blockerad tills kreditflödet är aktiverat.'

beforeEach(() => {
  vi.resetAllMocks()
  io.access.mockResolvedValue({ guard })
  io.company.mockResolvedValue(companyId)
  io.rpc.mockResolvedValue({ data: receipt, error: null })
})

function submit({
  pathId = invoiceId, query = optIn, json = JSON.stringify(body),
  contentType = 'application/json',
}: { pathId?: string; query?: string; json?: string | null; contentType?: string } = {}) {
  const request = new NextRequest(`http://localhost/api/internal/invoices/${pathId}/credit${query}`, {
    method: 'POST',
    headers: { 'Content-Type': contentType },
    body: json,
  })
  return POST(request, { params: Promise.resolve({ id: pathId }) })
}

it.each([
  ['', null],
  ['', '{invalid original body'],
  ['', JSON.stringify(body)],
  ['?mode=invoice_credit', JSON.stringify(body)],
  [`${optIn}&mode=invoice_credit`, JSON.stringify(body)],
])('keeps the legacy 409 and never resolves a write scope without exact opt-in (%s)', async (query, json) => {
  const response = await submit({ query, json, pathId: 'legacy-id' })
  expect(response.status).toBe(409)
  expect(await response.json()).toEqual({ error: legacyMessage })
  expect(io.access).toHaveBeenCalledExactlyOnceWith(['billing_underlay.export'])
  expect(io.company).not.toHaveBeenCalled()
  expect(io.rpc).not.toHaveBeenCalled()
})

it('preserves authentication denial and never sends a command', async () => {
  io.access.mockResolvedValue({ response: NextResponse.json({ error: 'Ej inloggad' }, { status: 401 }) })
  const response = await submit()
  expect(response.status).toBe(401)
  expect(response.headers.get('Cache-Control')).toBe('no-store')
  expect(io.company).not.toHaveBeenCalled()
  expect(io.rpc).not.toHaveBeenCalled()
})

it('does not send a command if the server cannot resolve the active operational company', async () => {
  io.company.mockRejectedValue(new Error('Synthetic scope unavailable'))
  const response = await submit()
  expect(response.status).toBe(500)
  expect(response.headers.get('Cache-Control')).toBe('no-store')
  expect(io.rpc).not.toHaveBeenCalled()
})

it('posts only the native review request with authenticated scope and verified immutable hashes', async () => {
  const response = await submit({
    pathId: invoiceId.toUpperCase(), contentType: 'application/json; charset=UTF-8',
    json: JSON.stringify({ ...body, reason: ` ${reason} ` }),
  })
  expect(response.status).toBe(201)
  expect(response.headers.get('Cache-Control')).toBe('no-store')
  expect(await response.json()).toEqual({
    intent_id: intentId, original_invoice_id: invoiceId, original_invoice_number: 'FX-100001',
    status: 'pending_finance_review', approval_required: true, replayed: false,
  })
  expect(io.company).toHaveBeenCalledExactlyOnceWith(guard)
  expect(io.rpc).toHaveBeenCalledExactlyOnceWith('gridex_request_group_full_credit_review_v1', {
    p_company_id: companyId, p_original_invoice_id: invoiceId, p_actor_user_id: actorId,
    p_original_review_hash: reviewHash, p_original_document_sha256: documentSha, p_reason: reason,
  })
})

it('accepts an exact native replay with someone else as the original requester', async () => {
  io.rpc.mockResolvedValue({ data: { ...receipt, existing: true, requestedBy: otherActorId }, error: null })
  const response = await submit()
  expect(response.status).toBe(200)
  expect(await response.json()).toMatchObject({ intent_id: intentId, status: 'pending_finance_review', replayed: true })
  expect(io.rpc).toHaveBeenCalledTimes(1)
})

it.each([
  [JSON.stringify({ ...body, actor_user_id: otherActorId }), 400],
  [JSON.stringify({ ...body, company_id: companyId }), 400],
  [JSON.stringify({ ...body, credit_amount: 125.05 }), 400],
  [JSON.stringify({ ...body, original_underlay_id: invoiceId }), 400],
  [JSON.stringify({ ...body, reason: '' }), 400],
  [JSON.stringify({ ...body, reason: '⚡'.repeat(1_001) }), 400],
  [JSON.stringify({ ...body, reason: 'null\u0000byte' }), 400],
  [JSON.stringify({ ...body, original_document_sha256: 'wrong' }), 400],
  ['{"bad":', 400],
  [null, 400],
  [JSON.stringify({ ...body, reason: 'x'.repeat(8_193) }), 413],
])('rejects invalid explicit review inputs before the native call (%s)', async (json, status) => {
  const response = await submit({ json })
  expect(response.status).toBe(status)
  expect(response.headers.get('Cache-Control')).toBe('no-store')
  expect(io.company).not.toHaveBeenCalled()
  expect(io.rpc).not.toHaveBeenCalled()
})

it('rejects an unsupported request media type and an invalid invoice identifier', async () => {
  expect((await submit({ contentType: 'text/plain' })).status).toBe(415)
  expect((await submit({ pathId: 'invalid' })).status).toBe(400)
  expect(io.rpc).not.toHaveBeenCalled()
})

it.each([
  ['42501', 'invoice_group_full_credit_review_forbidden', 403, 'group_full_credit_review_forbidden'],
  ['P0002', 'invoice_group_full_credit_original_missing', 404, 'group_full_credit_original_missing'],
  ['40001', 'invoice_group_full_credit_original_changed', 409, 'group_full_credit_original_changed'],
  ['23505', 'invoice_group_full_credit_review_conflict', 409, 'group_full_credit_review_conflict'],
  ['23514', 'invoice_group_file_source_invalid', 409, 'group_full_credit_original_changed'],
  ['23514', 'invoice_group_file_not_issued', 409, 'group_full_credit_original_changed'],
  ['23514', 'finance_copy_retention_tombstoned', 410, 'group_full_credit_original_retired'],
])('projects explicitly recognized native outcomes %s %s', async (code, message, status, publicCode) => {
  io.rpc.mockResolvedValue({ data: null, error: { code, message } })
  const response = await submit()
  expect(response.status).toBe(status)
  expect(response.headers.get('Cache-Control')).toBe('no-store')
  expect(await response.json()).toMatchObject({ code: publicCode })
})

it.each([
  { originalInvoiceId: otherActorId },
  { originalReviewHash: documentSha },
  { originalDocumentSha256: reviewHash },
  { originalInvoiceNumber: '  ' },
  { requestedBy: otherActorId },
  { requestedAt: 'tomorrow' },
  { environment: 'staging' },
  { status: 'issued' },
  { intentId: 'bad' },
  { existing: null },
  { creditInvoiceId: 'unexpected' },
])('fails safely when native returns a mismatched or invalid receipt (%j)', async (change) => {
  io.rpc.mockResolvedValue({ data: { ...receipt, ...change }, error: null })
  const response = await submit()
  expect(response.status).toBe(500)
  expect(await response.json()).toMatchObject({ code: 'group_full_credit_review_failed' })
})

it('keeps unknown database error text out of the response', async () => {
  io.rpc.mockResolvedValue({ data: null, error: { code: '42501', message: 'Internal test detail' } })
  const response = await submit()
  expect(response.status).toBe(500)
  expect(await response.json()).toEqual({
    error: 'Begäran om helkredit kunde inte registreras.',
    code: 'group_full_credit_review_failed',
    trace_id: expect.any(String),
  })
})
