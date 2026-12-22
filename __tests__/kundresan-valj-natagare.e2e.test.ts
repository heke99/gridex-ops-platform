// Kundresan när nätägaren är oklar: personalen registrerar kunden utan anläggnings-ID och utan nätägare. Ingen uppgift om kunden
// lämnar systemet förrän någon har valt nätägaren på kundkortet; då går begäran i väg av sig själv.
// Simuleringarna står överst i kundresan.e2e.test.ts. Extra här:
//  - Brevlådan mot nätägaren (helpers/kundresan/natagarpost.ts).
//  - En osäker nätägare från en äldre adressökning skrivs direkt på anläggningen: adresstjänsten ligger utanför systemet.
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { afterResponse, form, runCustomerCron, startJourney, type Journey } from './helpers/kundresan/resa'
import type { Company } from './helpers/kundresan/bolag'
import { GRID_DESK, openGridOwnerMailRoute, sendGridOwnerMail } from './helpers/kundresan/natagarpost'
import { pdf, registerByStaff } from './helpers/kundresan/kund'
import { activeCompany, ADDRESS, CUSTOMERS, START, type Offers, unexpectedFailures } from './helpers/kundresan/stationer'

describe('kundresan när nätägaren är oklar', () => {
  let j: Journey, company: Company, offers: Offers, site: { id: string; customer_id: string }
  beforeAll(async () => {
    j = await startJourney('2027-01-04T08:00:00Z');
    ({ company, offers } = await activeCompany(j))
    await openGridOwnerMailRoute(j, company)
    await j.stack.failures()
  }, 400_000)
  afterAll(async () => { await j?.stack.close() })
  const choiceTasks = () => j.stack.query<{ title: string; status: string }>(`select title, status from public.customer_operation_tasks where company_id = $1 and task_type = 'grid_owner_choice_required'`, [company.companyId])
  const requests = () => j.stack.query(`select id from public.manual_email_outbox where company_id = $1`, [company.companyId])

  it('en kund utan känd nätägare ger ett ärende med valet och inget utskick', async () => {
    const customer = CUSTOMERS.private
    const result = await registerByStaff(j, company, { ...customer.form, ...ADDRESS, gridOwnerId: null, gridAreaCode: null, email: customer.email, invoiceEmail: customer.invoiceEmail, phone: '0701234567', annualConsumptionKwh: '8000',
      contractOfferId: offers.private, contractStartDate: START, moveInDate: START, contractSigningMethod: 'uploaded_signed', contractSignedDate: '2027-01-04', sales_channel: 'distance_customer_initiative', sales_withdrawal_information: 'yes',
      signedAgreementFile: pdf('Signerat avtal'), signedPowerOfAttorneyFile: pdf('Signerad fullmakt'), signedPowerOfAttorneyCoverage: 'supplier_switch', signedPowerOfAttorneySignerName: customer.name, signedPowerOfAttorneySignedDate: '2027-01-04' })
    expect(result, JSON.stringify(result)).toMatchObject({ status: 'success' })
    await afterResponse(); await runCustomerCron();
    [site] = await j.stack.query<typeof site>(`select id, customer_id from public.customer_sites where company_id = $1 and grid_owner_id is null`, [company.companyId])
    expect(await choiceTasks()).toEqual([{ title: 'Välj nätägare för anläggningen', status: 'open' }])
    expect(await requests()).toEqual([])
  }, 60_000)

  it('en osäker nätägare som systemet har gissat får aldrig kundens uppgifter', async () => {
    await j.stack.query(`update public.customer_sites set grid_owner_id = $2, resolution_status = 'address_resolved' where id = $1`, [site.id, company.gridOwnerId])
    const { requestMissingFacilityInformation } = await import('@/lib/customer-operations/requestMissingFacilityInformation')
    const result = await requestMissingFacilityInformation({ companyId: company.companyId, customerId: site.customer_id, siteId: site.id, actorUserId: company.staff, source: 'manual' } as never)
    expect(result.status).toBe('needs_review')
    // Automationen läser om samma uppgift, först utan sparad uppslagning och sedan med en osäker. Den blir inte verifierad av det.
    const { resolveCustomerSiteGridOwner, enqueueCustomerDataRequestAutomation } = await import('@/lib/customer-operations/automation')
    const scope = { companyId: company.companyId, customerId: site.customer_id, siteId: site.id, actorUserId: company.staff }
    for (const lookedUp of [false, true]) {
      if (lookedUp) await j.stack.query(`with r as (insert into public.customer_site_resolution(company_id, customer_id, customer_site_id, grid_owner_id, grid_area_code, price_area, resolution_status, confidence, price_area_assurance_status)
        values ($1, $2, $3, $4, 'TES', 'SE3', 'address_resolved', 0.5, 'unresolved') returning id) update public.customer_sites s set resolution_id = r.id, resolution_status = 'address_resolved' from r where s.id = $3`, [company.companyId, site.customer_id, site.id, company.gridOwnerId])
      expect((await j.stack.query(`select grid_owner_id from public.customer_sites where id = $1`, [site.id]))[0]).toEqual({ grid_owner_id: company.gridOwnerId })
      await resolveCustomerSiteGridOwner(scope)
      await enqueueCustomerDataRequestAutomation(scope)
      await afterResponse(); await runCustomerCron()
      const [state] = await j.stack.query<{ resolution_status: string }>(`select resolution_status from public.customer_sites where id = $1`, [site.id])
      expect(state.resolution_status, `sparad uppslagning: ${lookedUp}`).toBe('address_resolved')
    }
    expect(await sendGridOwnerMail(j)).toEqual([])
    expect(await requests()).toEqual([])
    expect(await choiceTasks()).toHaveLength(1)
  }, 60_000)

  it('valet sparas bara i rätt bolag, av en person och med nätägarens eget nätområde', async () => {
    const { supabaseService } = await import('@/lib/supabase/service')
    const choose = async (values: Record<string, unknown>) => {
      const { data, error } = await supabaseService.rpc('gridex_confirm_site_grid_owner_v1' as never, { p_company_id: company.companyId, p_customer_id: site.customer_id, p_site_id: site.id, p_grid_owner_id: company.gridOwnerId,
        p_grid_area_code: null, p_price_area: null, p_actor_user_id: company.staff, p_source: 'customer_card', ...values } as never)
      return error ? (error as { message: string }).message : (data as { code?: string }).code ?? 'sparat'
    }
    const [other] = await j.stack.query<{ id: string }>(`with o as (insert into public.platform_grid_owners(name, ediel_id) values ('Annan Elnät AB', '69999') returning id)
      insert into public.platform_grid_areas(grid_area_code, grid_area_name, grid_owner_id, grid_owner_name, price_area) select 'ANN', 'Annan', id, 'Annan Elnät AB', 'SE3' from o returning id`)
    expect(other.id).toBeTruthy()
    expect(await choose({ p_company_id: '00000000-0000-4000-8000-000000000001' })).toBe('customer_site_not_found_or_wrong_tenant')
    expect(await choose({ p_actor_user_id: null })).toBe('grid_owner_choice_person_required')
    expect(await choose({ p_grid_owner_id: '00000000-0000-4000-8000-000000000002' })).toBe('grid_owner_not_available')
    expect(await choose({ p_grid_area_code: 'ANN' })).toBe('grid_area_has_another_owner')
    expect(await choose({ p_grid_area_code: 'XXX' })).toBe('grid_area_unknown')
    expect(await choose({ p_grid_area_code: 'TES', p_price_area: 'SE4' })).toBe('price_area_conflict')
    const rights = await j.stack.query(`select p.proname as name, has_function_privilege('anon', p.oid, 'execute') as anon, has_function_privilege('authenticated', p.oid, 'execute') as staff,
      has_function_privilege('service_role', p.oid, 'execute') as server from pg_proc p where p.proname in ('gridex_confirm_site_grid_owner_v1', 'gridex_site_grid_owner_chosen_by_staff_v1') order by 1`)
    // Bara servern sparar ett val. Utskicksspärren körs med personalens rättigheter och får läsa valet genom radskyddet.
    expect(rights).toEqual([
      { name: 'gridex_confirm_site_grid_owner_v1', anon: false, staff: false, server: true },
      { name: 'gridex_site_grid_owner_chosen_by_staff_v1', anon: false, staff: true, server: true },
    ])
    expect(await choiceTasks()).toMatchObject([{ status: 'open' }])
  }, 60_000)

  it('när personalen väljer nätägare på kundkortet går begäran i väg med fullmakten', async () => {
    await j.stack.failures()
    await j.actAs(company.staff, company.companyId)
    const { verifyCustomerSiteGridOwnerManually } = await import('@/app/admin/customers/[id]/actions')
    await verifyCustomerSiteGridOwnerManually(form({ customer_id: site.customer_id, customer_site_id: site.id, grid_owner_id: company.gridOwnerId }))
    await afterResponse(); await runCustomerCron()
    expect(await choiceTasks()).toEqual([{ title: 'Välj nätägare för anläggningen', status: 'done' }])
    const [chosen] = await j.stack.query(`select r.verified_by, r.source_claims->>'source' as source, s.grid_area_code, s.price_area_code from public.customer_sites s join public.customer_site_resolution r on r.id = s.resolution_id where s.id = $1`, [site.id])
    expect(chosen).toEqual({ verified_by: company.staff, source: 'customer_card', grid_area_code: 'TES', price_area_code: 'SE3' })
    const sent = await sendGridOwnerMail(j)
    expect(sent.map((mail) => [mail.to, mail.attachments.length])).toEqual([[[GRID_DESK], 1]])
    expect(await unexpectedFailures(j)).toEqual([])
  }, 60_000)
})
