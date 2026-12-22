// Kundresan utan anläggnings-ID: registrering → signeringslänk med fullmakt → uppgifterna från nätägaren registreras
// → avtalet får sin mätpunkt → komplett byte som väntar på produktionsgodkännande. Simuleringarna står överst i kundresan.e2e.test.ts.
//  - Extra här: brevlådans IMAP-server, nätägarens DKIM-nyckel och nätägarens handläggare (helpers/kundresan/natagarpost.ts).
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { afterResponse, runCustomerCron, startJourney, type Journey } from './helpers/kundresan/resa'
import type { Company } from './helpers/kundresan/bolag'
import { gridOwnerReplies, openGridOwnerMailRoute, sendGridOwnerMail, GRID_DESK } from './helpers/kundresan/natagarpost'
import { registerByStaff } from './helpers/kundresan/kund'
import { activeCompany, ADDRESS, CUSTOMERS, sendQueuedMail, signByLink, START, switches, type Offers } from './helpers/kundresan/stationer'

describe('kundresan utan anläggnings-ID', () => {
  const customer = CUSTOMERS.private
  let j: Journey, company: Company, offers: Offers
  beforeAll(async () => {
    j = await startJourney('2027-01-04T08:00:00Z');
    ({ company, offers } = await activeCompany(j))
    await openGridOwnerMailRoute(j, company)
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

  // F24: personalens val av nätägare räcker. Begäran går i väg när kunden har signerat, utan att någon trycker på något.
  it('nätägaren får en begäran om anläggnings-ID med fullmakten', async () => {
    const [chosen] = await j.stack.query<Record<string, unknown>>(`select r.verified_by, r.source_claims->>'source' as source, r.resolved_at is not null as dated, s.grid_owner_id, s.grid_area_code, s.price_area_code
      from public.customer_sites s join public.customer_site_resolution r on r.id = s.resolution_id where s.company_id = $1`, [company.companyId])
    expect(chosen).toEqual({ verified_by: company.staff, source: 'admin_customer_intake', dated: true, grid_owner_id: company.gridOwnerId, grid_area_code: 'TES', price_area_code: 'SE3' })
    const [request, ...more] = await sendGridOwnerMail(j)
    expect(more).toEqual([])
    expect(request.to).toEqual([GRID_DESK])
    expect(request.text).toContain('GX-FIR-')
    expect(request.attachments.map((file) => file.filename)).toEqual([expect.stringMatching(/^fullmakt-.*\.pdf$/)])
    expect(await j.stack.query(`select status from public.grid_owner_information_requests where company_id = $1`, [company.companyId])).toEqual([{ status: 'waiting_manual_response' }])
    expect(await j.stack.failures()).toEqual([])
  }, 60_000)

  it('när nätägaren svarar med anläggnings-ID:t får avtalet sin mätpunkt och bytet skapas', async () => {
    const request = j.mail.find((mail) => mail.to.includes(GRID_DESK))!
    const result = await gridOwnerReplies(request, ['Hej,', '', `Ärende: ${request.text.match(/GX-FIR-[0-9A-F]+/)![0]}`, `Anläggnings-ID: ${customer.facilityId}`, `Mätpunkts-ID: ${customer.facilityId}`, 'Nätområde: TES', 'Elområde: SE3', '', 'Mellansjö Elnät'])
    expect(result, JSON.stringify(result)).toMatchObject({ ok: true })
    await afterResponse()
    await runCustomerCron()
    const [point] = await j.stack.query<Record<string, unknown>>(`select id, ediel_metering_point_id, grid_owner_ediel_id, grid_area_code from public.metering_points where company_id = $1`, [company.companyId])
    expect(point).toMatchObject({ ediel_metering_point_id: customer.facilityId, grid_owner_ediel_id: '61234', grid_area_code: 'TES' })
    expect(await contracts()).toMatchObject([{ status: 'signed', metering_point_id: point.id }])
    expect(await switches(j, company)).toHaveLength(1)
    expect(await j.stack.failures()).toEqual([])
  }, 60_000)

  // Här stannar resan: bytet väntar på plattformens godkännande av bolagets produktionsutskick, som ligger utanför systemet.
  // Spärren öppnas inte för hand här. Z03 till slutfaktura prövas i kundresan.e2e.test.ts.
  it('bytet är komplett och väntar bara på godkännandet för produktionsutskick', async () => {
    const [request] = await j.stack.query<{ reason: string; codes: string[]; same_contract: boolean; requested_start_date: string; checked_again: boolean }>(`select s.metadata->'dispatch_blocker'->>'reason_code' as reason, s.requested_start_date::text, s.contract_id = c.id and s.metering_point_id = c.metering_point_id as same_contract,
      exists(select 1 from public.gridex_list_held_supplier_switches_v1(20, now() + interval '1 day') h where h.request_id = s.id) as checked_again,
      array(select distinct b->>'code' from jsonb_array_elements(s.metadata->'dispatch_blocker'->'blockers') b order by 1) as codes from public.supplier_switch_requests s join public.customer_contracts c on c.company_id = s.company_id where s.company_id = $1`, [company.companyId])
    // checked_again: systemets återkommande kontroll tar bytet vidare av sig själv när godkännandet finns.
    expect(request).toEqual({ reason: 'production_send_locked', same_contract: true, requested_start_date: START, checked_again: true,
      codes: ['production_route_profile_not_ready', 'production_send_locked', 'receiver_certificate_missing', 'route_not_send_ready', 'security_policy_not_approved'] })
  })
})
