// Kundresan utan anläggnings-ID: registrering → signeringslänk med fullmakt → uppgifterna från nätägaren registreras
// → avtalet får sin mätpunkt → komplett byte som väntar på produktionsgodkännande. Simuleringarna står överst i kundresan.e2e.test.ts.
//  - Extra här: nätägarens svar lämnas per telefon och personalen skriver in det i kundkortets formulär (FYND F24, se nedan).
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { afterResponse, form, runCustomerCron, startJourney, type Journey } from './helpers/kundresan/resa'
import type { Company } from './helpers/kundresan/bolag'
import { registerByStaff } from './helpers/kundresan/kund'
import { activeCompany, ADDRESS, CUSTOMERS, sendQueuedMail, signByLink, START, switches, type Offers } from './helpers/kundresan/stationer'

describe('kundresan utan anläggnings-ID', () => {
  const customer = CUSTOMERS.private
  let j: Journey, company: Company, offers: Offers
  beforeAll(async () => {
    j = await startJourney('2027-01-04T08:00:00Z');
    ({ company, offers } = await activeCompany(j))
    await j.stack.failures()
    j.mail.length = 0
  }, 400_000)
  afterAll(async () => { await j?.stack.close() })
  const contracts = () => j.stack.query<Record<string, unknown>>(`select status, metering_point_id, snapshot_hash is not null as price_sealed, auto_renew_enabled from public.customer_contracts where company_id = $1`, [company.companyId])

  it('kunden signerar avtal och fullmakt via länken och får avtalet, bekräftelsen och ångerinformationen', async () => {
    const result = await registerByStaff(j, company, { ...customer.form, ...ADDRESS, email: customer.email, invoiceEmail: customer.invoiceEmail, phone: '0701234567', annualConsumptionKwh: '8000', contractOfferId: offers.private,
      contractStartDate: START, moveInDate: START, contractSigningMethod: 'send_for_signing', sales_channel: 'distance_customer_initiative', sales_withdrawal_information: 'yes' })
    expect(result, JSON.stringify(result)).toMatchObject({ status: 'success', signingLinkStatus: 'sent' })
    await afterResponse()
    expect(await signByLink(j)).toMatch(/\?signed=1$/)
    await runCustomerCron()
    await sendQueuedMail()
    expect(await contracts()).toEqual([{ status: 'signed', metering_point_id: null, price_sealed: true, auto_renew_enabled: true }])
    const subjects = j.mail.map((mail) => mail.subject).join('\n')
    for (const part of ['Signera ditt avtal', 'Ditt avtal och dina villkor', 'Din avtalsbekräftelse', 'Information om ångerrätt']) expect(subjects).toContain(part)
    expect(await j.stack.failures()).toEqual([])
  }, 60_000)

  // FYND F24: för en kund som personalen registrerar blir nätägaren aldrig "verifierad" på anläggningen, trots att personalen har valt
  // nätägare och nätområde. Begäran om anläggnings-ID skickas därför aldrig, varken av jobben eller från en skärm
  // (lib/customer-operations/requestMissingFacilityInformation.ts). Blir testet rött är felet rättat: vänd det till ett vanligt it.
  it.fails('nätägaren får en begäran om anläggnings-ID med fullmakten', async () => {
    const requests = await j.stack.query(`select id from public.grid_owner_information_requests where company_id = $1`, [company.companyId])
    expect(requests).toHaveLength(1)
  })

  it('när anläggnings-ID:t är registrerat får avtalet sin mätpunkt och bytet skapas', async () => {
    const [site] = await j.stack.query<{ id: string; customer_id: string }>(`select id, customer_id from public.customer_sites where company_id = $1`, [company.companyId])
    await j.actAs(company.staff, company.companyId)
    const { saveCustomerSiteAction, saveMeteringPointAction } = await import('@/app/admin/customers/[id]/actions')
    await saveCustomerSiteAction(form({ id: site.id, customer_id: site.customer_id, site_name: 'Hemmet', facility_id: customer.facilityId, site_type: 'consumption', status: 'active', site_flow_type: 'switch', move_in_date: START,
      grid_owner_id: company.gridOwnerId, price_area_code: 'SE3', annual_consumption_kwh: '8000', street: ADDRESS.street, postal_code: ADDRESS.postalCode, city: ADDRESS.city, country: 'SE' }))
    await saveMeteringPointAction(form({ customer_id: site.customer_id, site_id: site.id, meter_point_id: customer.facilityId, site_facility_id: customer.facilityId, status: 'active', measurement_type: 'consumption', reading_frequency: 'hourly',
      ediel_metering_method: 'Z04', grid_owner_id: company.gridOwnerId, price_area_code: 'SE3', is_settlement_relevant: 'on' }))
    await afterResponse()
    await runCustomerCron()
    const [point] = await j.stack.query<Record<string, unknown>>(`select id, ediel_metering_point_id, grid_owner_ediel_id, grid_area_code from public.metering_points where company_id = $1`, [company.companyId])
    // F25: nätområdet följer med från anläggningen. F26: uppgiften skapas med bolaget. F27: nätägaren finns kvar när anläggningen sparas.
    expect(point).toMatchObject({ ediel_metering_point_id: customer.facilityId, grid_owner_ediel_id: '61234', grid_area_code: 'TES' })
    expect(await contracts()).toMatchObject([{ status: 'signed', metering_point_id: point.id }])
    expect(await switches(j, company)).toHaveLength(1)
    expect(await j.stack.failures()).toEqual([])
  }, 60_000)

  // Här stannar resan: bytet väntar på plattformens godkännande av bolagets produktionsutskick, som ligger utanför systemet.
  // Spärren öppnas inte för hand här. Z03 till slutfaktura prövas i kundresan.e2e.test.ts.
  it('bytet är komplett och väntar bara på godkännandet för produktionsutskick', async () => {
    const [request] = await j.stack.query<{ lifecycle_block_source: string; codes: string[]; same_contract: boolean; requested_start_date: string }>(`select s.lifecycle_block_source, s.requested_start_date::text, s.contract_id = c.id and s.metering_point_id = c.metering_point_id as same_contract,
      array(select b->>'code' from jsonb_array_elements(s.metadata->'supplier_switch_blockers') b order by 1) as codes from public.supplier_switch_requests s join public.customer_contracts c on c.company_id = s.company_id where s.company_id = $1`, [company.companyId])
    expect(request).toEqual({ lifecycle_block_source: 'production_send_locked', same_contract: true, requested_start_date: START,
      codes: ['production_route_profile_not_ready', 'production_send_locked', 'receiver_certificate_missing', 'route_not_send_ready', 'security_policy_not_approved'] })
  })
})
