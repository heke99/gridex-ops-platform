// masterplan-free: plan 20261219 avtalsmallar step D (related fix, plan 3.2).
// A manual mixed or portfolio contract is bound like a catalog offer: weighted base
// components and a portfolio method with the company's portfolio, which the one-off offer
// readiness requires. Before the fix the manual binding froze a 100 % "manual" fixed row
// and no portfolio method, so readiness refused the binding (portfolio_id_missing,
// pricing_weights_invalid). The campaign length and the business representative are stored
// on the contract row (migration 20261219740000).
import { beforeEach, describe, expect, it, vi } from 'vitest'

const io = vi.hoisted(() => ({
  rpcCalls: [] as Array<{ name: string; args: Record<string, unknown> }>,
  inserts: [] as Array<Record<string, unknown>>,
}))

vi.mock('@/lib/supabase/service', () => ({
  supabaseService: {
    rpc: vi.fn(async (name: string, args: Record<string, unknown>) => {
      io.rpcCalls.push({ name, args })
      return { data: null, error: new Error('stop_after_binding') }
    }),
    from: vi.fn((table: string) => {
      if (table !== 'customer_contracts') throw new Error(`unexpected_table:${table}`)
      return {
        insert(payload: Record<string, unknown>) {
          io.inserts.push(payload)
          return { select: () => ({ single: async () => ({ data: { id: payload.id, ...payload }, error: null }) }) }
        },
      }
    }),
  },
}))
vi.mock('@/lib/supabase/tenantDb', () => ({ tenantDb: vi.fn() }))

import { createCustomerContract, customerContractDocumentColumns } from '@/lib/customer-contracts/db'

const COMPANY_A = 'a7420000-0000-4000-8000-00000000000a'
const PORTFOLIO_A = 'c7420000-0000-4000-8000-00000000000c'

function manual(extra: Partial<Parameters<typeof createCustomerContract>[0]>) {
  return createCustomerContract({
    customerId: 'customer-1',
    sourceType: 'manual_override',
    status: 'pending_signature',
    companyId: COMPANY_A,
    contractName: 'Manuellt mixavtal',
    contractType: 'mixed',
    energyDirection: 'consumption',
    spotMarkupOrePerKwh: 4,
    fixedPriceOrePerKwh: 80,
    monthlyFeeSek: 39,
    invoiceFeeSek: 0,
    greenFeeMode: 'none',
    priceSnapshot: { price_areas: ['SE3', 'SE4'] },
    ...extra,
  } as Parameters<typeof createCustomerContract>[0])
}

function boundSnapshot(): Record<string, unknown> {
  const binding = io.rpcCalls.find((call) => call.name === 'gridex_prepare_manual_contract_binding')
  return binding?.args.p_pricing_snapshot as Record<string, unknown>
}

beforeEach(() => {
  io.rpcCalls.length = 0
  io.inserts.length = 0
})

