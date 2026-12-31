// r4456: NY.53, NY.57
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it, vi } from 'vitest'
import PortalLayout from '@/app/portal/layout'
import { buildPortalSiteSupplyStatuses } from '@/lib/customer-portal/status'
import { readPortalFirstInvoicePeriod } from '@/lib/customer-portal/firstInvoicePeriod'

const io = vi.hoisted(() => ({ brandingCompany: 'a', period: {} as Record<string, unknown> }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/auth/logoutAction', () => ({ portalLogoutAction: async () => undefined }))
vi.mock('@/lib/customer-portal/db', () => ({ listPortalCompanyChoices: async () => [],
  getCustomerPortalContext: async () => ({
    companyId: 'a', customerIds: ['one'],
    branding: { companyId: io.brandingCompany, portalName: 'Provportal', supportEmail: 'kontakt@example.invalid' },
  }),
}))
vi.mock('@/lib/supabase/service', () => ({
  supabaseService: { from: () => ({
    select() { return this }, eq() { return this }, in() { return this }, order() { return this },
    limit: () => Promise.resolve({ data: [io.period], error: null }),
  }) },
}))

it('visar bara namnet på det bolag som hör till det inloggade kundkontot', async () => {
  const view = async () => renderToStaticMarkup(await PortalLayout({ children: 'Prov' }))
  io.brandingCompany = 'a'
  expect(await view()).toContain('Provportal')
  io.brandingCompany = 'b'
  expect(await view()).not.toContain('Provportal')
})

it('visar en obunden fullmakt för den enda anläggningen bara för rätt kund', () => {
  const state = (fields: Record<string, string>) => buildPortalSiteSupplyStatuses({
    companyId: 'a', customerIds: ['one', 'two'], sites: [{ id: 'site', customer_id: 'one' }], meteringPoints: [],
    switchRequests: [{ company_id: 'a', customer_id: 'one', site_id: 'site', status: 'queued' }],
    powersOfAttorney: [{ company_id: 'a', customer_id: 'one', status: 'signed', signed_at: '2026-03-01', ...fields }],
    supplyPeriods: [],
  })[0].state
  expect(state({})).toBe('processing_power_of_attorney')
  expect(state({ customer_id: 'two' })).toBe('preparing')
  expect(state({ customer_id: 'two', site_id: 'site' })).toBe('preparing')
  expect(state({ customer_site_id: 'other', site_id: 'site' })).toBe('preparing')
  expect(state({ metering_point_id: 'unknown' })).toBe('preparing')
})

it('respekterar exklusiv svensk midnatt och lämnar osäkra perioder öppna', async () => {
  const read = (fields: Record<string, string>) => {
    io.period = { company_id: 'a', customer_id: 'one', status: 'active', start_date: '2026-03-12', ...fields }
    return readPortalFirstInvoicePeriod('a', ['one'])
  }
  expect(await read({ market_end_at: '2026-03-29T22:00:00Z' })).toEqual({ start: '12 mars 2026', end: '29 mars 2026' })
  expect(await read({ market_end_at: '2026-03-29T22:15:00Z' })).toEqual({ start: '12 mars 2026', end: '30 mars 2026' })
  expect(await read({ end_date: '2026-04-04' })).toEqual({ start: '12 mars 2026', end: '31 mars 2026' })
  expect(await read({ actual_end_date: '2026-03-18' })).toEqual({ start: '12 mars 2026', end: '18 mars 2026' })
  expect(await read({ end_date: '2026-03-11' })).toBeNull()
  expect(await read({ start_date: '2026-02-31' })).toBeNull()
  expect(await read({ company_id: 'b' })).toBeNull()
  expect(await read({ customer_id: 'two' })).toBeNull()
})
