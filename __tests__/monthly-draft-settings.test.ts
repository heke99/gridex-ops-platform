import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, expect, it, vi } from 'vitest'
import MonthlyDraftSettings from '@/app/admin/companies/[id]/MonthlyDraftSettings'
import { setMonthlyDraftsAction } from '@/app/admin/companies/[id]/monthly-draft-actions'
import { readMonthlyDraftSettings } from '@/lib/billing/monthlyDraftSettings'
import { runMonthlyBillingAutomationForCompany } from '@/lib/billing/monthlyAutomation'

type Row = Record<string, unknown>
const companyId = '00000000-0000-4000-8000-000000000001'
const otherId = '00000000-0000-4000-8000-000000000002'
const actorUserId = '00000000-0000-4000-8000-000000000003'
const company = (id: string) => ({
  id, status: 'active', is_active: true, is_paused: false, updated_at: '2026-01-01T00:00:00Z',
  invoice_export_target_system: 'file_export', billing_provider_environment: 'test',
  invoice_export_enabled: false, billing_automation_enabled: false, billing_settings: { payment_terms: 14 },
})
const db = vi.hoisted(() => ({
  rows: [] as Row[], beforeWrite: vi.fn(), write: vi.fn(), admin: vi.fn(), rpc: vi.fn(),
  drafts: vi.fn(), period: vi.fn(), refresh: vi.fn(),
}))
vi.mock('@/lib/admin/guards', () => ({ requirePlatformAdminActionAccess: db.admin }))
vi.mock('next/cache', () => ({ revalidatePath: db.refresh }))
vi.mock('next/navigation', () => ({ redirect(path: string) { throw new Error(path) } }))
vi.mock('@/lib/platform/schemaReadiness', () => ({ assertPlatformSchemaReady: vi.fn() }))
vi.mock('@/lib/production/compensationMonth', () => ({ prepareProductionMonth: async () => ({ receipts: [], blocked: 0 }) }))
vi.mock('@/lib/automation/locks', () => ({
  releaseAutomationLock: vi.fn(), AutomationAlreadyRunningError: class extends Error {},
}))
vi.mock('@/lib/billing/invoiceReadiness', () => ({ getBillingPeriodLock: db.period }))
vi.mock('@/lib/metering/monthlyAutopilot', () => ({
  runMeteringMarketDataAutopilot: async () => ({ review: 0, stopped: 0, requested: 0, decisions: [], failedCustomerIds: ['held'] }),
}))
vi.mock('@/lib/billing/underlayEngine', () => ({
  generateBillingUnderlaysForMonth: async () => ({ results: [], priceTimelineReviewContractIds: ['revised'] }),
}))
vi.mock('@/lib/billing/invoiceReviewPrepare', () => ({ prepareInvoiceDraftsForReview: db.drafts }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: {
  rpc: db.rpc,
  from(table: string) {
    expect(table).toBe('companies')
    const filters = new Map<string, unknown>()
    let patch: Row | undefined
    const query = {
      select: () => query,
      eq(key: string, value: unknown) { filters.set(key, value); return query },
      update(values: Row) { patch = values; return query },
      async maybeSingle() {
        expect(filters.has('id')).toBe(true)
        if (patch) db.beforeWrite()
        const row = db.rows.find(item => [...filters].every(([key, value]) => item[key] === value))
        if (row && patch) { db.write(patch); Object.assign(row, patch) }
        return { data: row ? structuredClone(row) : null, error: null, status: 200 }
      },
    }
    return query
  },
} }))

beforeEach(() => {
  vi.resetAllMocks()
  db.rows = [company(companyId), company(otherId)]
  db.admin.mockResolvedValue({ userId: actorUserId })
  db.rpc.mockImplementation(async (name: string, args: Row) => {
    if (name === 'gridex_portfolio_actor_is_superadmin') {
      expect(args).toEqual({ p_actor_user_id: actorUserId })
      return { data: true, status: 200 }
    }
    if (name === 'ediel_stale_production_periods_v1') return { data: [] }
    if (['gridex_begin_monthly_billing_run_v1', 'gridex_finish_monthly_billing_run_v1'].includes(name)) return { data: 'run' }
    throw new Error('Oväntat anrop')
  })
  db.drafts.mockResolvedValue({ underlays: 1, created: 1, blocked: 0, failed: 0 })
})
const panel = async () => renderToStaticMarkup(await MonthlyDraftSettings({ companyId, actorUserId }))
const version = async () => (await readMonthlyDraftSettings(companyId, actorUserId))!.version
const save = async (enable: boolean) => {
  await expect(setMonthlyDraftsAction(companyId, await version(), enable)).rejects.toThrow('?success=')
}
const run = (companyConfig: Row = db.rows[0]) =>
  runMonthlyBillingAutomationForCompany({ companyId, companyConfig, actorUserId, billingMonth: '2026-11' })

