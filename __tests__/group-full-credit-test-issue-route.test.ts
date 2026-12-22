// N8: the approved credit of a consolidated invoice can be issued in test from the finance review
import { NextRequest } from 'next/server'
import { beforeEach, expect, it, vi } from 'vitest'

const io = vi.hoisted(() => ({ access: vi.fn(), company: vi.fn(), rpc: vi.fn() }))
vi.mock('@/lib/admin/apiGuards', () => ({ requireAdminApiAccess: io.access, requireAdminOperationalCompany: io.company }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { rpc: io.rpc } }))
import { POST } from '@/app/api/internal/billing/full-credit-reviews/[id]/test-credit/route'

const [intent, company, actor, decision, invoice, credit] = [1, 2, 3, 4, 5, 6].map(n => `42000000-0000-4000-8000-${String(n).padStart(12, '0')}`)
const hash = 'c'.repeat(64)
const submit = (body: unknown = { decision_id: decision, intent_sha256: hash }) => POST(new NextRequest('http://x/', { method: 'POST',
  headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }), { params: Promise.resolve({ id: intent }) })
beforeEach(() => {
  vi.resetAllMocks()
  io.access.mockResolvedValue({ guard: { userId: actor } })
  io.company.mockResolvedValue(company)
  io.rpc.mockResolvedValue({ error: null, data: { creditId: credit, creditNumber: 'T-9', bodySha256: hash, originalInvoiceId: invoice, issuedAt: '2026-12-22T10:00:00Z',
    environment: 'test', status: 'internal_test_credit_issued', existing: false } })
})

it('binds the company, the actor and the finance decision', async () => {
  const response = await submit()
  expect(response.status).toBe(201)
  expect(await response.json()).toMatchObject({ credit_number: 'T-9', original_invoice_id: invoice, environment: 'test' })
  expect(io.access).toHaveBeenCalledWith(['billing_underlay.export'])
  expect(io.rpc).toHaveBeenCalledExactlyOnceWith('gridex_issue_group_full_credit_test_v1', { p_company_id: company, p_intent_id: intent, p_finance_decision_id: decision, p_intent_sha256: hash, p_actor_user_id: actor })
})
it('explains a missing approval and rejects other input or an unexpected receipt', async () => {
  expect((await submit({ decision_id: 'x' })).status).toBe(400)
  expect(io.rpc).not.toHaveBeenCalled()
  io.rpc.mockResolvedValueOnce({ data: null, error: { code: '23514', message: 'invoice_group_full_credit_finance_approval_required' } })
  const refused = await submit()
  expect(refused.status).toBe(409)
  expect((await refused.json()).error).toContain('godkännande från ekonomi')
  io.rpc.mockResolvedValueOnce({ data: { environment: 'production' }, error: null })
  expect((await submit()).status).toBe(500)
})
