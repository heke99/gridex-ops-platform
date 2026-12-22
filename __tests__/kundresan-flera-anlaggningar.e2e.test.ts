// Flera kunder och anläggningar i samma kundjobb: bolagets första leverantörspost, en fullmakt för två anläggningar, en
// uttryckligen vald kund och ett nätområde utan vald nätägare. Simuleringarna står överst i kundresan.e2e.test.ts.
import { randomUUID } from 'node:crypto'
import { NextRequest } from 'next/server'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { runCustomerCron, startJourney, type Journey } from './helpers/kundresan/resa'
import { GRID_AREA, type Company } from './helpers/kundresan/bolag'
import { activeCompany, CUSTOMERS, registerSigned, unexpectedFailures, type Offers } from './helpers/kundresan/stationer'

const SECOND = '735123456789000037'

describe('flera anläggningar och kunder på en gång', () => {
  let j: Journey, company: Company, offers: Offers
  beforeAll(async () => {
    j = await startJourney('2027-01-04T08:00:00Z');
    ({ company, offers } = await activeCompany(j))
    await j.stack.failures()
  }, 400_000)
  afterAll(async () => { await j?.stack.close() })
  const tasks = () => j.stack.query<{ task_type: string; status: string }>(`select task_type, status, title, description from public.customer_operation_tasks where company_id = $1`, [company.companyId])

  it('samma fullmakt gäller den valda kundens andra anläggning, och ingen dubblettgranskning skapas', async () => {
    await registerSigned(j, company, offers, 'private')
    const [{ id }] = await j.stack.query<{ id: string }>('select id from public.customers where company_id = $1', [company.companyId])
    const second = await registerSigned(j, company, offers, 'private', undefined, { existingCustomerId: id, facilityId: SECOND, meterPointId: SECOND, street: 'Garagevägen 2' })
    expect(second, JSON.stringify(second)).toMatchObject({ status: 'success' })
    expect(await j.stack.query('select status from public.customer_contracts where company_id = $1', [company.companyId])).toEqual([{ status: 'signed' }, { status: 'signed' }])
    expect((await tasks()).filter((task) => task.task_type === 'duplicate_review')).toEqual([])
    expect(await unexpectedFailures(j)).toEqual([])
  }, 90_000)

  it('ett nätområde med bara områdeskod ger registrets elområde, och aldrig nätägare', async () => {
    const resolve = async (body: Record<string, string>) => {
      const { POST } = await import('@/app/api/v1/website/energy-area/resolve/route')
      const response = await POST(new NextRequest('https://ops.example.invalid/api/v1/website/energy-area/resolve', { method: 'POST', body: JSON.stringify(body),
        headers: { authorization: `Bearer ${company.websiteKey}`, origin: 'https://kundresan.example', 'content-type': 'application/json', 'idempotency-key': `omrade-${randomUUID()}`, 'x-forwarded-for': '192.0.2.20' } }))
      return { status: response.status, data: (await response.json() as { data: Record<string, unknown> }).data }
    }
    const alone = await resolve({ grid_area_code: GRID_AREA })
    expect(alone, JSON.stringify(alone)).toMatchObject({ status: 200, data: { price_area: 'SE3', grid_area_code: null, capabilities: { pricing_ready: true, quote_ready: true, facility_lookup_ready: false, switch_request_creatable: false } } })
    // Postnumret pekar på ett annat elområde: då avgör inte områdeskoden priset.
    await j.stack.query(`insert into public.platform_postal_code_grid_mappings(postal_code, city, grid_area_code, price_area, confidence, source) values ('98100', 'Kiruna', null, 'SE1', 1, 'verified_customer_site')`)
    expect(await resolve({ grid_area_code: GRID_AREA, postal_code: '98100', city: 'Kiruna' })).toMatchObject({ status: 409, data: { capabilities: { pricing_ready: false } } })
    expect(await resolve({ grid_area_code: 'ZZZ' })).toMatchObject({ status: 409, data: { price_area: null } })
    expect(await unexpectedFailures(j)).toEqual([])
  }, 60_000)

  it('bolagets första kunder får sina byten i samma körning', async () => {
    await registerSigned(j, company, offers, 'business', undefined, { phone: '0707654321' })
    await runCustomerCron()
    // Bara en får skapa bolagets leverantörspost. Den som kom sist får nej av databasen och använder den som finns.
    expect((await unexpectedFailures(j)).filter((failure) => !failure.body.includes('electricity_suppliers_one_own_per_company_uk'))).toEqual([])
    expect(await j.stack.query('select id from public.electricity_suppliers where company_id = $1 and is_own_supplier', [company.companyId])).toHaveLength(1)
    const points = await j.stack.query<{ point: string }>('select p.ediel_metering_point_id as point from public.supplier_switch_requests r join public.metering_points p on p.id = r.metering_point_id where r.company_id = $1 order by 1', [company.companyId])
    expect(points.map((row) => row.point)).toEqual([CUSTOMERS.private.facilityId, CUSTOMERS.business.facilityId, SECOND].sort())
  }, 90_000)
})