it('visar knappen och ändrar enbart bolagets utkast och revisionsuppgifter, aldrig avgift, partner eller utskick', async () => {
  const html = await panel()
  expect(html).toContain('Slå på månadsfakturering')
  expect(html).toContain('Ingen fakturaavgift')
  await save(true)
  expect(db.admin).toHaveBeenCalledOnce()
  expect(db.write).toHaveBeenCalledWith({
    billing_automation_enabled: true, updated_at: expect.any(String), updated_by: actorUserId,
    billing_settings: { payment_terms: 14, monthly_drafts: { company_id: companyId, provider: 'file_export', environment: 'test' } },
  })
  expect(db.rows[1]).toEqual(company(otherId))
  expect(db.rpc.mock.calls.every(([name]) => name === 'gridex_portfolio_actor_is_superadmin')).toBe(true)
  expect(db.drafts).not.toHaveBeenCalled()
  expect(await panel()).toContain('Stäng av månadsfakturering')
  await save(false)
  expect(db.rows[0]).toMatchObject({ ...company(companyId), updated_at: expect.any(String) })
  expect(db.rows[0].billing_settings).toEqual({ payment_terms: 14 })
})

it('kontrollerar superadmin på nytt vid sparande och visar aldrig en knapp om kontrollen misslyckas', async () => {
  const token = await version()
  db.rpc.mockResolvedValueOnce({ data: false, status: 200 })
  await expect(setMonthlyDraftsAction(companyId, token, true)).rejects.toThrow('?error=')
  db.rpc.mockResolvedValueOnce({ data: true, status: 500 })
  expect(await panel()).not.toContain('<button')
  db.admin.mockRejectedValueOnce(new Error('Nekad'))
  await expect(setMonthlyDraftsAction(companyId, token, true)).rejects.toThrow('Nekad')
  expect(db.write).not.toHaveBeenCalled()
})

it.each([
  { is_paused: true }, { status: 'archived' }, { is_active: false }, { invoice_export_target_system: null },
  { invoice_export_target_system: 'unknown' }, { billing_provider_environment: null },
])('väljer aldrig partner eller aktiverar vid saknad förutsättning %j', async invalid => {
  Object.assign(db.rows[0], invalid)
  expect(await panel()).not.toContain('<button')
  await expect(setMonthlyDraftsAction(companyId, await version(), true)).rejects.toThrow('?error=')
  expect(db.write).not.toHaveBeenCalled()
})

it('nekar fel bolag, dubbelklick och inaktuella uppgifter även vid ändring mellan läsning och skrivning', async () => {
  const token = await version()
  await expect(setMonthlyDraftsAction(otherId, token, true)).rejects.toThrow('?error=')
  db.beforeWrite.mockImplementationOnce(() => { db.rows[0].billing_provider_environment = 'production' })
  await expect(setMonthlyDraftsAction(companyId, token, true)).rejects.toThrow('?error=')
  expect(db.write).not.toHaveBeenCalled()
  const fresh = await version()
  await expect(setMonthlyDraftsAction(companyId, fresh, true)).rejects.toThrow('?success=')
  await expect(setMonthlyDraftsAction(companyId, fresh, true)).rejects.toThrow('?error=')
  expect(db.write).toHaveBeenCalledOnce()
  expect(db.refresh).toHaveBeenCalledOnce()
})

it('förbereder enbart för granskning med spärrar för rättelser, pågående körningar och låsta månader', async () => {
  await save(true)
  expect(await run()).toMatchObject({ status: 'completed', prepared: 1 })
  expect(db.drafts).toHaveBeenCalledWith(expect.objectContaining({
    companyId, billingMonth: '2026-11', provider: 'file_export', environment: 'test',
    failedCustomerIds: ['held'], priceTimelineReviewContractIds: ['revised'],
  }), expect.objectContaining({ id: 'run' }))
  expect(db.rpc).toHaveBeenCalledWith('gridex_finish_monthly_billing_run_v1', expect.objectContaining({
    p_company_id: companyId, p_metadata: expect.objectContaining({ approval_required: true }),
  }))
  db.period.mockResolvedValueOnce({ status: 'exported' })
  expect(await run()).toMatchObject({ prepared: 0 })
  db.rpc.mockResolvedValueOnce({ data: null })
  await expect(run()).rejects.toThrow('billing-monthly-prepare')
  expect(db.drafts).toHaveBeenCalledOnce()
})

it('behåller tidigare flöde för andra bolag och blockerar saknat, ändrat eller kopierat medgivande', async () => {
  const legacy = { ...company(companyId), billing_automation_enabled: true }
  await expect(run(legacy)).rejects.toThrow()
  expect(await run({ ...legacy, invoice_export_enabled: true })).toMatchObject({ prepared: 1 })
  await expect(run({ ...legacy, id: otherId, invoice_export_enabled: true })).rejects.toThrow()
  await save(true)
  db.rows[0].billing_provider_environment = 'production'
  await expect(run()).rejects.toThrow()
  db.rows[0].billing_provider_environment = 'test'
  db.rows[0].billing_settings = { monthly_drafts: { company_id: otherId, provider: 'file_export', environment: 'test' } }
  await expect(run()).rejects.toThrow()
  expect(db.drafts).toHaveBeenCalledOnce()
})
