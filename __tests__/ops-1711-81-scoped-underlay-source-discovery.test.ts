// ops-finding: OPS-1711-81
// A customer- or metering-point-scoped underlay run must discover and qualify only the scoped values.
// An unqualified source for another customer in the same company must not stop the scoped run, while the
// company-wide run keeps the complete-qualification requirement. Drives the real engine and real source reader.
import { beforeEach, describe, expect, it, vi } from 'vitest'

type Row = Record<string, unknown>
const io = vi.hoisted(() => ({ rows: [] as Row[], unqualified: new Set<string>(), calls: [] as string[][] }))

// Rättelsen av fakturerade uppskattningar har egna prov (ratta-u-estimate-calculation och ratta-u-estimate-sql).
vi.mock('@/lib/billing/estimateCorrections', () => ({ saveEstimateCorrections: async () => [] }))
vi.mock('@/lib/platform/schemaReadiness', () => ({ assertPlatformSchemaReady: async () => undefined }))
vi.mock('@/lib/billing/invoiceReadiness', () => ({ assertBillingPeriodOpen: async () => undefined, getBillingPeriodLock: async () => null }))
vi.mock('@/lib/billing/consumptionEstimate', () => ({ companyEstimatesMissingConsumption: async () => false }))
vi.mock('@/lib/billing/historyRequest', () => ({ ensureHistoricalMeteringRequest: async () => { throw new Error('unexpected history request') } }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: {
  from: (table: string) => {
    const predicates: Array<(row: Row) => boolean> = []
    const query = {
      select: () => query,
      eq: (key: string, value: unknown) => { predicates.push(row => row[key] === value); return query },
      in: () => query,
      is: () => query,
      gte: () => query,
      not: (key: string) => { predicates.push(row => row[key] != null); return query },
      lt: (key: string, value: string) => { predicates.push(row => String(row[key]) < value); return query },
      gt: (key: string, value: string) => { predicates.push(row => String(row[key]) > value); return query },
      lte: () => query,
      or: () => query,
      order: () => query,
      limit: () => query,
      maybeSingle: async () => ({ data: null, error: null }),
      then: (resolve: (v: unknown) => unknown) => resolve({ data: [], error: null }),
      range: async (from: number, to: number) => {
        if (table !== 'normalized_metering_values') return { data: [], error: null }
        return { data: io.rows.filter(row => predicates.every(p => p(row))).slice(from, to + 1), error: null }
      },
    }
    return query
  },
  rpc: async (_name: string, args: { p_company_id: string; p_value_ids: string[] }) => {
    io.calls.push([...args.p_value_ids])
    // The database omits a value whose source is not qualified.
    return { data: args.p_value_ids.filter(id => !io.unqualified.has(id)).map(id => {
      const value = io.rows.find(row => row.id === id && row.company_id === args.p_company_id)!
      return { ...value, billing_source_basis: { version: 1, normalizedValueId: id, quantityKwh: value.quantity_kwh } }
    }), error: null }
  },
} }))

import { generateBillingUnderlaysForMonth } from '@/lib/billing/underlayEngine'

const value = (id: string, customer: string, meter: string): Row => ({
  id, company_id: 'tenant-a', customer_id: customer, metering_point_id: meter, source_message_id: `src-${id}`,
  quantity_kwh: '1.25', supply_period_id: `period-${customer}`, revision_status: 'current', billing_status: 'billable',
  billing_gate_status: 'eligible', period_start: '2027-02-02T00:00:00.000Z', period_end: '2027-02-02T00:15:00.000Z',
})

beforeEach(() => {
  io.rows = [value('a-1', 'cust-a', 'meter-a'), value('a-2', 'cust-a', 'meter-a2'), value('b-1', 'cust-b', 'meter-b')]
  io.unqualified = new Set(['b-1'])
  io.calls = []
})

describe('OPS-1711-81 scoped underlay source discovery', () => {
  it('a customer-scoped run qualifies only that customer and is not stopped by another customer', async () => {
    await expect(generateBillingUnderlaysForMonth({ companyId: 'tenant-a', billingMonth: '2027-02', customerId: 'cust-a' })).resolves.toBeDefined()
    expect(io.calls.flat().sort()).toEqual(['a-1', 'a-2'])
  })

  it('a metering-point-scoped run qualifies only that metering point', async () => {
    await expect(generateBillingUnderlaysForMonth({ companyId: 'tenant-a', billingMonth: '2027-02', meteringPointId: 'meter-a' })).resolves.toBeDefined()
    expect(io.calls.flat()).toEqual(['a-1'])
  })

  it('the scoped run still fails when a value inside the scope is unqualified', async () => {
    io.unqualified = new Set(['a-2'])
    await expect(generateBillingUnderlaysForMonth({ companyId: 'tenant-a', billingMonth: '2027-02', customerId: 'cust-a' }))
      .rejects.toThrow('billing_source_basis_value_missing')
  })

  it('the company-wide run keeps the complete-qualification requirement', async () => {
    await expect(generateBillingUnderlaysForMonth({ companyId: 'tenant-a', billingMonth: '2027-02' }))
      .rejects.toThrow('billing_source_basis_value_missing')
    expect(io.calls.flat().sort()).toEqual(['a-1', 'a-2', 'b-1'])
  })
})
