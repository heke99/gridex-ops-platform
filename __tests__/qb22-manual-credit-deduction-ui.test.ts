// finding: QB22 (owner decision 2026-12-20) — staff approve, after review, the deduction of a credit note whose
// original the invoice provider credited; the customer card shows both states and the server action is tenant bound.
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'

type Row = Record<string, unknown>
const io = vi.hoisted(() => ({
  calls: [] as Array<{ name: string; args: Row }>,
  rows: new Map<string, Row[]>(),
  rpcResult: null as null | { data: unknown; error: { code?: string; message?: string } | null },
  viewer: null as null | { userId: string; companyId: string | null; permissions: string[]; roles: string[]; isPlatformAdmin: boolean },
  scopeCompany: null as string | null,
  platformAdmin: false,
  customers: new Set<string>(),
  revalidated: [] as string[],
  guardCompanies: [] as string[],
}))

vi.mock('server-only', () => ({}))
vi.mock('next/cache', () => ({ revalidatePath: (path: string) => { io.revalidated.push(path) } }))
vi.mock('@/lib/supabase/service', () => ({
  supabaseService: {
    rpc: async (name: string, args: Row) => {
      io.calls.push({ name, args })
      if (name === 'gridex_customer_credit_balance_v2') {
        return { data: io.rows.get(`${args.p_company_id}/${args.p_customer_id}`) ?? [], error: null }
      }
      return io.rpcResult ?? { data: null, error: { code: 'XX000', message: 'unexpected' } }
    },
  },
}))
vi.mock('@/lib/admin/guards', () => ({
  requireAdminAccess: async () => io.viewer,
  isPlatformAdminContext: (viewer: { isPlatformAdmin: boolean }) => viewer.isPlatformAdmin,
  requireAdminActionAccess: async (permissions: string[]) => {
    if (!io.viewer || (!io.viewer.isPlatformAdmin && !permissions.every(p => io.viewer!.permissions.includes(p)))) throw new Error('Forbidden')
    return io.viewer
  },
  requireCompanyOperationalActionAccess: async (companyId: string) => {
    io.guardCompanies.push(companyId)
    if (!io.viewer!.isPlatformAdmin && io.viewer!.companyId !== companyId) throw new Error('Du saknar aktiv ändringsbehörighet för valt bolag.')
    return io.viewer
  },
}))
vi.mock('@/lib/tenant/adminScope', () => ({
  resolveAdminTenantReadScope: async () => ({ isPlatformAdmin: io.platformAdmin, companyId: io.scopeCompany, companyName: null }),
}))
vi.mock('@/lib/supabase/tenantQuery', () => ({
  tenantSelect: (companyId: string) => ({
    eq: (_column: string, value: string) => ({
      maybeSingle: async () => ({ data: io.customers.has(`${companyId}/${value}`) ? { id: value } : null, error: null }),
    }),
  }),
}))

import CustomerPendingCreditCard from '@/components/admin/customers/CustomerPendingCreditCard'
import { approveCreditDeductionAction, withdrawCreditDeductionAction } from '@/app/admin/customers/[id]/credit-deduction-actions'
import { parseCustomerCreditBalanceRow } from '@/lib/billing/customerCreditBalance'
import { creditDeductionApprovedText, pendingCreditStatusText } from '@/lib/billing/creditDisplay'

const companyA = '38300000-0000-4000-8000-00000000000a'
const companyB = '38300000-0000-4000-8000-00000000000b'
const customer = '38300000-0000-4000-8000-000000000010'
const staffA = '38300000-0000-4000-8000-000000000100'
const staffB = '38300000-0000-4000-8000-000000000101'
const noteWaiting = '38300000-0000-4000-8000-000000000061'
const noteApproved = '38300000-0000-4000-8000-000000000062'
const original = '38300000-0000-4000-8000-000000000020'
const next = '38300000-0000-4000-8000-000000000021'
const approvalId = '38300000-0000-4000-8000-000000000070'

