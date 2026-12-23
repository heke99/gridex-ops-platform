import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, expect, it, vi } from 'vitest'
import PortalContractsPage from '@/app/portal/avtal/page'
import { listPortalContracts } from '@/lib/customer-portal/db'
import type { CustomerPortalContext } from '@/lib/customer-portal/types'

const io = vi.hoisted(() => ({ fetch: vi.fn<typeof fetch>(), notice: vi.fn(), delivery: vi.fn() }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/customer-portal/db', async (original) => ({
  ...await original<typeof import('@/lib/customer-portal/db')>(),
  getCustomerPortalContext: async () => context,
}))
vi.mock('@/lib/supabase/service', async () => {
  const { createClient } = await import('@supabase/supabase-js')
  return {
    supabaseService: createClient('http://127.0.0.1:49152', 'synthetic-fixture', {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { fetch: io.fetch },
    }),
  }
})
vi.mock('@/lib/env/supabaseServer', () => ({
  getSupabaseServiceEnv: () => ({ serviceRoleKey: 'local-cursor-fixture' }),
}))
vi.mock('@/lib/customer-portal/signedContractDocument', () => ({ listPortalContractsWithTerms: async () => new Set() }))
vi.mock('@/lib/customer-portal/contractNoticeDates', () => ({ listPortalContractNoticeDates: io.notice }))
vi.mock('@/lib/customer-portal/contractDeliveryEnds', () => ({ listPortalContractDeliveryEnds: io.delivery }))

const id = (number: number) => `aa850105-0000-4000-8000-${String(number).padStart(12, '0')}`
const companyId = id(1)
const customerId = id(2)
const anotherCustomerId = id(3)
const firstSiteId = id(4)
const otherSiteId = id(5)
const inaccessibleSiteId = id(6)
const context = { companyId, customerIds: [customerId] } as CustomerPortalContext
const time = '2026-10-25T22:12:44.123456+00:00'
const oldName = 'Äldre aktivt elavtal'
const owned = Array.from({ length: 102 }, (_, index) => ({
  id: id(100 + index), company_id: companyId, customer_id: customerId, site_id: firstSiteId,
  contract_name: index === 0 ? oldName : `Historiskt elavtal ${index}`,
  contract_type: 'fixed', status: index === 0 ? 'active' : 'expired', created_at: time,
  binding_months: null, notice_months: null, notice_days: index === 101 ? 30 : null,
})).reverse()
const contractRows = [
  { ...owned[0], id: id(300), site_id: otherSiteId, contract_name: 'Andra anläggningens avtal' },
  { ...owned[0], id: id(301), customer_id: anotherCustomerId, notice_days: 77, contract_name: 'Främmande kunds avtal' },
  { ...owned[0], id: id(302), company_id: id(9), notice_days: 88, contract_name: 'Främmande bolags avtal' },
  ...owned,
]
const siteRows = [
  { id: firstSiteId, company_id: companyId, customer_id: customerId, site_name: 'Vald anläggning' },
  { id: otherSiteId, company_id: companyId, customer_id: customerId, site_name: 'Andra anläggningen' },
  { id: inaccessibleSiteId, company_id: companyId, customer_id: anotherCustomerId, site_name: 'Främmande anläggning' },
]
const reads: URL[] = []
const legalRecords: Array<{ company_id: string; customer_id: string; kind: string; details: Record<string, unknown> }> = []
const membership = (value: string | null) => value?.slice(4, -1).split(',') ?? []

beforeEach(() => {
  reads.length = 0
  legalRecords.length = 0
  io.fetch.mockReset()
  io.notice.mockReset().mockResolvedValue(new Map())
  io.delivery.mockReset().mockResolvedValue(new Map())
  io.fetch.mockImplementation(async (target, request) => {
    const url = new URL(String(target))
    expect(request?.method).toBe('GET')
    expect(url.origin).toBe('http://127.0.0.1:49152')
    expect(url.searchParams.get('company_id')).toBe('eq.' + companyId)
    // Renewal prices are read by the contracts already found for the customer; none here.
    if (url.pathname.endsWith('/contract_price_snapshots')) {
      const own = contractRows.filter(row => row.company_id === companyId && row.customer_id === customerId).map(row => row.id)
      expect(own).toEqual(expect.arrayContaining(membership(url.searchParams.get('contract_id'))))
      return Response.json([])
    }
    expect(membership(url.searchParams.getAll('customer_id')[0])).toEqual([customerId])
    if (url.pathname.endsWith('/customer_sites')) {
      const ids = membership(url.searchParams.get('id'))
      return Response.json(siteRows.filter(site => ids.includes(site.id) && site.customer_id === customerId))
    }
    if (url.pathname.endsWith('/customer_legal_records')) {
      expect(url.searchParams.get('kind')).toBe('eq.withdrawal_request')
      const reference = url.searchParams.get('details->>receiptReference')?.slice(3)
      return Response.json(legalRecords.filter(row => row.company_id === companyId && row.customer_id === customerId
        && row.kind === 'withdrawal_request' && row.details.receiptReference === reference))
    }
    expect(url.pathname).toBe('/rest/v1/customer_contracts')
    reads.push(url)
    const selectedSite = url.searchParams.get('site_id')?.slice(3)
    if (selectedSite) expect(url.searchParams.getAll('customer_id')[1]).toBe('eq.' + customerId)
    const boundary = url.searchParams.get('or')
    const boundId = boundary?.match(/id\.lt\.([0-9a-f-]+)\)\)$/)?.[1]
    if (boundary) expect(boundary).toBe(`(created_at.lt.${time},and(created_at.eq.${time},id.lt.${boundId}))`)
    const rows = contractRows.filter(row => row.company_id === companyId && row.customer_id === customerId
      && (!selectedSite || row.site_id === selectedSite) && (!boundId || row.id < boundId))
    const backendCap = url.searchParams.get('order')?.includes('id.desc') ? 69 : 100
    // As the database: only the selected columns are returned.
    const selected = url.searchParams.get('select')!.split(',')
    return Response.json(rows.slice(0, Math.min(backendCap, Number(url.searchParams.get('limit'))))
      .map(row => Object.fromEntries(Object.entries(row).filter(([column]) => selected.includes(column)))))
  })
})

