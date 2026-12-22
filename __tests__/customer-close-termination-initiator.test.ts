// N35: the manual close, the archive and the rejection on the customer card. Synthetic data.
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'

type Row = Record<string, unknown>
const io = vi.hoisted(() => ({
  contracts: [] as Record<string, unknown>[], blocking: [] as string[], calls: [] as { name: string; args: Record<string, unknown> }[],
  refuse: null as string | null, cases: 0,
}))
vi.mock('server-only', () => ({}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('@/lib/supabase/server', () => ({ createSupabaseServerClient: async () => ({ auth: { getUser: async () => ({ data: { user: { id: 'staff' } } }) } }) }))
vi.mock('@/lib/admin/guards', () => ({
  isPlatformAdminContext: () => false, requirePlatformAdminActionAccess: vi.fn(),
  requireAdminActionAccess: async () => ({ userId: 'staff', companyId: 'company-a', permissions: ['masterdata.write', 'contracts.read'] }),
}))
vi.mock('@/lib/tenant/scope', () => ({ assertUserCanOperateCompany: async () => 'company-a' }))
vi.mock('@/lib/tenant/entityGuards', () => ({ loadCustomerTenantContext: async () => ({ customer: { id: 'cust', company_id: 'company-a' }, companyId: 'company-a' }) }))
vi.mock('@/lib/audit/actionLogger', () => ({ logAdminActionAndUsage: async () => undefined, logUsageEvent: async () => undefined }))
vi.mock('@/lib/operations/db', () => ({}))
vi.mock('@/lib/cis/db', () => ({}))
vi.mock('@/lib/customers/customerOperationEvents', () => ({}))
vi.mock('@/lib/customer-cases/db', () => ({ createCustomerCase: async () => { io.cases += 1; return { id: 'case' } } }))
vi.mock('@/lib/supabase/service', () => ({
  supabaseService: {
    from: (table: string) => {
      const filters: [string, unknown][] = []
      const rows = () => (table === 'customer_contracts' ? io.contracts : table === 'customers' ? [{ id: 'cust', company_id: 'company-a', status: 'active' }] : [])
        .filter((row) => filters.every(([k, v]) => Array.isArray(v) ? v.includes((row as Row)[k]) : (row as Row)[k] === v))
      const q: Row = { then: (ok: (v: unknown) => unknown) => Promise.resolve({ data: rows(), error: null }).then(ok) }
      for (const name of ['select', 'order', 'limit', 'insert']) q[name] = () => q
      for (const name of ['eq', 'in']) q[name] = (k: string, v: unknown) => { filters.push([k, v]); return q }
      for (const name of ['maybeSingle', 'single']) q[name] = async () => ({ data: rows()[0] ?? null, error: null })
      return q
    },
    rpc: async (name: string, args: Row) => {
      if (name === 'gridex_supplier_termination_blockers_v1') {
        return { data: io.blocking.includes(String(args.p_customer_contract_id)) ? [{ case_id: 'c1', kind: 'complaint', title: 'Fel faktura', opened_at: '2026-12-01' }] : [], error: null }
      }
      io.calls.push({ name, args })
      if (name === 'gridex_record_supplier_termination_assessment_v1') { io.blocking = []; return { data: 1, error: null } }
      return io.refuse ? { data: null, error: { code: '23514', message: io.refuse } } : { data: { customer: { id: 'cust' } }, error: null }
    },
  },
}))

import { closeCustomerLifecycleAction } from '@/app/admin/customers/[id]/profile-actions.part-1'
import { archiveCustomerAction } from '@/app/admin/customers/[id]/profile-actions.part-2'
import { registerCustomerLifecycleDecisionAction } from '@/app/admin/customers/[id]/actions.part-4'
import { IDLE_CUSTOMER_ACTION_STATE } from '@/app/admin/customers/[id]/customer-action-state'
import CustomerProfileCard from '@/components/admin/customers/CustomerProfileCard'

function form(values: Record<string, string>) {
  const f = new FormData()
  for (const [k, v] of Object.entries({ customer_id: 'cust', ...values })) f.set(k, v)
  return f
}
const close = (values: Record<string, string>) => closeCustomerLifecycleAction(IDLE_CUSTOMER_ACTION_STATE, form({ confirm_close: 'AVSLUTA', move_out_date: '2026-12-22', lifecycle_mode: 'terminate', ...values }))
const contract = (id: string, status = 'active', extra: Row = {}) => ({ id, company_id: 'company-a', customer_id: 'cust', status, ...extra })

beforeEach(() => { Object.assign(io, { contracts: [contract('k1'), contract('k2', 'signed'), contract('k3', 'draft')], blocking: [], calls: [], refuse: null, cases: 0 }) })

describe('manual close of the customer relationship', () => {
  it('always asks who terminates, and writes nothing until it is stated', async () => {
    const result = await close({})
    expect(result).toMatchObject({ status: 'error', message: expect.stringMatching(/Ange vem som avslutar kundrelationen/) })
    expect(io.calls).toEqual([])
  })

  it('never stops the customer, and saves whose termination it is', async () => {
    io.blocking = ['k1', 'k2']
    expect(await close({ termination_initiator: 'customer' })).toMatchObject({ status: 'success' })
    expect(io.calls).toEqual([{ name: 'gridex_close_customer_lifecycle_v2', args: expect.objectContaining({ p_mode: 'terminate', p_termination_initiator: 'customer', p_supplier_termination_ground: null }) }])
  })

  it('stops the supplier when any one of the concluded contracts is blocked, but not for a draft', async () => {
    io.blocking = ['k2']
    expect(await close({ termination_initiator: 'supplier', supplier_termination_ground: 'Obetald faktura' })).toMatchObject({ status: 'error', message: expect.stringMatching(/Vi får inte säga upp avtalet.*Fel faktura/) })
    expect(io.calls).toEqual([])
    io.blocking = ['k3']
    expect(await close({ termination_initiator: 'supplier', supplier_termination_ground: 'Obetald faktura' })).toMatchObject({ status: 'success' })
    expect(io.calls[0].args).toMatchObject({ p_termination_initiator: 'supplier', p_supplier_termination_ground: 'Obetald faktura' })
  })

  it('takes the reasoned assessment', async () => {
    io.blocking = ['k1']
    const result = await close({ termination_initiator: 'supplier', supplier_termination_ground: 'Obetald faktura', complaint_assessment: 'unrelated', complaint_assessment_reason: 'Ärendet gäller elmätaren.' })
    expect(result).toMatchObject({ status: 'success' })
    expect(io.calls.map((c) => c.name)).toEqual(['gridex_record_supplier_termination_assessment_v1', 'gridex_close_customer_lifecycle_v2'])
  })

  it('a move-out needs no answer and keeps its command', async () => {
    io.blocking = ['k1']
    expect(await close({ lifecycle_mode: 'move_out' })).toMatchObject({ status: 'success' })
    expect(io.calls.map((c) => c.name)).toEqual(['gridex_close_customer_lifecycle_v1'])
  })

  it('shows the database refusal in Swedish', async () => {
    io.refuse = 'supplier_termination_blocked_by_complaint'
    expect(await close({ termination_initiator: 'supplier' })).toMatchObject({ status: 'error', message: expect.stringMatching(/^Vi får inte säga upp avtalet/) })
  })

  it('the form has the question', () => {
    vi.stubGlobal('React', React)
    const html = renderToStaticMarkup(React.createElement(CustomerProfileCard, { customer: { id: 'cust', status: 'active', customer_type: 'private' }, isPlatformAdmin: true } as never))
    expect(html).toMatch(/name="lifecycle_mode"[\s\S]*name="termination_initiator"[\s\S]*name="confirm_close"/)
    vi.unstubAllGlobals()
  })
})

describe('steps without a place to state the initiator', () => {
  it('the archive explains what to do first', async () => {
    io.refuse = 'supplier_termination_initiator_required'
    expect(await archiveCustomerAction(IDLE_CUSTOMER_ACTION_STATE, form({ confirm_archive: 'ARKIVERA' }))).toMatchObject({ status: 'error', message: expect.stringMatching(/Avsluta först avtalet/) })
  })

  const decide = (decision_type: string) => registerCustomerLifecycleDecisionAction(form({ scope_target: 'customer:', decision_type, confirmed: 'on' }))
  it('the rejection stops before it saves a case; the customer\'s cancellation passes', async () => {
    io.blocking = ['k1']
    await expect(decide('rejected')).rejects.toThrow(/Avsluta först avtalet/)
    expect([io.cases, io.calls.length]).toEqual([0, 0])
    await decide('cancelled')
    expect(io.cases).toBe(1)
  })
})