describe('manual mixed and portfolio binding', () => {
  it('freezes weighted spot and fixed components and the portfolio method for mixpris fast', async () => {
    await expect(manual({ mixShares: { spotPercent: 60, portfolioPercent: 0, fixedPercent: 40, portfolioId: PORTFOLIO_A } })).rejects.toThrow('stop_after_binding')
    const snapshot = boundSnapshot()
    expect(snapshot.base_components).toEqual([
      { source_type: 'spot', label: 'Spotpris', weight_percent: 60, fixed_price_sek_per_kwh: null, price_area: null },
      { source_type: 'fixed', label: 'Fast pris', weight_percent: 40, fixed_price_sek_per_kwh: 0.8, price_area: 'SE3' },
      { source_type: 'fixed', label: 'Fast pris', weight_percent: 40, fixed_price_sek_per_kwh: 0.8, price_area: 'SE4' },
    ])
    expect(snapshot.portfolio_method).toMatchObject({
      pricing_model: 'portfolio_monthly_settlement',
      portfolio_id: PORTFOLIO_A,
      mix_shares: { spot_weight_percent: 60, portfolio_weight_percent: 0, fixed_weight_percent: 40 },
      settlement_timing: 'after_month_close',
      estimate_rule: 'none',
      vat_rate: 0.25,
    })
    expect(snapshot.interval_resolution).toBe('monthly')
  })

  it('freezes spot and portfolio components for mixpris förvaltat and a 100 % portfolio contract', async () => {
    await expect(manual({ mixShares: { spotPercent: 30, portfolioPercent: 70, fixedPercent: 0, portfolioId: PORTFOLIO_A } })).rejects.toThrow('stop_after_binding')
    expect((boundSnapshot().base_components as unknown[]).map((row) => (row as Record<string, unknown>).source_type)).toEqual(['spot', 'portfolio'])
    io.rpcCalls.length = 0
    await expect(manual({ contractType: 'portfolio', mixShares: { spotPercent: 0, portfolioPercent: 100, fixedPercent: 0, portfolioId: PORTFOLIO_A } })).rejects.toThrow('stop_after_binding')
    expect(boundSnapshot().base_components).toEqual([
      { source_type: 'portfolio', label: 'Portföljpris', weight_percent: 100, fixed_price_sek_per_kwh: null, price_area: null },
    ])
    expect(boundSnapshot().interval_resolution).toBe('portfolio')
  })

  it('refuses a mixed binding without shares, with shares not summing to 100 or a fixed share without price', async () => {
    await expect(manual({})).rejects.toThrow('kräver prisandelar och en portfölj')
    await expect(manual({ mixShares: { spotPercent: 50, portfolioPercent: 0, fixedPercent: 40, portfolioId: PORTFOLIO_A } })).rejects.toThrow('exakt 100 procent')
    await expect(manual({ fixedPriceOrePerKwh: null, mixShares: { spotPercent: 50, portfolioPercent: 0, fixedPercent: 50, portfolioId: PORTFOLIO_A } })).rejects.toThrow('fast pris')
    expect(io.rpcCalls).toEqual([])
  })

  it('leaves single-type manual contracts unchanged', async () => {
    await expect(manual({ contractType: 'fixed', priceSnapshot: { price_areas: ['SE3'] } })).rejects.toThrow('stop_after_binding')
    expect(boundSnapshot().base_components).toEqual([
      { source_type: 'manual', label: 'Fastpris SE3', weight_percent: 100, fixed_price_sek_per_kwh: 0.8, price_area: 'SE3', metadata: { source: 'manual_customer_contract' } },
    ])
    expect(boundSnapshot()).not.toHaveProperty('portfolio_method')
  })
})

describe('contract row columns for the templates', () => {
  it('stores the campaign months and the representative on a draft contract', async () => {
    await manual({ status: 'draft', contractType: 'variable_monthly', discountValue: 20, discountUnit: 'sek_month', discountMonths: 6, businessRepresentativeName: 'Bo Ek', businessRepresentativePersonalNumber: '198112189876' })
    expect(io.inserts[0]).toMatchObject({ discount_months: 6, business_representative_name: 'Bo Ek', business_representative_personal_number: '198112189876' })
  })

  it('omits empty columns, so a writer works before the migration and never clears a value', async () => {
    await manual({ status: 'draft', contractType: 'variable_monthly' })
    expect(io.inserts[0]).not.toHaveProperty('discount_months')
    expect(io.inserts[0]).not.toHaveProperty('business_representative_name')
    expect(io.inserts[0]).not.toHaveProperty('business_representative_personal_number')
  })

  it('validates the columns like the database does', () => {
    expect(() => customerContractDocumentColumns({ discountMonths: 0 })).toThrow('1–120')
    expect(() => customerContractDocumentColumns({ discountMonths: 121 })).toThrow('1–120')
    expect(() => customerContractDocumentColumns({ businessRepresentativePersonalNumber: '198112189876' })).toThrow('kräver ett namn')
    expect(customerContractDocumentColumns({ discountMonths: 120 })).toEqual({ discount_months: 120 })
  })
})