const waiting: Row = {
  credit_note_id: noteWaiting, credit_number: 'KR-000001', issued_at: '2026-12-01T10:00:00+00:00', original_invoice_id: original,
  original_invoice_number: 'F-1001', note_amount_inc_vat: '145.00', deducted_inc_vat: '0.00', remaining_inc_vat: '145.00',
  deductible: false, deduction_state: 'awaiting_review', approval: null, allocations: [],
}
const approval = { approvalId, approvedBy: staffA, approvedByLabel: 'Anna Andersson', approvedAt: '2026-12-20T09:00:00+00:00',
  reason: 'Capway krediterade fel faktura' }
const approved: Row = {
  credit_note_id: noteApproved, credit_number: 'KR-000002', issued_at: '2026-12-02T10:00:00+00:00', original_invoice_id: original,
  original_invoice_number: 'F-1001', note_amount_inc_vat: '375.00', deducted_inc_vat: '0.00', remaining_inc_vat: '375.00',
  deductible: true, deduction_state: 'approved', approval, allocations: [],
}

const plain = (html: string) => html.replace(/\u00a0|\u202f/g, ' ')
async function render(companyId: string, canApproveDeduction?: boolean) {
  const element = await CustomerPendingCreditCard({ companyId, customerId: customer, canReadBilling: true, canApproveDeduction })
  return element ? plain(renderToStaticMarkup(element)) : ''
}

function form(values: Record<string, string>) {
  const data = new FormData()
  for (const [key, value] of Object.entries(values)) data.set(key, value)
  return data
}
const idle = { status: 'idle' as const, message: '' }

beforeEach(() => {
  io.calls = []
  io.revalidated = []
  io.guardCompanies = []
  io.rpcResult = null
  io.rows = new Map([[`${companyA}/${customer}`, [waiting, approved]], [`${companyB}/${customer}`, []]])
  io.viewer = { userId: staffA, companyId: companyA, permissions: ['billing_adjustment.full_credit_decide'], roles: [], isPlatformAdmin: false }
  io.scopeCompany = companyA
  io.platformAdmin = false
  io.customers = new Set([`${companyA}/${customer}`])
})

