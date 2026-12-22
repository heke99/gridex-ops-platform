// Resan från hemsidan, samma utan och med anläggnings-ID: kunden tecknar avtal själv → avtal, bekräftelse och ångerinformation per e-post
// → personalen granskar fullmakten → nätägaren → bytet. Simuleringarna står överst i kundresan.e2e.test.ts.
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { afterResponse, form, runCustomerCron, startJourney, type Journey } from './resa'
import type { Company } from './bolag'
import { openWebsite, verifyWebsitePowerOfAttorney, website } from './hemsida'
import { GRID_DESK, gridOwnerReplies, openGridOwnerMailRoute, sendGridOwnerMail } from './natagarpost'
import { activeCompany, CUSTOMERS, sendQueuedMail, START, switches, unexpectedFailures } from './stationer'

export const journeyFromWebsite = (withFacilityId: boolean) => describe(`kundresan från hemsidan ${withFacilityId ? 'med' : 'utan'} anläggnings-ID`, () => {
  const customer = CUSTOMERS.private
  let j: Journey, company: Company
  beforeAll(async () => {
    j = await startJourney('2027-01-04T08:00:00Z');
    ({ company } = await activeCompany(j))
    await openWebsite(j)
    await openGridOwnerMailRoute(j, company)
    await j.stack.failures()
    j.mail.length = 0
  }, 400_000)
  afterAll(async () => { await j?.stack.close() })
  const tasks = () => j.stack.query<{ task_type: string; title: string; status: string; description: string }>(`select task_type, title, status, description from public.customer_operation_tasks where company_id = $1`, [company.companyId])
  // Samma händelse skrivs bara en gång i kundens historik. Databasen nekar dubbletten, och det är meningen.
  const failures = () => unexpectedFailures(j)

  it('kunden får avtalet, bekräftelsen och ångerinformationen direkt, och nätägaren får ingenting än', async () => {
    const { answer } = await website(company)(customer, { withFacilityId })
    expect(answer).toMatchObject({ status: 'accepted' })
    await runCustomerCron(); await sendQueuedMail()
    const [contract] = await j.stack.query(`select status, snapshot_hash is not null as price_sealed from public.customer_contracts where company_id = $1`, [company.companyId])
    expect(contract).toEqual({ status: 'signed', price_sealed: true })
    expect(new Set(j.mail.flatMap((mail) => mail.to))).toEqual(new Set([customer.email]))
    const subjects = j.mail.map((mail) => mail.subject).join('\n')
    for (const part of ['Vi har tagit emot din ansökan', 'Ditt avtal och dina villkor', 'Din avtalsbekräftelse', 'Information om ångerrätt']) expect(subjects).toContain(part)
    expect(await sendGridOwnerMail(j)).toEqual([])
    // F30, F33: ärendet säger på svenska vad som saknas, och bara det som verkligen saknas.
    const review = (await tasks()).find((task) => task.title === 'Granska webbansökan')
    expect(review?.description).toContain('Nätägare ej verifierad.')
    expect(review?.description).not.toMatch(/\[object|_|Avtalsvillkor|Fullmakt saknas/)
    expect(await failures()).toEqual([])
  }, 90_000)

  // F34–F36: granskningen är personalens enda steg med fullmakten. Det som väntade på den fortsätter sedan av sig självt.
  it('personalen granskar fullmakten, och ansökan går vidare till frågan om nätägare', async () => {
    await verifyWebsitePowerOfAttorney(j, company)
    await runCustomerCron()
    const [poa] = await j.stack.query(`select p.status, array(select s.scope_type from public.power_of_attorney_scopes s where s.power_of_attorney_id = p.id and s.is_active order by 1) as scopes from public.powers_of_attorney p where p.company_id = $1`, [company.companyId])
    expect(poa).toEqual({ status: 'signed', scopes: ['facility_information_lookup', 'supplier_switch'] })
    // Postnumret är bara en gissning: personalen väljer nätägare innan något skickas.
    expect((await tasks()).filter((task) => task.status === 'open').map((task) => task.task_type)).toContain(withFacilityId ? 'grid_owner_missing' : 'grid_owner_choice_required')
    expect(await sendGridOwnerMail(j)).toEqual([])
    expect(await switches(j, company)).toEqual([])
    expect(await failures()).toEqual([])
  }, 60_000)

  it(withFacilityId ? 'när nätägaren är vald skapas bytet' : 'när nätägaren är vald går begäran i väg, och svaret ger mätpunkten och bytet', async () => {
    const [site] = await j.stack.query<{ id: string; customer_id: string }>(`select id, customer_id from public.customer_sites where company_id = $1`, [company.companyId])
    await j.actAs(company.staff, company.companyId)
    const { verifyCustomerSiteGridOwnerManually } = await import('@/app/admin/customers/[id]/actions')
    await verifyCustomerSiteGridOwnerManually(form({ customer_id: site.customer_id, customer_site_id: site.id, grid_owner_id: company.gridOwnerId }))
    await afterResponse(); await runCustomerCron()
    const sent = await sendGridOwnerMail(j)
    expect(sent.map((mail) => [mail.to, mail.attachments.length])).toEqual(withFacilityId ? [] : [[[GRID_DESK], 1]])
    if (!withFacilityId) {
      expect(await gridOwnerReplies(sent[0], ['Hej,', '', `Ärende: ${sent[0].text.match(/GX-FIR-[0-9A-F]+/)![0]}`, `Anläggnings-ID: ${customer.facilityId}`, `Mätpunkts-ID: ${customer.facilityId}`, 'Nätområde: TES', 'Elområde: SE3', '', 'Mellansjö Elnät'])).toMatchObject({ ok: true })
      await afterResponse(); await runCustomerCron()
    }
    const [point] = await j.stack.query(`select id, ediel_metering_point_id, grid_owner_ediel_id, grid_area_code from public.metering_points where company_id = $1`, [company.companyId])
    expect(point).toMatchObject({ ediel_metering_point_id: customer.facilityId, grid_owner_ediel_id: '61234', grid_area_code: 'TES' })
    expect(await switches(j, company)).toMatchObject([{ pointId: point.id }])
    const [request] = await j.stack.query(`select metadata->'dispatch_blocker'->>'reason_code' as reason, requested_start_date::text from public.supplier_switch_requests where company_id = $1`, [company.companyId])
    expect(request).toEqual({ reason: 'production_not_activated', requested_start_date: START })
    // Allt som granskningen räknade upp är på plats: uppgiften stängs av sig själv.
    expect((await tasks()).find((task) => task.title === 'Granska webbansökan')?.status).toBe('done')
    expect(await failures()).toEqual([])
  }, 90_000)
})
