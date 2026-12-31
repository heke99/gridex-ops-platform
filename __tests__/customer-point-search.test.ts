import { beforeEach, describe, expect, it, vi } from 'vitest'
import { requestsFor } from '@/components/admin/CustomerPointPicker'
import { searchCustomersAndPoints, type PickMode } from '@/lib/customers/pointSearch'
import { memoryClient, memoryDatabase, type MemoryDatabase } from './fixtures/postgrest-memory'

vi.mock('@/app/admin/customer-point-search', () => ({ searchCustomerPointsAction: vi.fn() }))

const COMPANY = 'bolag-a', OTHER = 'bolag-b'
let db: MemoryDatabase
const search = (query: string, mode: PickMode = 'customer_or_point', protectedIds: string[] = [], canReadCustomer = true) =>
  searchCustomersAndPoints(memoryClient(db), { companyId: COMPANY, query, mode, protectedIds: new Set(protectedIds), canReadCustomer })

beforeEach(() => {
  db = memoryDatabase()
  const customer = (id: string, company_id: string, full_name: string, customer_number: string) => ({ id, company_id, full_name, customer_number, status: 'active', company_name: null, first_name: null, last_name: null })
  db.tables.customers = [customer('k1', COMPANY, 'Prov Ett', '1001'), customer('k2', COMPANY, 'Prov Två', '1002'), customer('k3', OTHER, 'Prov Tre', '1003')]
  db.tables.customer_sites = [
    { id: 's1', company_id: COMPANY, customer_id: 'k1', street: 'Provgatan 1', city: 'Provstad', facility_id: 'ANL-1', grid_owner_id: 'n1' },
    { id: 's3', company_id: OTHER, customer_id: 'k3', street: 'Provgatan 3', city: 'Provstad', facility_id: 'ANL-3', grid_owner_id: 'n1' },
  ]
  db.tables.metering_points = [
    { id: 'm1', company_id: COMPANY, site_id: 's1', meter_point_id: '735999000000000001', ediel_metering_point_id: null, grid_owner_id: null },
    { id: 'm3', company_id: OTHER, site_id: 's3', meter_point_id: '735999000000000003', ediel_metering_point_id: null, grid_owner_id: null },
  ]
})

describe('SIM-73: sök och välj i stället för interna id', () => {
  it.each(['prov ett', '1001', '735999000000000001', 'ANL-1'])('hittar anläggningen med %s och fyller i alla id', async (query) => {
    expect((await search(query)).options).toEqual([{ key: 'm1', label: 'Prov Ett · 1001 · Provgatan 1, Provstad · 735999000000000001', customerId: 'k1', siteId: 's1', meteringPointId: 'm1', gridOwnerId: 'n1' }])
  })
  it('visar en kund utan anläggning bara när en kund räcker', async () => {
    expect((await search('Prov Två')).options).toMatchObject([{ customerId: 'k2', meteringPointId: null }])
    expect((await search('Prov Två', 'point')).options).toEqual([])
    expect((await search('Prov', 'customer')).options.map((option) => option.customerId)).toEqual(['k1', 'k2'])
  })
  it('visar aldrig ett annat bolags kunder', async () => {
    for (const query of ['Prov Tre', '1003', '735999000000000003', 'ANL-3']) expect((await search(query)).options).toEqual([])
  })
  it('röjer inte en skyddad kund vid sökning på namn eller adress', async () => {
    expect((await search('Prov Ett', 'customer_or_point', ['k1'])).options).toEqual([])
    expect((await search('Provgatan', 'customer_or_point', ['k1'])).options).toEqual([])
    const [option] = (await search('1001', 'customer_or_point', ['k1'])).options
    expect(option.label).toContain('Begränsade uppgifter')
    expect(option.label).not.toMatch(/Prov Ett|Provgatan/)
  })
  it('visar inte en borttagen kund via anläggningen', async () => {
    db.tables.customers[0].status = 'deleted'
    for (const query of ['Prov Ett', 'ANL-1', '735999000000000001', 'Provgatan']) expect((await search(query)).options).toEqual([])
    db.tables.customers[0].status = null
    expect((await search('ANL-1')).options).toHaveLength(1)
  })
  it('visar bara anläggnings-id utan läsrätt till kunder', async () => {
    const found = await search('735999000000000001', 'point', [], false)
    expect(found.options).toMatchObject([{ meteringPointId: 'm1', label: '735999000000000001' }])
    for (const query of ['Prov Ett', '1001', 'Provgatan']) expect((await search(query, 'customer_or_point', [], false)).options).toEqual([])
    expect((await search('Prov', 'customer', [], false)).options).toEqual([])
  })
  it('säger till när en kund har fler än 200 anläggningar', async () => {
    const sites = (count: number) => Array.from({ length: count }, (_, n) => ({ ...db.tables.customer_sites[0], id: `t${n}`, customer_id: 'k2', facility_id: null, street: 'Annan väg' }))
    db.tables.metering_points = [{ ...db.tables.metering_points[0], site_id: 't0' }]
    const original = db.tables.customer_sites
    db.tables.customer_sites = [...original, ...sites(201)]
    expect((await search('Prov Två', 'point')).more).toBe(true)
    db.tables.customer_sites = [...original, ...sites(200)]
    expect((await search('Prov Två', 'point')).more).toBe(false)
  })
  it('säger till när fler träffar finns', async () => {
    db.tables.customers = Array.from({ length: 30 }, (_, n) => ({ ...db.tables.customers[0], id: `k${n}`, customer_number: `${2000 + n}` }))
    const result = await search('Prov', 'customer')
    expect(result.options).toHaveLength(25)
    expect(result.more).toBe(true)
  })
})

describe('ett manuellt mätvärde kan kopplas till en begäran', () => {
  const request = (id: string, customerId: string, siteId: string | null, meteringPointId: string | null) => ({ id, customerId, siteId, meteringPointId, label: id })
  it('visar begäran för vald anläggning men inte för en annan anläggning eller kund', () => {
    const options = [request('rätt', 'k1', 's1', 'm1'), request('hela kunden', 'k1', null, null), request('annan anläggning', 'k1', 's2', 'm2'), request('annan kund', 'k2', null, null)]
    expect(requestsFor({ customerId: 'k1', siteId: 's1', meteringPointId: 'm1' }, options).map((item) => item.id)).toEqual(['rätt', 'hela kunden'])
  })
})
