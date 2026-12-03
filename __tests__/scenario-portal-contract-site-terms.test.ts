// scenario: SITE01.02, UI01.01, E13, TERM01.01, TERM01.04, P07, TERM03.04
// Renders the real Mina avtal page with two sites and two contracts and proves
// that each contract card names and links its own site, that an open-ended
// variable contract reads "Tillsvidare" separately from a notice end, and that
// timestamps are shown as Swedish calendar days.
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it, vi } from 'vitest'
import PortalContractsPage from '@/app/portal/avtal/page'

const id = (n: number) => `5c3e0001-0000-4000-8000-${String(n).padStart(12, '0')}`
const companyId = id(1)
const customerId = id(2)
const siteA = { id: id(10), customer_id: customerId, street: 'Synttorget 1', postal_code: '11122', city: 'Stockholm', site_name: null, facility_id: '735999000000000010' }
const siteB = { id: id(11), customer_id: customerId, street: 'Exempelvägen 2', postal_code: '41101', city: 'Göteborg', site_name: null, facility_id: '735999000000000011' }
const foreignSite = { ...siteA, id: id(12), customer_id: id(3), street: 'Annans gata 9' }
const fixed = {
  id: id(100), company_id: companyId, customer_id: customerId, site_id: siteA.id,
  contract_name: 'Fastpris 12', contract_type: 'fixed', status: 'active', binding_months: 12,
  // 23:00 UTC is the next calendar day in Stockholm (winter): portal must show 15 november.
  starts_at: '2026-11-14T23:00:00Z', ends_at: null, fixed_price_ore_per_kwh: 42, created_at: '2026-11-01T00:00:00Z',
}
const variable = {
  id: id(101), company_id: companyId, customer_id: customerId, site_id: siteB.id,
  contract_name: 'Rörligt', contract_type: 'variable', status: 'active', binding_months: 0,
  // Leap-day boundary: 2028-02-29T23:30Z is 1 March local time.
  starts_at: '2028-02-29T23:30:00Z', ends_at: null, created_at: '2026-11-01T00:00:00Z',
}
const io = vi.hoisted(() => ({ contracts: [] as Record<string, unknown>[], notices: new Map<string, unknown>() }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/customer-portal/db', () => ({
  getCustomerPortalContext: async () => ({ companyId, customerIds: [customerId] }),
  getPortalSelectedSite: async () => null,
  listPortalSites: async (_context: unknown, ids: string[]) => [siteA, siteB, foreignSite].filter(site => ids.includes(site.id)),
  listPortalContractHistory: async () => ({ contracts: io.contracts, continued: false, nextCursor: null }),
}))
vi.mock('@/lib/customer-portal/contractNoticeDates', () => ({ listPortalContractNoticeDates: async () => io.notices }))
vi.mock('@/lib/customer-portal/contractDeliveryEnds', () => ({ listPortalContractDeliveryEnds: async () => new Map() }))

async function cards() {
  const html = renderToStaticMarkup(await PortalContractsPage({ searchParams: Promise.resolve({}) }))
  return html.split('<article').slice(1)
}

it('links each contract to its own site and follows a swap of the links', async () => {
  io.contracts = [fixed, variable]
  io.notices = new Map()
  let [first, second] = await cards()
  expect(first).toContain('Fastpris 12')
  expect(first).toContain(`/portal/anlaggningar?site_id=${siteA.id}`)
  expect(first).toContain('Synttorget 1, 11122, Stockholm')
  expect(first).toContain('42 öre/kWh')
  expect(second).toContain(`/portal/anlaggningar?site_id=${siteB.id}`)
  expect(second).toContain('Exempelvägen 2')

  io.contracts = [{ ...fixed, site_id: siteB.id }, { ...variable, site_id: siteA.id }]
  ;[first, second] = await cards()
  expect(first).toContain(`/portal/anlaggningar?site_id=${siteB.id}`)
  expect(first).not.toContain(siteA.id)
  expect(second).toContain(`/portal/anlaggningar?site_id=${siteA.id}`)
})

it('never links a site owned by another customer', async () => {
  io.contracts = [{ ...fixed, site_id: id(12) }]
  io.notices = new Map()
  const [card] = await cards()
  expect(card).not.toContain('/portal/anlaggningar?site_id=')
  expect(card).not.toContain('Annans gata 9')
})

it('shows Swedish calendar start days and Tillsvidare without a binding row', async () => {
  io.contracts = [fixed, variable]
  io.notices = new Map()
  const [first, second] = await cards()
  expect(first).toContain('Start 2026-11-15')
  expect(first).not.toContain('2026-11-14')
  expect(first).not.toContain('Tillsvidare')
  expect(second).toContain('Tillsvidare')
  expect(second).toContain('Start 2028-03-01')
  expect(second).not.toContain('Bindningstid')
})

it('shows a received notice and its planned end separately from binding', async () => {
  io.contracts = [variable]
  io.notices = new Map([[variable.id, { receivedOn: '2027-01-31T23:05:00Z', plannedEndOn: '2027-03-01' }]])
  const [card] = await cards()
  expect(card).toContain('Tillsvidare')
  expect(card).toContain('Uppsägning mottagen 2027-02-01')
  expect(card).toContain('Planerat avtalsavslut 2027-03-01')
  expect(card).not.toContain('Slut —')
})
