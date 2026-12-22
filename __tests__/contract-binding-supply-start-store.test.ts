// masterplan-free: QB22 (owner decision 2026-12-20): the contract store and the notice
// receipt read the binding from the supply start for a new contract, and keep the earlier
// start for an existing one. Calls the real store with the service client faked; two companies.
import { beforeEach, describe, expect, it, vi } from 'vitest'

const io = vi.hoisted(() => ({
  inserts: [] as Array<{ table: string; row: Record<string, unknown> }>,
  updates: [] as Array<{ table: string; row: Record<string, unknown>; filters: Array<[string, unknown]> }>,
  rpcs: [] as Array<{ name: string; args: Record<string, unknown> }>,
  existing: null as Record<string, unknown> | null,
  current: null as Record<string, unknown> | null,
  reads: [] as Array<{ table: string; filters: Array<[string, unknown]> }>,
}))

vi.mock('@/lib/supabase/service', () => ({
  supabaseService: {
    from(table: string) {
      const filters: Array<[string, unknown]> = []
      let mode: 'read' | 'update' = 'read'
      let updateRow: Record<string, unknown> = {}
      const q: Record<string, unknown> = {}
      Object.assign(q, {
        insert(row: Record<string, unknown>) {
          io.inserts.push({ table, row })
          return { select: () => ({ single: async () => ({ data: { ...row }, error: null }) }) }
        },
        update(row: Record<string, unknown>) { mode = 'update'; updateRow = row; return q },
        select: () => q,
        eq(column: string, value: unknown) { filters.push([column, value]); return q },
        async maybeSingle() {
          io.reads.push({ table, filters })
          const row = table === 'customer_contracts' ? (io.current ?? io.existing) : null
          const matches = row && filters.every(([column, value]) => column === 'id' || row[column] === undefined || row[column] === value)
          return { data: matches ? row : null, error: null }
        },
        async single() {
          if (mode === 'update') io.updates.push({ table, row: updateRow, filters })
          return { data: { ...updateRow }, error: null }
        },
      })
      return q
    },
    async rpc(name: string, args: Record<string, unknown>) {
      io.rpcs.push({ name, args })
      if (name === 'gridex_record_customer_contract_event_v1') {
        return { data: { event: { id: 'event-1', created_at: '2027-03-01T10:00:00Z' } }, error: null }
      }
      if (name === 'gridex_prepare_manual_contract_binding') {
        return {
          data: {
            contract_offer_id: 'offer-1', contract_product_id: 'product-1', contract_product_version_id: 'version-1',
            contract_publication_version_id: 'publication-1', price_plan_id: 'plan-1', price_plan_version_id: 'plan-version-1',
            price_book_id: null, legal_bundle_version_id: 'legal-1', offer_reference: 'ref-1', commercial_snapshot: {}, legal_snapshot: {},
          },
          error: null,
        }
      }
      return { data: null, error: null }
    },
  },
}))
vi.mock('@/lib/supabase/tenantDb', () => ({ tenantDb: vi.fn() }))
vi.mock('@/lib/customer-contracts/terminationGridNotice', () => ({
  SUPPLIER_TERMINATION_WITHDRAWAL_EVENT: 'supplier_termination_withdrawal',
  isGridTerminationNoticeEvent: () => false,
  ensureGridTerminationNoticeTask: vi.fn(),
}))

import {
  addCustomerContractEvent,
  createCustomerContract,
  updateCustomerContract,
} from '@/lib/customer-contracts/db'

const companyA = 'a6700000-0000-4000-8000-00000000000a'
const companyB = 'b6700000-0000-4000-8000-00000000000b'

const draft = (companyId: string, extra: Record<string, unknown> = {}) => ({
  customerId: `customer-${companyId.slice(0, 1)}`,
  companyId,
  sourceType: 'manual_override' as const,
  contractName: 'Elavtal',
  contractType: 'variable_monthly' as const,
  greenFeeMode: 'none' as const,
  startsAt: '2027-03-01',
  ...extra,
})

beforeEach(() => {
  io.inserts.length = 0
  io.updates.length = 0
  io.rpcs.length = 0
  io.reads.length = 0
  io.existing = null
  io.current = null
})

const derivedEnd = () => io.rpcs.find(call => call.name === 'gridex_record_customer_contract_event_v1')?.args.p_derived_ends_at