describe('QB22 card', () => {
  it('renders both states: awaiting review with the approval form, approved with who approved and the withdraw action', async () => {
    const html = await render(companyA)
    expect(io.calls).toEqual([{ name: 'gridex_customer_credit_balance_v2', args: { p_company_id: companyA, p_customer_id: customer } }])
    expect(html).toContain('Väntar på granskning')
    expect(html).toContain('Granska och godkänn avdrag')
    expect(html).toContain('name="reason"')
    expect(html).toMatch(/type="checkbox" required="" [^>]*name="confirm" value="yes"/)
    expect(html).toContain('Godkänd för avdrag av Anna Andersson 2026-12-20')
    expect(html).toContain('Skäl: Capway krediterade fel faktura')
    expect(html).toContain('Ångra godkännande')
    expect(html).toContain(`name="company_id" value="${companyA}"`)
    // Only the approved note counts in what is deducted next.
    expect(html).toMatch(/customer-pending-credit-total">375,00 kr</)
    // One form of each kind, on the right notes.
    expect(html.match(/data-testid="credit-deduction-approve"/g)).toHaveLength(1)
    expect(html.match(/data-testid="credit-deduction-withdraw"/g)).toHaveLength(1)
  })

  it('shows the approval but no withdraw action once something is allocated', async () => {
    io.rows.set(`${companyA}/${customer}`, [{ ...approved, deducted_inc_vat: '100.00', remaining_inc_vat: '275.00',
      allocations: [{ targetInvoiceId: next, targetInvoiceNumber: 'F-1002', amountIncVat: '100.00', allocatedAt: '2026-12-21T09:00:00+00:00', releasedAt: null }] }])
    const html = await render(companyA)
    expect(html).toContain('Godkänd för avdrag av Anna Andersson')
    expect(html).not.toContain('Ångra godkännande')
  })

  it('shows status but no forms without the credit decision right, or for another company\'s viewer', async () => {
    io.viewer = { ...io.viewer!, permissions: ['billing_underlay.read'] }
    let html = await render(companyA)
    expect(html).toContain('Väntar på granskning')
    expect(html).toContain('Godkänd för avdrag av Anna Andersson')
    expect(html).not.toContain('Granska och godkänn avdrag')
    expect(html).not.toContain('Ångra godkännande')
    io.viewer = { userId: staffB, companyId: companyB, permissions: ['billing_adjustment.full_credit_decide'], roles: [], isPlatformAdmin: false }
    html = await render(companyA)
    expect(html).not.toContain('Granska och godkänn avdrag')
    expect(await render(companyA, false)).not.toContain('Granska och godkänn avdrag')
  })

  it('reads strictly: an approved note without its approval or a waiting note marked deductible is refused', () => {
    expect(parseCustomerCreditBalanceRow(approved)).toMatchObject({ deductionState: 'approved', approvalWithdrawable: true,
      approval: { approvedByLabel: 'Anna Andersson' } })
    expect(parseCustomerCreditBalanceRow({ ...approved, approval: null })).toBeNull()
    expect(parseCustomerCreditBalanceRow({ ...waiting, deductible: true })).toBeNull()
    expect(parseCustomerCreditBalanceRow({ ...waiting, approval })).toBeNull()
    expect(parseCustomerCreditBalanceRow({ ...waiting, deduction_state: 'other' })).toBeNull()
    expect(parseCustomerCreditBalanceRow({ ...approved, approval: { ...approval, reason: ' ' } })).toBeNull()
  })

  it('words the states', () => {
    expect(pendingCreditStatusText({ remainingIncVat: 10, deductedIncVat: 0, deductible: false, deductionState: 'awaiting_review' }))
      .toBe('Väntar på granskning')
    expect(pendingCreditStatusText({ remainingIncVat: 10, deductedIncVat: 0, deductible: false, deductionState: 'not_sent' }))
      .toBe('Väntar: originalfakturan har inget bekräftat utskick eller krediterades hos fakturaleverantören')
    expect(pendingCreditStatusText({ remainingIncVat: 10, deductedIncVat: 0, deductible: true, deductionState: 'approved' }))
      .toBe('Dras på nästa faktura')
    expect(creditDeductionApprovedText({ approvedByLabel: 'Anna Andersson', date: '2026-12-20' }))
      .toBe('Godkänd för avdrag av Anna Andersson 2026-12-20')
  })
})

describe('QB22 server actions', () => {
  const base = { company_id: companyA, customer_id: customer, credit_note_id: noteWaiting }

  it('approves with the actor, company, customer and reason, and refreshes the customer card', async () => {
    io.rpcResult = { data: { status: 'approved', creditNoteId: noteWaiting, approvedByLabel: 'Anna Andersson', existing: false }, error: null }
    const state = await approveCreditDeductionAction(idle, form({ ...base, reason: '  Granskat  ', confirm: 'yes' }))
    expect(state).toEqual({ status: 'success', message: 'Kreditnotan är godkänd för avdrag och dras på kundens nästa faktura.' })
    expect(io.calls).toEqual([{ name: 'gridex_approve_credit_note_deduction_v1', args: { p_company_id: companyA,
      p_customer_id: customer, p_credit_note_id: noteWaiting, p_actor_user_id: staffA, p_reason: 'Granskat' } }])
    expect(io.guardCompanies).toEqual([companyA])
    expect(io.revalidated).toEqual([`/admin/customers/${customer}`])
  })

  it('requires a reason and the confirmation before anything is written', async () => {
    expect(await approveCreditDeductionAction(idle, form({ ...base, reason: '   ', confirm: 'yes' })))
      .toEqual({ status: 'error', message: 'Ange ett skäl till godkännandet (högst 1 000 tecken).' })
    expect(await approveCreditDeductionAction(idle, form({ ...base, reason: 'x'.repeat(1001), confirm: 'yes' })))
      .toMatchObject({ status: 'error' })
    expect(await approveCreditDeductionAction(idle, form({ ...base, reason: 'Granskat' })))
      .toEqual({ status: 'error', message: 'Bekräfta att fallet är granskat och att avdraget ska göras.' })
    expect(io.calls).toEqual([])
  })

  it('refuses another company\'s staff and a card rendered for another company', async () => {
    io.viewer = { userId: staffB, companyId: companyB, permissions: ['billing_adjustment.full_credit_decide'], roles: [], isPlatformAdmin: false }
    io.scopeCompany = companyB
    expect(await approveCreditDeductionAction(idle, form({ ...base, reason: 'Granskat', confirm: 'yes' })))
      .toEqual({ status: 'error', message: 'Välj kundens bolag innan du godkänner avdraget.' })
    // Company B's own card id but company A's customer: the customer is not found in company B.
    expect(await approveCreditDeductionAction(idle, form({ ...base, company_id: companyB, reason: 'Granskat', confirm: 'yes' })))
      .toEqual({ status: 'error', message: 'Kreditnotan hittades inte för kunden.' })
    expect(io.calls).toEqual([])
  })

  it('refuses without the credit decision right', async () => {
    io.viewer = { ...io.viewer!, permissions: ['billing_underlay.export'] }
    expect(await approveCreditDeductionAction(idle, form({ ...base, reason: 'Granskat', confirm: 'yes' })))
      .toEqual({ status: 'error', message: 'Du saknar behörighet att godkänna kreditavdrag i bolaget.' })
    expect(io.calls).toEqual([])
  })

  it('shows the database refusal in Swedish, and withdraws with the same binding', async () => {
    io.rpcResult = { data: null, error: { code: '42501', message: 'credit_deduction_approval_forbidden' } }
    expect(await approveCreditDeductionAction(idle, form({ ...base, reason: 'Granskat', confirm: 'yes' })))
      .toEqual({ status: 'error', message: 'Du saknar behörighet att godkänna kreditavdrag i bolaget.' })
    io.calls = []
    io.rpcResult = { data: null, error: { code: '55000', message: 'credit_deduction_approval_already_allocated' } }
    expect(await withdrawCreditDeductionAction(idle, form({ ...base, credit_note_id: noteApproved })))
      .toEqual({ status: 'error', message: 'Godkännandet kan inte ångras: kreditnotan är redan avdragen på en faktura.' })
    expect(io.calls).toEqual([{ name: 'gridex_withdraw_credit_note_deduction_v1', args: { p_company_id: companyA,
      p_customer_id: customer, p_credit_note_id: noteApproved, p_actor_user_id: staffA, p_reason: null } }])
    io.rpcResult = { data: { status: 'withdrawn', creditNoteId: noteApproved, existing: false }, error: null }
    expect(await withdrawCreditDeductionAction(idle, form({ ...base, credit_note_id: noteApproved })))
      .toEqual({ status: 'success', message: 'Godkännandet är ångrat. Kreditnotan väntar på granskning.' })
  })

  it('lets a platform admin act in the company the card was rendered for', async () => {
    io.viewer = { userId: staffA, companyId: null, permissions: [], roles: ['super_admin'], isPlatformAdmin: true }
    io.scopeCompany = null
    io.platformAdmin = true
    io.rpcResult = { data: { status: 'approved', creditNoteId: noteWaiting, approvedByLabel: 'Anna', existing: true }, error: null }
    expect(await approveCreditDeductionAction(idle, form({ ...base, reason: 'Granskat', confirm: 'yes' })))
      .toEqual({ status: 'success', message: 'Kreditnotan var redan godkänd för avdrag.' })
    expect(io.calls[0].args.p_company_id).toBe(companyA)
  })
})
