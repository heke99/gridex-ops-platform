// scenario: TERM01.02, TERM01.03, K05
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it, vi } from 'vitest'
import PortalContractsPage from '@/app/portal/avtal/page'

const base = {
  id: 'aa850105-0000-4000-8000-000000000100', company_id: 'c', customer_id: 'k', site_id: null,
  contract_name: 'Fastprisavtal', contract_type: 'fixed', status: 'active',
  starts_at: '2099-01-15', ends_at: null, notice_months: 1, created_at: '2026-01-01T00:00:00Z',
}
const rows = vi.hoisted(() => ({ list: [] as Record<string, unknown>[] }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/customer-portal/db', () => ({
  getCustomerPortalContext: async () => ({ companyId: 'c', customerIds: ['k'] }),
  getPortalSelectedSite: async () => null,
  listPortalSites: async () => [],
  listPortalContractHistory: async () => ({ contracts: rows.list, continued: false, nextCursor: null }),
}))
vi.mock('@/lib/customer-portal/contractNoticeDates', () => ({ listPortalContractNoticeDates: async () => new Map() }))
vi.mock('@/lib/customer-portal/contractDeliveryEnds', () => ({ listPortalContractDeliveryEnds: async () => new Map() }))

async function render() {
  return renderToStaticMarkup(await PortalContractsPage({ searchParams: Promise.resolve({}) }))
}

it('shows the last bound day next to the binding period of a contract that runs on', async () => {
  rows.list = [{ ...base, binding_months: 12 }]
  const html = await render()
  expect(html).toContain('12 mån')
  expect(html).toMatch(/Bindning till och med <strong>2100-01-14</)
  expect(html).not.toContain('2100-01-15')
})

it('keeps the stored end date for a contract that ends', async () => {
  rows.list = [{ ...base, binding_months: 12, ends_at: '2100-01-15' } as unknown as typeof base]
  const html = await render()
  expect(html).toMatch(/Bindning till <strong>2100-01-15</)
  expect(html).not.toContain('2100-01-14')
})

it('shows no binding end for a contract without binding', async () => {
  rows.list = [{ ...base, binding_months: 0 }]
  expect(await render()).not.toContain('Bindning till')
})

it('shows the notice period in the unit the contract states, days or months', async () => {
  rows.list = [{ ...base, notice_months: null, notice_days: 30 }]
  const days = await render()
  expect(days).toMatch(/Uppsägningstid:\s*<strong>30 dagar<\/strong>/)
  rows.list = [{ ...base, notice_months: 1, notice_days: null }]
  expect(await render()).toMatch(/Uppsägningstid:\s*<strong>1 mån<\/strong>/)
  rows.list = [{ ...base, notice_months: null, notice_days: null } as unknown as typeof base]
  expect(await render()).toMatch(/Uppsägningstid:\s*<strong>—<\/strong>/)
})

it('shows no invoice fee on Mina sidor, even for a contract stored with one (owner decision 2026-12-19, 9 kap. 27 § ellagen)', async () => {
  rows.list = [{ ...base, binding_months: 12, invoice_fee_sek: 19 } as typeof base]
  const html = await render()
  expect(html).toContain('Månadsavgift')
  expect(html).not.toContain('Fakturaavgift')
})

it('N21/AVT-038: shows both the markup and the variable fee, and links to the agreement summary', async () => {
  rows.list = [{ ...base, contract_type: 'variable_monthly', spot_markup_ore_per_kwh: 4, variable_fee_ore_per_kwh: 3 } as unknown as typeof base]
  const html = await render()
  expect(html).toMatch(/Påslag:\s*<strong>4 öre\/kWh/)
  expect(html).toMatch(/Rörlig avgift:\s*<strong>3 öre\/kWh/)
  expect(html).toContain(`/portal/avtal/${base.id}/sammanfattning`)
  expect(html).toContain('exklusive moms')
  rows.list = [{ ...base, variable_fee_ore_per_kwh: 0, spot_markup_ore_per_kwh: null } as unknown as typeof base]
  expect(await render()).toMatch(/Rörlig avgift:\s*<strong>0 öre\/kWh/)
})