describe('QB22: a new fixed-term contract ends with the binding from its supply start', () => {
  it('a confirmed supply start later than planned is the binding start; lengths differ per contract', async () => {
    await createCustomerContract(draft(companyA, { bindingMonths: 12, autoRenewEnabled: false, confirmedStartAt: '2027-04-15' }))
    await createCustomerContract(draft(companyB, { bindingMonths: 24, autoRenewEnabled: false, actualStartAt: '2027-05-31', confirmedStartAt: '2027-05-01' }))
    await createCustomerContract(draft(companyB, { bindingMonths: 6, autoRenewEnabled: false }))
    expect(io.inserts.map(({ row }) => [row.company_id, row.ends_at])).toEqual([
      [companyA, '2028-04-15'],
      [companyB, '2029-05-31'],
      [companyB, '2027-09-01'],
    ])
  })

  it('updating an unsigned supply-start contract reads its stored confirmed start; an existing one keeps starts_at', async () => {
    const existing = {
      id: 'contract-A', customer_id: 'customer-a', company_id: companyA, contract_offer_id: 'offer-1',
      contract_publication_version_id: 'publication-1', source_type: 'manual_override', invoice_fee_sek: null,
      confirmed_start_date: '2027-04-20', actual_start_date: null, grid_owner_confirmed_start_at: null,
      ediel_confirmed_start_at: null, requested_start_date: null,
    }
    io.existing = { ...existing, binding_start_basis: 'supply_start' }
    const input = { id: 'contract-A', ...draft(companyA, { bindingMonths: 12, autoRenewEnabled: false }), status: 'draft' } as Parameters<typeof updateCustomerContract>[0]
    await updateCustomerContract(input)
    io.existing = { ...existing, binding_start_basis: null }
    await updateCustomerContract(input)
    expect(io.updates.map(({ row }) => row.ends_at)).toEqual(['2028-04-20', '2028-03-01'])
    expect(io.updates.every(({ filters }) => filters.some(([column, value]) => column === 'company_id' && value === companyA))).toBe(true)
  })
})

describe('QB22: the notice receipt plans the end from the same binding end', () => {
  const current = (companyId: string, basis: string | null) => ({
    company_id: companyId, customer_id: `customer-${companyId.slice(0, 1)}`, binding_start_basis: basis,
    starts_at: '2027-03-01', expected_start_at: null, requested_start_date: null,
    confirmed_start_date: '2027-04-15', confirmed_start_at: null, grid_owner_confirmed_start_at: null, ediel_confirmed_start_at: null,
    actual_start_date: null, actual_start_at: null, ends_at: null, binding_months: 12, notice_months: null, notice_days: 30,
    status: 'signed', auto_renew_enabled: true, auto_renew_term_months: 12, termination_reason: null,
  })

  it('a supply-start contract not yet delivered: the later of the binding end from the confirmed start and the notice end', async () => {
    io.current = current(companyB, 'supply_start')
    await addCustomerContractEvent({
      companyId: companyB, customerContractId: 'contract-B', customerId: 'customer-b',
      eventType: 'termination_notice_received', happenedAt: '2027-06-01T09:00:00Z',
    })
    expect(derivedEnd()).toBe('2028-04-15')
    expect(io.reads[0].filters).toEqual(expect.arrayContaining([['company_id', companyB], ['customer_id', 'customer-b']]))
  })

  it('an existing contract keeps the delivered start: no planned end before delivery, as before', async () => {
    io.current = current(companyA, null)
    await addCustomerContractEvent({
      companyId: companyA, customerContractId: 'contract-A', customerId: 'customer-a',
      eventType: 'termination_notice_received', happenedAt: '2027-06-01T09:00:00Z',
    })
    expect(derivedEnd()).toBeNull()
  })

  it('a contract of another company is not read', async () => {
    io.current = current(companyA, 'supply_start')
    await expect(addCustomerContractEvent({
      companyId: companyB, customerContractId: 'contract-A', customerId: 'customer-a',
      eventType: 'termination_notice_received', happenedAt: '2027-06-01T09:00:00Z',
    })).rejects.toThrow(/hittades inte/)
    expect(io.rpcs).toHaveLength(0)
  })
})
