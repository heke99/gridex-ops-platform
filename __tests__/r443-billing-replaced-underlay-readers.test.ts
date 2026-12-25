// r443: ett ersatt fakturaunderlag är historik
// Månadens läsare är de verkliga; databasen är en tabell i minnet. Den ersatta raden får inte
// prissättas, beredas, exporteras, räknas som ofärdig eller visas som ett fel att åtgärda.
import { beforeEach, expect, it, vi } from 'vitest'

type Row = Record<string, unknown>
const COMPANY = '83000000-0000-4000-8000-000000000001'
const store = vi.hoisted(() => ({ tables: {} as Record<string, Record<string, unknown>[]>, updates: [] as { table: string; ids: unknown }[], rpc: [] as string[] }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/service', () => {
  const from = (table: string) => {
    const filters: ((row: Record<string, unknown>) => boolean)[] = []
    let ids: unknown = null, update = false
    const result = () => ({ data: update ? [] : (store.tables[table] ?? []).filter((row) => filters.every((filter) => filter(row))), error: null })
    const query: Record<string, unknown> = {}
    for (const method of ['select', 'order', 'limit', 'not', 'or', 'is', 'neq', 'lte', 'gte', 'lt', 'gt']) query[method] = () => query
    query.eq = (column: string, value: unknown) => { filters.push((row) => row[column] === value); return query }
    query.in = (column: string, values: unknown[]) => { ids = values; filters.push((row) => values.includes(row[column])); return query }
    query.gt = (column: string, value: string) => { filters.push((row) => String(row[column]) > value); return query }
    query.update = () => { update = true; return query }
    query.range = () => Promise.resolve(result())
    query.maybeSingle = () => Promise.resolve({ data: result().data[0] ?? null, error: null })
    query.single = query.maybeSingle
    query.then = (resolve: (value: unknown) => unknown) => { if (update) store.updates.push({ table, ids }); return Promise.resolve(result()).then(resolve) }
    return query
  }
  return { supabaseService: { from, rpc: async (name: string) => { if (['gridex_acquire_automation_lock', 'gridex_release_automation_lock', 'gridex_billing_month_ready_v1'].includes(name)) return { data: true, error: null }; store.rpc.push(name); return { data: [], error: null } } } }
})
vi.mock('@/lib/platform/schemaReadiness', () => ({ assertPlatformSchemaReady: async () => undefined }))
vi.mock('@/lib/tenant/governance', () => ({ requireCompanyOperationalForWrites: async () => undefined }))

const replaced: Row = { id: '83000000-0000-4000-8000-000000000002', company_id: COMPANY, customer_id: 'k', metering_point_id: 'm', contract_id: 'a', customer_contract_id: 'a',
  underlay_year: 2026, underlay_month: 11, status: 'failed', readiness_status: 'blocked', billing_block_reason: 'billing_underlay_replaced', total_kwh: 500, currency: 'SEK', payload: {}, energy_direction: 'consumption', settlement_type: 'invoice' }
beforeEach(() => { store.tables = { billing_underlays: [replaced], companies: [{ id: COMPANY, is_active: true, status: 'active', billing_settings: {} }] }; store.updates = []; store.rpc = [] })

it('prissätts inte i månadens förhandsberäkning', async () => {
  const { calculatePricingPreviewForBillingMonth } = await import('@/lib/pricing/engine')
  expect(await calculatePricingPreviewForBillingMonth({ companyId: COMPANY, billingMonth: '2026-11', persist: false })).toMatchObject({ underlays: 0, failed: 0, results: [] })
})
it('bereds inte och räknas inte som blockerat i fakturaberedningen', async () => {
  const { prepareInvoiceDraftsForReview } = await import('@/lib/billing/invoiceReviewPrepare')
  expect(await prepareInvoiceDraftsForReview({ companyId: COMPANY, billingMonth: '2026-11', environment: 'test', provider: 'nordfin', actorUserId: null } as never)).toMatchObject({ underlays: 0, blocked: 0, created: 0, errors: [] })
})
it('gör inte fakturamånaden blockerad och får ingen ny status', async () => {
  const { evaluateBillingMonthInvoiceReadiness } = await import('@/lib/billing/invoiceReadiness')
  const month = await evaluateBillingMonthInvoiceReadiness({ companyId: COMPANY, billingMonth: '2026-11' })
  expect(month.underlayCount).toBe(0)
  expect(month.totalKwh).toBe('0')
  expect(month.issues.map((issue) => issue.code)).toContain('no_underlays')
  expect(month.issues.map((issue) => issue.code)).not.toContain('blocked_underlays')
  expect(store.updates.filter((update) => update.table === 'billing_underlays')).toEqual([])
})
it('visas inte som en rad att granska, exportera eller larma om', async () => {
  const { listInvoiceReviewRows } = await import('@/lib/billing/invoiceReviewData')
  expect(await listInvoiceReviewRows({ companyId: COMPANY, billingMonth: '2026-11' } as never)).toEqual([])
  const { getBillingExportCenterData } = await import('@/lib/billing/exportCenter')
  expect((await getBillingExportCenterData(COMPANY)).underlays).toEqual([])
  const { buildOperationsAlerts } = await import('@/lib/operations/controlTowerAlerts')
  const alerts = (row: Row) => buildOperationsAlerts({ tasks: [], switchRequests: [], readinessResults: [], outboundRequests: [], partnerExports: [], billingUnderlays: [row] as never })
  expect(alerts(replaced)).toEqual([])
  // Ett vanligt underlag med felstatus larmar som tidigare.
  expect(alerts({ ...replaced, billing_block_reason: null })).toMatchObject([{ category: 'billing_readiness' }])
})
