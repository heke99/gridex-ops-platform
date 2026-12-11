// ediel-defect: steg 8 (Test Center-importen går genom miljöspärren)
// Rättningsplanen steg 8 del 2
// The Test Center import calls the S2 UTILTS processor directly. That call goes
// through the environment gate: only a company, customer, facility and metering
// point marked as test may get business rows.
import { beforeEach, describe, expect, it, vi } from 'vitest'

const io = vi.hoisted(() => ({
  rows: {} as Record<string, Record<string, unknown>>,
  process: vi.fn(),
  message: null as Record<string, unknown> | null,
}))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { from: (table: string) => {
  const query: Record<string, unknown> = {}
  query.select = () => query
  query.eq = () => query
  query.maybeSingle = async () => ({ data: io.rows[table] ?? null, error: null })
  return query
} } }))
vi.mock('@/lib/ediel/db', () => ({ getEdielMessageById: async () => io.message }))
vi.mock('@/lib/ediel/flows/utiltsInboundPolicyProcessor', () => ({ processInboundUtiltsMessageByCanonicalPolicy: io.process }))
vi.mock('@/lib/billing/invoiceReviewPrepare', () => ({ prepareInvoiceDraftsForReview: vi.fn() }))
vi.mock('@/lib/billing/underlayEngine', () => ({ generateBillingUnderlaysForMonth: vi.fn() }))

import { decideTestMarkedBusinessEffects } from '@/lib/ediel/inbound/environmentGate'
import { runTestCenterMeteringToInvoiceChain } from '@/lib/ediel/testing/testCenterRuntimeChain'

const marked = { companyOperatingEnvironment: 'test', customerIsTestData: true, siteIsTestData: true, meteringPointIsTestData: true }

describe('decideTestMarkedBusinessEffects', () => {
  it('opens only for a test original whose company, customer, facility and metering point are marked as test', () => {
    expect(decideTestMarkedBusinessEffects({ environment: 'test' }, marked)).toBeNull()
    expect(decideTestMarkedBusinessEffects({ environment: 'test' }, { ...marked, siteIsTestData: null, meteringPointIsTestData: null })).toBeNull()
    for (const scope of [
      { ...marked, companyOperatingEnvironment: 'production' },
      { ...marked, companyOperatingEnvironment: null },
      { ...marked, customerIsTestData: false },
      { ...marked, siteIsTestData: false },
      { ...marked, meteringPointIsTestData: false },
    ]) expect(decideTestMarkedBusinessEffects({ environment: 'test' }, scope)).toMatchObject({ businessEffects: 'suppressed' })
    expect(decideTestMarkedBusinessEffects({ environment: 'unknown' }, marked)).toMatchObject({ businessEffects: 'suppressed' })
  })
})

describe('Test Center runtime chain', () => {
  const input = { actorUserId: 'actor', companyId: 'co', customerId: 'cu', edielMessageId: 'msg', billingMonth: '2026-11' }
  beforeEach(() => {
    io.process.mockReset().mockRejectedValue(new Error('stop-after-gate'))
    io.message = { id: 'msg', company_id: 'co', customer_id: 'cu', site_id: 'si', metering_point_id: 'mp', message_family: 'UTILTS',
      direction: 'inbound', environment: 'test' }
    io.rows = { companies: { id: 'co', operating_environment: 'test' }, customers: { id: 'cu', is_test_data: true },
      customer_sites: { id: 'si', is_test_data: true }, metering_points: { id: 'mp', is_test_data: true } }
  })

  it('a company not marked as test never reaches the S2 processor', async () => {
    io.rows.companies = { id: 'co', operating_environment: 'production' }
    await expect(runTestCenterMeteringToInvoiceChain(input)).rejects.toThrow(/miljöspärren/)
    expect(io.process).not.toHaveBeenCalled()
  })

  it('a metering point or facility not marked as test never reaches the S2 processor', async () => {
    io.rows.metering_points = { id: 'mp', is_test_data: false }
    await expect(runTestCenterMeteringToInvoiceChain(input)).rejects.toThrow(/miljöspärren/)
    io.rows.metering_points = { id: 'mp', is_test_data: true }; io.rows.customer_sites = { id: 'si', is_test_data: false }
    await expect(runTestCenterMeteringToInvoiceChain(input)).rejects.toThrow(/miljöspärren/)
    expect(io.process).not.toHaveBeenCalled()
  })

  it('all rows marked as test: the gate opens and the S2 processor runs', async () => {
    await expect(runTestCenterMeteringToInvoiceChain(input)).rejects.toThrow('stop-after-gate')
    expect(io.process).toHaveBeenCalledOnce()
  })
})
