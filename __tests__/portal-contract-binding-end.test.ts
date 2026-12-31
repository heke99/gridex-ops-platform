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

it('shows the computed binding end next to the binding period', async () => {
  rows.list = [{ ...base, binding_months: 12 }]
  const html = await render()
  expect(html).toContain('12 mån')
  expect(html).toContain('Bindning till')
  expect(html).toContain('2100-01-15')
})

it('shows no binding end for a contract without binding', async () => {
  rows.list = [{ ...base, binding_months: 0 }]
  expect(await render()).not.toContain('Bindning till')
})

it('AVT-038: shows the spot surcharge and the variable fee on their own rows, each excluding VAT', async () => {
  rows.list = [{ ...base, binding_months: 0, spot_markup_ore_per_kwh: 0, variable_fee_ore_per_kwh: 3 }]
  const html = (await render()).replaceAll('<!-- -->', '')
  expect(html).toMatch(/Påslag på spotpris: <strong>0 öre\/kWh exkl\. moms<\/strong>/)
  expect(html).toMatch(/Rörlig avgift: <strong>3 öre\/kWh exkl\. moms<\/strong>/)
  rows.list = [{ ...base, binding_months: 0, spot_markup_ore_per_kwh: null, variable_fee_ore_per_kwh: null }]
  expect((await render()).replaceAll('<!-- -->', '')).toMatch(/Påslag på spotpris: <strong>—<\/strong>/)
})

it.each([
  ['2099-03-08', '2099-02-11', '2099-03-08', '2100-03-08'],
  [null, '2099-02-11', '2099-02-11', '2100-02-11'],
  [null, null, '2099-01-15', '2100-01-15'],
  ['2099-05-31T22:00:00Z', null, '2099-06-01', '2100-06-01'],
])('PROD-292: faktisk start %s och bekräftad %s ger samma grund för start och bindning', async (actual, confirmed, start, end) => {
  rows.list = [{ ...base, binding_months: 12, actual_start_date: actual, confirmed_start_date: confirmed }]
  const html = await render()
  expect(html).toContain('Start ' + start)
  expect(html).toContain('Bindning till')
  expect(html).toContain(end)
})

it('PROD-292: ett ogiltigt faktiskt datum ersätts inte av bekräftad eller planerad start', async () => {
  rows.list = [{ ...base, binding_months: 12, actual_start_date: '2099-02-30', confirmed_start_date: '2099-02-11' }]
  const html = await render()
  expect(html).toContain('Start —')
  expect(html).not.toContain('Bindning till')
})
