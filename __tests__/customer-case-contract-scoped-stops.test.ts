// OPS-1711-44: a case for contract A stops only A's site/meter/contract rows; a customer-wide case is unchanged.
import { beforeEach, describe, expect, it, vi } from 'vitest'

type Filter = [op: string, column: string, value: unknown]
type Call = { table: string; kind: 'update' | 'count'; patch?: Record<string, unknown>; filters: Filter[] }
const io = vi.hoisted(() => ({ calls: [] as Call[], errors: {} as Record<string, { code: string; message: string }> }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { from: (table: string) => {
  const call: Call = { table, kind: 'update', filters: [] }
  const q = {
    update(patch: Record<string, unknown>) { call.patch = patch; io.calls.push(call); return q },
    select(_cols: string, opts?: { count?: string; head?: boolean }) { if (opts?.head) { call.kind = 'count'; io.calls.push(call) } return q },
    eq(column: string, value: unknown) { call.filters.push(['eq', column, value]); return q },
    neq(column: string, value: unknown) { call.filters.push(['neq', column, value]); return q },
    in(column: string, value: unknown) { call.filters.push(['in', column, value]); return q },
    is(column: string, value: unknown) { call.filters.push(['is', column, value]); return q },
    insert: async () => ({ error: null }),
    maybeSingle: async () => ({ error: null, data: { id: call.filters.find(([, column]) => column === 'id')?.[2], customer_id: 'customer-1', site_id: '00000000-0000-4000-8000-00000000000a' } }),
    then(resolve: (value: unknown) => unknown) { return Promise.resolve({ error: call.kind === 'update' ? io.errors[table] ?? null : null, count: 2, data: null }).then(resolve) },
  }
  return q
} } }))
vi.mock('@/lib/operations/switchLifecycleBlocks', () => ({
  createLifecycleDecisionFromCase: vi.fn(async () => null),
  pauseOpenSupplierSwitchesForLifecycleBlock: vi.fn(async () => ({ paused: 0, requestIds: [] })),
  switchLifecycleBlockFromCase: vi.fn(() => null),
}))
vi.mock('@/lib/ediel/db', () => ({ createEdielMessage: vi.fn() }))

import { applyCustomerCaseOperationalStops, previewCustomerCaseOperationalStops } from '@/lib/customer-cases/engine'
import type { CustomerCaseRow } from '@/lib/customer-cases/types'

const COMPANY = 'company-1', CUSTOMER = 'customer-1', CONTRACT_A = 'contract-A', SITE_A = '00000000-0000-4000-8000-00000000000a', METER_A = '00000000-0000-4000-8000-00000000000b'
function caseRow(extra: Partial<CustomerCaseRow> = {}): CustomerCaseRow {
  return { id: 'case-1', company_id: COMPANY, customer_id: CUSTOMER, title: 'Ånger registrerad', case_type: 'withdrawal',
    withdrawal_scenario: 'before_prodat_sent', customer_contract_id: null, site_id: null, metering_point_id: null, ...extra } as CustomerCaseRow
}
const REGISTERS = ['customer_info_requests', 'metering_permissions', 'outbound_requests', 'partner_exports', 'billing_underlays']
function scoped(table: string) { return io.calls.filter(call => call.table === table && call.kind === 'update') }
function eqValue(call: Call, column: string) { return call.filters.find(([op, col]) => op === 'eq' && col === column)?.[2] }

beforeEach(() => { io.calls = []; io.errors = {} })

