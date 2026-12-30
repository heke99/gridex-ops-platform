import { renderToStaticMarkup } from 'react-dom/server'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import BillingIntegrationsPage from '@/app/admin/billing/integrations/page'
import { requireTenantInvoiceProvider, type TenantInvoiceProviderSelection } from '@/lib/billing/providers/registry'

const io = vi.hoisted(() => ({
  companyId: "10000000-0000-4000-8000-000000000001", platform: false, writer: true, settings: vi.fn(), catalog: vi.fn(), read: vi.fn(),
  action: vi.fn(), rpc: vi.fn(), write: vi.fn(), network: vi.fn(),
}))
vi.mock('server-only', () => ({}))
vi.mock('@/components/admin/AdminHeader', () => ({ default: () => null }))
vi.mock('@/components/admin/ui/AdminDisclosurePanel', () => ({ default: ({ children }: { children: ReactNode }) => children }))
vi.mock('@/lib/admin/guards', () => ({ requireAdminPageKeyAccess: async () => ({ permissions: io.writer ? ['pricing.write'] : [] }) }))
vi.mock('@/lib/tenant/adminScope', () => ({ resolveAdminSelectedCompanyReadScope: async () =>
  ({ companyId:io.companyId, companyName:'Gridex El AB', isPlatformAdmin:io.platform }) }))
vi.mock('@/lib/pricing/adminData', () => ({ fmt: String, statusBadge: () => '', safeListRows: async () => [] }))
vi.mock('@/app/admin/billing/integrations/actions', () => ({
  reprocessInvoiceProviderEventsAction:io.action, saveNordfinClientIdAction:io.action, selectInvoiceProviderAction:io.action,
  setInvoiceDispatchEnabledAction:io.action, testCapwayConnectionAction:io.action,
}))
vi.mock('@/lib/billing/providers/registry', async original => ({
  ...await original<typeof import('@/lib/billing/providers/registry')>(),
  listInvoiceProviderCatalog:io.catalog, loadTenantInvoiceProviderSelection:io.settings,
}))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { rpc:io.rpc, from:io.read } }))

const available = ['nordfin','file_export','capway_aptic'].map(provider => ({ provider, label:provider, selectable:true }))
const empty: TenantInvoiceProviderSelection = Object.freeze({
  invoice_export_target_system:null, billing_provider_environment:null, invoice_export_enabled:false,
})
async function render() {
  const page = await BillingIntegrationsPage({ searchParams: Promise.resolve({}) })
  return renderToStaticMarkup(page)
}
function selected(html: string) {
  const tag = io.platform ? /<input\b[^>]*name="provider"[^>]*>/g : /<option\b[^>]*>/g
  return Array.from(html.matchAll(tag), m => m[0])
    .filter(x => /(?:checked|selected)=""/.test(x) && available.some(o => x.includes('value="' + o.provider + '"')))
    .map(x => x.match(/value="([^"]+)"/)?.[1])
}
beforeEach(() => {
  vi.resetAllMocks()
  io.companyId = '10000000-0000-4000-8000-000000000001'
  vi.stubEnv('GRIDEX_EL_AB_COMPANY_ID', io.companyId)
  io.writer = true
  io.settings.mockResolvedValue(empty)
  io.catalog.mockResolvedValue(available)
  vi.stubGlobal('fetch',io.network)
  io.read.mockImplementation(() => {
    const q = { select:()=>q, eq:()=>q, order:()=>q, limit:()=>q, insert:io.write, update:io.write, upsert:io.write,
      data:[], error:null, count:0 }
    return q
  })
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
  expect(io.settings).toHaveBeenCalledWith(io.companyId)
  expect(io.catalog).toHaveBeenCalledWith(io.companyId)
  // No RPC reserving an invoice number or creating an export, no writes, ping or dispatch.
  for (const fn of [io.action, io.network, io.write, io.rpc]) expect(fn).not.toHaveBeenCalled()
  for (const [table] of io.read.mock.calls) expect(['invoice_dead_letters','invoice_provider_events']).toContain(table)
})

for (const platform of [true,false]) {
  it.each(['other','unset','invalid'])('lämnar valet tomt även vid samma bolagsnamn, %s, plattform=' + platform, async mode => {
    io.platform=platform
    if (mode === 'other') io.companyId = '10000000-0000-4000-8000-000000000002'
    if (mode === 'unset') vi.stubEnv('GRIDEX_EL_AB_COMPANY_ID', undefined)
    if (mode === 'invalid') {
      io.companyId = 'invalid'
      vi.stubEnv('GRIDEX_EL_AB_COMPANY_ID',io.companyId)
    }
    const html = await render()
    expect(selected(html)).toEqual([])
    expect(html).not.toContain('Capway är förvalt')
  })
  it('behåller annat bolags uttryckliga val, plattform=' + platform, async () => {
    io.platform=platform
    io.companyId = '10000000-0000-4000-8000-000000000002'
    io.settings.mockResolvedValue({...empty, invoice_export_target_system:'capway_aptic'})
    const html = await render()
    expect(selected(html)).toEqual(['capway_aptic'])
    expect(html).not.toContain('Capway är förvalt')
  })
  it('förväljer Capway i formuläret men lämnar utskick och leverantör osparade, plattform=' + platform, async () => {
    io.platform=platform
    const html = await render()
    expect(selected(html)).toEqual(['capway_aptic'])
    expect(html).toContain('Capway är förvalt')
    expect(html).toContain('Ingen vald')
    expect(html).toContain('Avstäng')
    expect(requireTenantInvoiceProvider.bind(null,empty)).toThrow('Ingen fakturaleverantör')
  })
  it.each(available)('behåller $provider och ordinarie miljö, plattform=' + platform, async ({ provider }) => {
    io.platform=platform
    io.settings.mockResolvedValue({ ...empty, invoice_export_target_system:provider, billing_provider_environment:'production' })
    const html = await render()
    expect(selected(html)).toEqual([provider])
    expect(html).not.toContain('Capway är förvalt')
    expect(html).toMatch(/<option value="production" selected=""/)
  })
  it.each(['null','rejected','missing','unavailable','unknown'])('förväljer inget vid %s, plattform=' + platform, async mode => {
    io.platform=platform
    if (mode==='null') io.settings.mockResolvedValue(null)
    if (mode==='rejected') io.settings.mockRejectedValue(new Error('synthetic'))
    if (mode==='missing') io.catalog.mockResolvedValue(available.slice(0,2))
    if (mode==='unavailable') io.catalog.mockResolvedValue(available.map(o => ({...o, selectable:o.provider!=='capway_aptic'})))
    if (mode==='unknown') io.settings.mockResolvedValue({...empty,invoice_export_target_system:'legacy'})
    const html = await render()
    expect(selected(html)).toEqual([])
    expect(html).not.toContain('Capway är förvalt')
  })
}
it('visar ingen ändring för en läsbehörig användare',async () => {
  io.platform=false
  io.writer=false
  const html = await render()
  expect(html).not.toContain('<form')
  expect(html).not.toContain('Capway är förvalt')
})
