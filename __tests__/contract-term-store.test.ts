// Plan 20261219 AVT-015, AVT-016, AVT-037: the contract store writes the term from
// one source (lib/customer-contracts/contractTerm.ts). Calls the real store with the
// service client faked; two companies.
import { beforeEach, describe, expect, it, vi } from 'vitest'

const io = vi.hoisted(() => ({
  inserts: [] as Array<{ table: string; row: Record<string, unknown> }>,
  updates: [] as Array<{ table: string; row: Record<string, unknown>; filters: Array<[string, unknown]> }>,
  rpcs: [] as Array<{ name: string; args: Record<string, unknown> }>,
  existing: null as Record<string, unknown> | null,
  current: null as Record<string, unknown> | null,
  selects: [] as string[],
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
        select(columns?: string) { io.selects.push(columns ?? ''); return q },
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
  customerContractNoticeColumns,
  updateCustomerContract,
} from '@/lib/customer-contracts/db'

const companyA = 'a6200000-0000-4000-8000-00000000000a'
const companyB = 'b6200000-0000-4000-8000-00000000000b'

const draft = (companyId: string, extra: Record<string, unknown> = {}) => ({
  customerId: `customer-${companyId.slice(0, 1)}`,
  companyId,
  sourceType: 'manual_override' as const,
  contractName: 'Elavtal',
  contractType: 'variable_monthly' as const,
  greenFeeMode: 'none' as const,
  startsAt: '2027-01-31',
  ...extra,
})

beforeEach(() => {
  io.inserts.length = 0
  io.updates.length = 0
  io.rpcs.length = 0
  io.reads.length = 0
  io.selects.length = 0
  io.existing = null
  io.current = null
})

describe('AVT-016: the binding is not the end date', () => {
  it('a renewing contract with a binding is stored without ends_at; a fixed term ends with its binding', async () => {
    await createCustomerContract(draft(companyA, { bindingMonths: 1 }))
    await createCustomerContract(draft(companyB, { bindingMonths: 1, autoRenewEnabled: false }))
    expect(io.inserts.map(({ row }) => [row.company_id, row.auto_renew_enabled, row.ends_at])).toEqual([
      [companyA, true, null],
      [companyB, false, '2027-02-28'],
    ])
  })

  it('F2: a fixed price or a mix with a fixed share runs on after its binding; an import already signed ends as before', async () => {
    const mix = { price_areas: ['SE3'], base_price_components: [{ source_type: 'fixed', weight_percent: 60 }, { source_type: 'spot', weight_percent: 40 }] }
    const base = { bindingMonths: 1, autoRenewEnabled: false, energyDirection: 'consumption' as const }
    await createCustomerContract(draft(companyA, { ...base, contractType: 'fixed', fixedPriceOrePerKwh: 80, priceSnapshot: { price_areas: ['SE3'] } }))
    await createCustomerContract(draft(companyB, { ...base, contractType: 'mixed', priceSnapshot: mix }))
    await createCustomerContract(draft(companyA, { ...base, contractType: 'fixed', fixedPriceOrePerKwh: 80, priceSnapshot: { price_areas: ['SE3'] }, status: 'signed', signedAt: '2027-01-02T10:00:00Z' }))
    expect(io.inserts.map(({ row }) => [row.company_id, row.ends_at])).toEqual([[companyA, null], [companyB, null], [companyA, '2027-02-28']])
  })

  it('F2: updating an unsigned fixed price keeps an end date it already has, and adds none to one without', async () => {
    const row = { id: 'contract-A', customer_id: 'customer-a', company_id: companyA, contract_offer_id: 'offer-1', contract_publication_version_id: 'publication-1', source_type: 'manual_override', invoice_fee_sek: null }
    for (const [stored, written] of [['2027-02-28', '2027-02-28'], [null, null]]) {
      io.existing = { ...row, ends_at: stored }
      await updateCustomerContract({ id: 'contract-A', ...draft(companyA, { contractType: 'fixed', bindingMonths: 1, autoRenewEnabled: false }), status: 'draft' } as Parameters<typeof updateCustomerContract>[0])
      expect(io.updates.at(-1)?.row.ends_at).toBe(written)
    }
    // The row is only known by the columns the store asks for.
    expect(io.selects.some((columns) => /\bends_at\b/.test(columns) && /\bbinding_start_basis\b/.test(columns))).toBe(true)
  })

  it('an explicit last day is kept', async () => {
    await createCustomerContract(draft(companyA, { bindingMonths: 12, endsAt: '2027-12-31' }))
    expect(io.inserts[0].row.ends_at).toBe('2027-12-31')
  })

  it('updating an unsigned renewing contract writes no end date', async () => {
    io.existing = { id: 'contract-A', customer_id: 'customer-a', company_id: companyA, contract_offer_id: 'offer-1', contract_publication_version_id: 'publication-1', source_type: 'manual_override', invoice_fee_sek: null }
    await updateCustomerContract({ id: 'contract-A', ...draft(companyA, { bindingMonths: 24 }), status: 'draft' } as Parameters<typeof updateCustomerContract>[0])
    expect(io.updates[0].row).toMatchObject({ ends_at: null, auto_renew_enabled: true, binding_months: 24, notice_months: null })
    expect(io.updates[0].filters).toContainEqual(['company_id', companyA])
  })
})

describe('AVT-037: the one-off offer and the contract row agree on renewal', () => {
  it('the offer renews when the stored contract renews (binding, no explicit choice)', async () => {
    await createCustomerContract({
      ...draft(companyA, { bindingMonths: 12, noticeMonths: 1, status: 'pending_signature', energyDirection: 'consumption', spotMarkupOrePerKwh: 5, priceSnapshot: { price_areas: ['SE3'] } }),
    } as Parameters<typeof createCustomerContract>[0])
    const binding = io.rpcs.find(call => call.name === 'gridex_prepare_manual_contract_binding')
    const payload = binding?.args.p_payload as Record<string, unknown>
    expect(payload.automatic_renewal).toBe(true)
    expect(io.inserts[0].row.auto_renew_enabled).toBe(true)
    expect(binding?.args.p_company_id).toBe(companyA)
  })

  it('an explicit fixed term is a fixed term in both', async () => {
    await createCustomerContract({
      ...draft(companyB, { bindingMonths: 12, autoRenewEnabled: false, status: 'pending_signature', energyDirection: 'consumption', spotMarkupOrePerKwh: 5, priceSnapshot: { price_areas: ['SE3'] } }),
    } as Parameters<typeof createCustomerContract>[0])
    const payload = io.rpcs.find(call => call.name === 'gridex_prepare_manual_contract_binding')?.args.p_payload as Record<string, unknown>
    expect(payload.automatic_renewal).toBe(false)
    expect(io.inserts[0].row).toMatchObject({ auto_renew_enabled: false, ends_at: '2028-01-31', company_id: companyB })
  })
})

describe('AVT-015: notice period in days', () => {
  it('stores days instead of months, and sends notice_days only when days are given', async () => {
    await createCustomerContract(draft(companyA, { noticeDays: 30, noticeMonths: 1 }))
    await createCustomerContract(draft(companyB, { noticeMonths: 1 }))
    expect(io.inserts[0].row).toMatchObject({ company_id: companyA, notice_days: 30, notice_months: null })
    expect(io.inserts[1].row).toMatchObject({ company_id: companyB, notice_months: 1 })
    expect('notice_days' in io.inserts[1].row).toBe(false)
  })

  it('freezes the days in the one-off offer pricing snapshot', async () => {
    await createCustomerContract({
      ...draft(companyA, { noticeDays: 45, status: 'pending_signature', energyDirection: 'consumption', spotMarkupOrePerKwh: 5, priceSnapshot: { price_areas: ['SE3'] } }),
    } as Parameters<typeof createCustomerContract>[0])
    const binding = io.rpcs.find(call => call.name === 'gridex_prepare_manual_contract_binding')
    expect((binding?.args.p_pricing_snapshot as Record<string, unknown>).notice_days).toBe(45)
    expect((binding?.args.p_payload as Record<string, unknown>).default_notice_months).toBeNull()
  })

  it('refuses days outside 0..3650 or fractions before anything is written', async () => {
    for (const days of [-1, 3651, 1.5]) {
      await expect(createCustomerContract(draft(companyA, { noticeDays: days }))).rejects.toThrow(/Uppsägningstiden i dagar/)
    }
    expect(io.inserts).toHaveLength(0)
    expect(customerContractNoticeColumns({ noticeDays: 0 })).toEqual({ notice_months: null, notice_days: 0 })
    expect(customerContractNoticeColumns({})).toEqual({ notice_months: null })
  })

  it('a registered notice plans the end from notice_days, read in the contract company only', async () => {
    io.current = {
      company_id: companyA, customer_id: 'customer-a', actual_start_date: '2025-01-15', actual_start_at: null,
      ends_at: null, binding_months: 12, notice_months: null, notice_days: 30, status: 'active',
      auto_renew_enabled: true, auto_renew_term_months: 12, termination_reason: null,
    }
    await addCustomerContractEvent({
      companyId: companyA, customerContractId: 'contract-A', customerId: 'customer-a',
      eventType: 'termination_notice_received', happenedAt: '2027-03-01T09:00:00Z',
    })
    const record = io.rpcs.find(call => call.name === 'gridex_record_customer_contract_event_v1')
    expect(record?.args).toMatchObject({ p_company_id: companyA, p_derived_ends_at: '2027-03-31' })
    expect(io.reads[0].filters).toEqual(expect.arrayContaining([['company_id', companyA], ['customer_id', 'customer-a']]))
  })

  it('a contract of another company is not read for the planned end', async () => {
    io.current = { company_id: companyA, customer_id: 'customer-a', ends_at: null, notice_days: 30, status: 'active' }
    await expect(addCustomerContractEvent({
      companyId: companyB, customerContractId: 'contract-A', customerId: 'customer-a',
      eventType: 'termination_notice_received', happenedAt: '2027-03-01T09:00:00Z',
    })).rejects.toThrow(/hittades inte/)
    expect(io.rpcs).toHaveLength(0)
  })

  it('months keep the earlier result: later of binding end and notice + months', async () => {
    io.current = {
      company_id: companyB, customer_id: 'customer-b', actual_start_date: '2027-01-15', actual_start_at: null,
      ends_at: null, binding_months: 12, notice_months: 1, notice_days: null, status: 'active',
      auto_renew_enabled: true, auto_renew_term_months: 12, termination_reason: null,
    }
    await addCustomerContractEvent({
      companyId: companyB, customerContractId: 'contract-B', customerId: 'customer-b',
      eventType: 'termination_notice_received', happenedAt: '2027-03-01T09:00:00Z',
    })
    expect(io.rpcs.find(call => call.name === 'gridex_record_customer_contract_event_v1')?.args.p_derived_ends_at).toBe('2028-01-15')
  })
})