describe('contract-scoped operational stops', () => {
  it('a withdrawal of contract A never filters the five registers on the whole customer only', async () => {
    await applyCustomerCaseOperationalStops(caseRow({ customer_contract_id: CONTRACT_A, site_id: SITE_A, metering_point_id: METER_A }), 'actor-1')
    for (const table of REGISTERS) {
      const calls = scoped(table)
      expect(calls.length, table).toBeGreaterThan(0)
      for (const call of calls) {
        expect(eqValue(call, 'company_id')).toBe(COMPANY)
        expect(eqValue(call, 'customer_id')).toBe(CUSTOMER)
        const narrowed = ['customer_contract_id', 'contract_id', 'site_id', 'customer_site_id', 'metering_point_id']
          .some(column => [CONTRACT_A, SITE_A, METER_A].includes(eqValue(call, column) as string))
        expect(narrowed, `${table} must be narrowed to contract A`).toBe(true)
      }
    }
    const underlays = scoped('billing_underlays')
    expect(underlays.map(call => eqValue(call, 'customer_contract_id') ?? eqValue(call, 'contract_id'))).toEqual([CONTRACT_A, CONTRACT_A])
    expect(underlays[1].filters).toContainEqual(['is', 'customer_contract_id', null])
    expect(scoped('customer_contracts').map(call => eqValue(call, 'id'))).toEqual([CONTRACT_A])
  })

  it('använder samma urval för förhandsvisning och stopp av ett valt avtal', async () => {
    const chosen = caseRow({ customer_contract_id: CONTRACT_A, metering_point_id: METER_A })
    await previewCustomerCaseOperationalStops(chosen)
    await applyCustomerCaseOperationalStops(chosen, 'actor-1')
    const requests = io.calls.filter(call => call.table === 'outbound_requests')
    expect(requests.map(call => call.kind)).toEqual(['count', 'update'])
    expect(requests[0].filters).toEqual(requests[1].filters)
    expect(requests[0].filters).toContainEqual(['neq', 'request_type', 'supplier_switch'])
    expect(requests[0].filters).toContainEqual(['neq', 'request_type', 'supplier_switch_cancellation'])
  })

  it('a contract case without a resolvable site or meter touches no site-scoped register', async () => {
    await applyCustomerCaseOperationalStops(caseRow({ customer_contract_id: CONTRACT_A }), 'actor-1')
    for (const table of ['customer_info_requests', 'metering_permissions', 'outbound_requests', 'partner_exports']) expect(scoped(table)).toEqual([])
    expect(scoped('billing_underlays').every(call => [eqValue(call, 'customer_contract_id'), eqValue(call, 'contract_id')].includes(CONTRACT_A))).toBe(true)
  })

  it('a customer-wide case keeps the customer-wide stops', async () => {
    await applyCustomerCaseOperationalStops(caseRow(), 'actor-1')
    for (const table of REGISTERS) {
      const calls = scoped(table)
      expect(calls).toHaveLength(1)
      expect(calls[0].filters.filter(([, column]) => column !== 'status').map(([, column]) => column)).toEqual(['company_id', 'customer_id'])
    }
  })

  it('ånger med vald anläggning stoppar bara den', async () => {
    const result = await applyCustomerCaseOperationalStops(caseRow({ site_id: SITE_A, metering_point_id: METER_A, metadata: { scopeType: 'site', scopeId: SITE_A } }), 'actor-1')
    expect(result.scope).toBe('site')
    for (const table of REGISTERS) for (const call of scoped(table)) expect(eqValue(call, 'site_id') ?? eqValue(call, 'customer_site_id'), table).toBe(SITE_A)
  })

  it('ånger utan val stoppar hela kunden fast ärendet fick anläggningen från senaste bytet', async () => {
    const result = await applyCustomerCaseOperationalStops(caseRow({ site_id: SITE_A, metering_point_id: METER_A, metadata: {} }), 'actor-1')
    expect(result.scope).toBe('customer')
    for (const table of REGISTERS) expect(scoped(table).map(call => [eqValue(call, 'site_id'), eqValue(call, 'metering_point_id')])).toEqual([[undefined, undefined]])
  })

  it.each([
    ['site', { site_id: SITE_A }, 'site_id', SITE_A],
    ['metering point', { site_id: SITE_A, metering_point_id: METER_A }, 'metering_point_id', METER_A],
  ])('a case on one %s without a contract stops nothing for the customer\'s other sites', async (_name, scope, column, value) => {
    const result = await applyCustomerCaseOperationalStops(caseRow({ case_type: 'onboarding_aborted', ...scope }), 'actor-1')
    expect(result.scope).toBe(_name === 'site' ? 'site' : 'metering_point')
    for (const table of REGISTERS) {
      const calls = scoped(table)
      expect(calls.some(call => eqValue(call, column) === value), table).toBe(true)
      for (const call of calls) expect(['site_id', 'customer_site_id', 'metering_point_id'].some(name => eqValue(call, name)), table).toBe(true)
    }
  })

  it('a handler\'s decision for the whole customer stays customer-wide although the latest switch names a site', async () => {
    const result = await applyCustomerCaseOperationalStops(caseRow({ case_type: 'onboarding_aborted', site_id: SITE_A, metadata: { scopeType: 'customer' } }), 'actor-1')
    expect(result.scope).toBe('customer')
    for (const table of REGISTERS) expect(scoped(table).map(call => eqValue(call, 'site_id'))).toEqual([undefined])
  })

  it('previews the same scope read-only, with counts and skipped registers', async () => {
    const preview = await previewCustomerCaseOperationalStops(caseRow({ customer_contract_id: CONTRACT_A, site_id: SITE_A, metering_point_id: METER_A }))
    expect(io.calls.every(call => call.kind === 'count')).toBe(true)
    expect(preview.scope).toBe('contract')
    expect(preview.contractId).toBe(CONTRACT_A)
    expect(preview.registers.map(register => register.table)).toEqual(REGISTERS)
    expect(preview.registers.every(register => register.affected === 2 * register.filterSets)).toBe(true)
    const narrow = await previewCustomerCaseOperationalStops(caseRow({ customer_contract_id: CONTRACT_A }))
    expect(narrow.registers.filter(register => register.skipped).map(register => register.table))
      .toEqual(['customer_info_requests', 'metering_permissions', 'outbound_requests', 'partner_exports'])
  })
})

// Variant of OPS-1711-44: a mandatory stop must not silently fail on an unknown column or a rejected value.
describe('mandatory stops report their failures', () => {
  it.each([['metering_permissions', '42703'], ['billing_underlays', '23514'], ['partner_exports', 'PGRST205'], ['outbound_requests', '42P01']])('rejects when %s fails with %s', async (table, code) => {
    io.errors[table] = { code, message: 'synthetic' }
    await expect(applyCustomerCaseOperationalStops(caseRow(), 'actor-1')).rejects.toThrow(`customer_case_stop_failed:${table}:${code}`)
  })
  it('blocks the contract by case without writing a status the contract state check rejects', async () => {
    await applyCustomerCaseOperationalStops(caseRow({ customer_contract_id: CONTRACT_A, site_id: SITE_A, metering_point_id: METER_A }), 'actor-1')
    const [contract] = scoped('customer_contracts')
    expect(contract.patch).toMatchObject({ billing_blocked_by_case_id: 'case-1' })
    expect(contract.patch).not.toHaveProperty('status')
  })
})
