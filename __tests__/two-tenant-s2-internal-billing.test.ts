// Two-tenant step 2: internal billing reads/writes keyed by a path id.
// - GET /api/internal/invoices/[id]/corrections/preparation (matrix INV-15)
// - GET/POST /api/internal/billing/full-credit-reviews/[id]
// Each route binds the native read/write to the company returned by
// requireAdminOperationalCompany (the session guard), never to a request value.
// The native functions resolve the id only inside p_company_id (WHERE
// company_id = p_company_id ... -> P0002), modelled by the stubs below. An admin
// of company B naming a company A invoice/intent gets 404 and no company A data,
// even with ?company_id=<A> in the URL.
import { NextRequest } from 'next/server'
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

type Row = Record<string, unknown>
const io = vi.hoisted(() => ({
  guard: null as null | { userId: string; companyId: string; roles: string[]; permissions: string[]; isPlatformAdmin: boolean },
  calls: [] as Array<{ name: string; args: Row }>,
  invoiceOwner: '', intentOwner: '',
}))

const companyA = '18000000-0000-4000-8000-00000000000a'
const companyB = '18000000-0000-4000-8000-00000000000b'
const invoiceA = '18000000-0000-4000-8000-0000000000a1'
const underlayA = '18000000-0000-4000-8000-0000000000a2'
const intentA = '18000000-0000-4000-8000-0000000000a3'
const sha = 'a'.repeat(64)

vi.mock('server-only', () => ({}))
vi.mock('@/lib/admin/apiGuards', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/admin/apiGuards')>(),
  requireAdminApiAccess: async () => ({ guard: io.guard }),
  // The membership/permission check itself is covered by the apiGuards suites.
  requireAdminOperationalCompany: async (guard: { companyId: string }) => guard.companyId,
}))
function notFound(message: string) { return Object.assign(new Error(message), { code: 'P0002', message }) }
vi.mock('@/lib/billing/invoiceCorrectionPreparation', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/billing/invoiceCorrectionPreparation')>(),
  readInvoiceCorrectionPreparation: async (input: Row) => {
    io.calls.push({ name: 'readInvoiceCorrectionPreparation', args: input })
    if (input.companyId !== io.invoiceOwner || input.invoiceId !== invoiceA) throw notFound('invoice_correction_original_not_found')
    return { status: 'awaiting_metering_evidence', original: { invoiceId: invoiceA, invoiceNumber: 'A-INV-SECRET' }, reason: 'missing_final_values' }
  },
}))
const receipt = () => ({
  intentId: intentA, intentSha256: sha, environment: 'test', originalInvoiceId: invoiceA, originalReviewHash: sha,
  originalDocumentSha256: sha, originalCalculationSha256: sha, reason: 'dubbelfakturerad', requestedAt: '2026-12-01T08:00:00Z',
  originalInvoiceNumber: 'A-INV-SECRET', currency: 'SEK', amountExVat: '100.00', vatAmount: '25.00', amountIncVat: '125.00',
  status: 'pending_finance_review', decisionId: null, outcome: null, decidedAt: null,
})
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { rpc: async (name: string, args: Row) => {
  io.calls.push({ name, args })
  if (args.p_company_id !== io.intentOwner || args.p_intent_id !== intentA) {
    return { data: null, error: { code: 'P0002', message: 'invoice_group_full_credit_intent_missing' } }
  }
  if (name === 'gridex_record_group_full_credit_finance_decision_v1') {
    return { data: { intentId: intentA, intentSha256: sha, environment: 'test', originalInvoiceId: invoiceA, originalReviewHash: sha,
      originalDocumentSha256: sha, originalCalculationSha256: sha, decisionId: '18000000-0000-4000-8000-0000000000d1',
      decidedBy: args.p_actor_user_id, decidedAt: '2026-12-01T09:00:00Z', status: 'finance_decision_recorded', outcome: args.p_outcome, existing: false }, error: null }
  }
  return { data: receipt(), error: null }
} } }))

type Handler = (request: NextRequest, context: { params: Promise<{ id: string }> }) => Promise<Response>
let preparation: Handler
let review: { GET: Handler; POST: Handler }
beforeAll(async () => {
  preparation = (await import('@/app/api/internal/invoices/[id]/corrections/preparation/route')).GET as unknown as Handler
  review = await import('@/app/api/internal/billing/full-credit-reviews/[id]/route') as unknown as typeof review
}, 120_000)

function actAsAdminOf(companyId: string) {
  io.guard = { userId: `18000000-0000-4000-8000-00000000005${companyId.slice(-1)}`, companyId, roles: ['admin'], isPlatformAdmin: false,
    permissions: ['billing_underlay.export', 'billing_adjustment.full_credit_decide'] }
}
beforeEach(() => { io.calls = []; io.invoiceOwner = companyA; io.intentOwner = companyA })

const calls = {
  'GET invoices/[id]/corrections/preparation': () => preparation(
    new NextRequest(`https://ops.example.test/api/internal/invoices/${invoiceA}/corrections/preparation?original_underlay_id=${underlayA}&company_id=${companyA}`),
    { params: Promise.resolve({ id: invoiceA }) }),
  'GET billing/full-credit-reviews/[id]': () => review.GET(
    new NextRequest(`https://ops.example.test/api/internal/billing/full-credit-reviews/${intentA}?company_id=${companyA}`),
    { params: Promise.resolve({ id: intentA }) }),
  'POST billing/full-credit-reviews/[id]': () => review.POST(
    new NextRequest(`https://ops.example.test/api/internal/billing/full-credit-reviews/${intentA}?company_id=${companyA}`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ intent_sha256: sha, outcome: 'approved' }),
    }), { params: Promise.resolve({ id: intentA }) }),
} as const

describe.each(Object.keys(calls) as Array<keyof typeof calls>)('/api/internal/%s', name => {
  it('returns 404 to an admin of company B for a company A id and binds the native call to company B', async () => {
    actAsAdminOf(companyB)
    const response = await calls[name]()
    expect(response.status).toBe(404)
    expect(await response.text()).not.toContain('A-INV-SECRET')
    expect(io.calls).toHaveLength(1)
    const args = io.calls[0].args
    expect(args.companyId ?? args.p_company_id).toBe(companyB)
  })

  it('reaches the company A record for an admin of company A (positive control)', async () => {
    actAsAdminOf(companyA)
    const response = await calls[name]()
    expect(response.status).not.toBe(404)
    expect(response.status).toBeLessThan(500)
  })
})