async function render(params: { site_id?: string | string[]; cursor?: string | string[]; anger?: string; kvitto?: string } = {}) {
  return renderToStaticMarkup(await PortalContractsPage({ searchParams: Promise.resolve(params) }))
}

function olderLink(markup: string) {
  const href = markup.match(/href="([^"]+)"[^>]*>Visa äldre avtal<\/a>/)?.[1]
  expect(href, 'Avtal efter den första sidans gräns måste kunna nås').toBeDefined()
  return new URL(href!.replaceAll('&amp;', '&'), 'http://127.0.0.1:49152')
}

it('reaches the older active contract across timestamp ties in both site scopes', async () => {
  for (const site_id of [undefined, firstSiteId]) {
    const newest = await render({ site_id })
    expect(newest).not.toContain(oldName)
    expect(newest).not.toContain('Främmande')
    if (site_id) expect(newest).not.toContain('Andra anläggningens avtal')
    else expect(newest).toContain('Andra anläggningens avtal')
    const href = olderLink(newest)
    expect(href.searchParams.get('site_id')).toBe(site_id ?? null)
    const cursor = href.searchParams.get('cursor')!
    const older = await render({ site_id, cursor })
    expect(older).toContain(oldName)
    expect(older).toContain('Aktivt')
    expect(older).not.toContain('Historiskt elavtal 101')
    expect(older).toContain('Visa senaste avtal')
    expect(older).not.toContain('Visa äldre avtal')
    expect(io.delivery.mock.lastCall?.[1].map((item: { id: string }) => item.id)).toContain(id(100))
    expect(io.notice.mock.lastCall?.[1].map((item: { id: string }) => item.id)).toContain(id(100))
    const before = reads.length
    const otherScope = await render({ site_id: site_id ? undefined : firstSiteId, cursor })
    expect(otherScope).toContain('Länken till äldre avtal är inte giltig.')
    expect(reads.length).toBe(before)
  }
  expect(reads.every(url => url.searchParams.get('order') === 'created_at.desc,id.desc')).toBe(true)
  expect(reads.some(url => url.searchParams.get('limit') === '32')).toBe(true)
})

it('shows a notice period in days for the own contract only', async () => {
  const page = await render({ site_id: firstSiteId })
  expect(page).toContain('Historiskt elavtal 101')
  expect(page.match(/<strong>30 dagar<\/strong>/g)).toHaveLength(1)
  expect(page).not.toMatch(/77 dagar|88 dagar/)
})

it('keeps an unavailable site scoped and retains the bounded dashboard and status helper', async () => {
  const unavailable = await render({ site_id: inaccessibleSiteId })
  expect(unavailable).toContain('Anläggningen kunde inte öppnas')
  expect(reads).toHaveLength(0)
  const summary = await listPortalContracts(context)
  expect(summary).toHaveLength(100)
  expect(summary.find(item => item.contract_name === oldName)).toBeUndefined()
  expect(reads.map(url => url.searchParams.get('order'))).toEqual(['created_at.desc'])
})

it('shows a withdrawal receipt only when it is stored for the signed-in customer', async () => {
  const stored = (reference: string, withinDeadline: boolean, owner = customerId, company = companyId) => legalRecords.push({
    company_id: company, customer_id: owner, kind: 'withdrawal_request',
    details: { receiptReference: reference, channel: 'portal', withinDeadline },
  })
  stored('ANGER-1A2B3C4D', true)
  stored('ANGER-5E6F7A8B', false)
  stored('ANGER-99999999', true, anotherCustomerId)
  stored('ANGER-88888888', true, customerId, id(9))

  const received = await render({ anger: 'mottagen', kvitto: 'ANGER-1A2B3C4D' })
  expect(received).toMatch(/role="status"[^>]*>Vi har tagit emot din begäran om att ångra avtalet\. Ditt kvittonummer är ANGER-1A2B3C4D/)
  // The stored record decides the outcome, not the link.
  const late = await render({ anger: 'mottagen', kvitto: 'ANGER-5E6F7A8B' })
  expect(late).toContain('efter sista dagen för att ångra avtalet')
  expect(await render({ anger: 'sen', kvitto: 'ANGER-1A2B3C4D' })).not.toContain('efter sista dagen')
  expect(await render({ anger: 'fel' })).toMatch(/role="alert"[^>]*>Vi kunde inte registrera din begäran/)
  // A crafted, unknown or foreign reference never shows a receipt.
  for (const kvitto of ['ANGER-00000000', 'ANGER-99999999', 'ANGER-88888888', '<script>x</script>']) {
    const page = await render({ anger: 'mottagen', kvitto })
    expect(page).not.toContain('Vi har tagit emot din begäran')
    expect(page).not.toContain('kvittonummer')
  }
})
