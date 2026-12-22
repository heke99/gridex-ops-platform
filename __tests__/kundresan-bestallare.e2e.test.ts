import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { afterResponse, form, runCustomerCron, startJourney, type Journey } from './helpers/kundresan/resa'
import { employ, type Company } from './helpers/kundresan/bolag'
import { registerByStaff } from './helpers/kundresan/kund'
import { activeCompany, ADDRESS, CUSTOMERS, registerSigned, signByLink, START, type Offers } from './helpers/kundresan/stationer'

// Riggens bolag är inte aktiverat för skarp Ediel. När spärren öppnas får de hållna bytena prövas om.
const gate = vi.hoisted(() => ({ open: false }))
type Port = (input: never) => Promise<Record<string, unknown>>
vi.mock('@/lib/operations/switchEnvironment', async (original) => { const real = await original<Record<string, Port>>(); return { ...real, resolveSwitchEnvironment: async (input: never) => gate.open ? { ok: true, environment: 'test' } : real.resolveSwitchEnvironment(input) } })
vi.mock('@/lib/customer-operations/customerProcessRouteReadiness', async (original) => { const real = await original<Record<string, Port>>(); return { ...real, evaluateCustomerProcessRouteReadiness: async (input: never) => ({ ...await real.evaluateCustomerProcessRouteReadiness(input), ...(gate.open ? { ready: true, blockers: [] } : {}) }) } })
vi.mock('@/lib/operations/switchSignedSources', async (original) => { const real = await original<Record<string, Port>>(); return { ...real, missingSwitchSignedSources: async (input: never) => gate.open ? [] : real.missingSwitchSignedSources(input) } })

const TEXT = 'Den som beställde bytet har inte längre behörighet. Öppna kunden och starta bytet.'
type Job = { status: string; created_by: string | null; last_error: string | null; reason: string | null }

/** Ägarbeslut 2026-12-22: ett byte går bara vidare så länge den som beställde det får beställa byten i bolaget. */
describe('den som beställde bytet har inte längre behörighet', () => {
  let j: Journey, company: Company, offers: Offers
  beforeAll(async () => {
    j = await startJourney('2027-01-04T08:00:00Z')
    ;({ company, offers } = await activeCompany(j))
  }, 400_000)
  afterAll(async () => { await j?.stack.close() })
  beforeEach(() => { gate.open = false })

  const jobs = (customerId: string) => j.stack.query<Job>(`select status, created_by, last_error, result->>'reason_code' as reason from public.customer_operation_jobs where customer_id = $1 and job_type = 'start_supplier_switch' order by created_at`, [customerId])
  const tasks = (customerId: string) => j.stack.query(`select company_id, status, description from public.customer_operation_tasks where customer_id = $1 and task_type = 'switch_orderer_review' order by created_at`, [customerId])
  const leaves = async (person: string) => {
    await j.stack.query(`update public.user_roles set is_active = false, status = 'removed_from_company' where user_id = $1`, [person])
    await j.stack.query(`update public.company_memberships set is_active = false, status = 'revoked' where user_id = $1`, [person])
  }
  const cron = async (time: string) => { await j.stack.setClock(time); await runCustomerCron() }
  const siteOf = async (customerId: string) => (await j.stack.query<{ id: string }>('select id from public.customer_sites where customer_id = $1', [customerId]))[0].id
  /** Knappen Starta leverantörsbyte på kundkortet. */
  const startFromCard = async (person: string, customerId: string) => {
    await j.actAs(person, company.companyId)
    const { requestSupplierSwitchAutomationAction } = await import('@/app/admin/customers/[id]/actions')
    const answer = await requestSupplierSwitchAutomationAction({} as never, form({ customer_id: customerId, site_id: await siteOf(customerId) }))
    await afterResponse()
    return answer
  }
  const open = { company_id: expect.any(String), status: 'open', description: TEXT }

  it('säljaren slutar innan kunden signerar: en uppgift, som stängs när en behörig startar bytet', async () => {
    const seller = await employ(j, company.companyId, 's1@kundresan.example', 'Säljare ett', 'sales_manager')
    const { createdCustomerId: customerId } = await registerByStaff(j, { ...company, seller }, { ...CUSTOMERS.private.form, personalNumber: '197001011118', ...ADDRESS, street: 'Väg 4', email: 'n@kund.example', invoiceEmail: 'n@kund.example', phone: '0701230000',
      facilityId: '735999100000000010', meterPointId: '735999100000000010', annualConsumptionKwh: '8000', contractOfferId: offers.private, contractStartDate: START, moveInDate: START, contractSigningMethod: 'send_for_signing', sales_channel: 'distance_customer_initiative', sales_withdrawal_information: 'yes' }) as unknown as { createdCustomerId: string }
    await afterResponse()
    await leaves(seller)
    await signByLink(j)
    for (const time of ['2027-01-04T09:00:00Z', '2027-01-04T12:00:00Z', '2027-01-04T18:00:00Z', '2027-01-05T01:00:00Z']) await cron(time)
    expect(await jobs(customerId)).toEqual([{ status: 'needs_review', created_by: seller, last_error: null, reason: 'switch_orderer_not_authorized' }])
    expect(await tasks(customerId)).toEqual([{ ...open, company_id: company.companyId }])

    expect(await startFromCard(company.staff, customerId)).toMatchObject({ ok: true, status: 'started' })
    await cron('2027-01-05T02:00:00Z')
    expect((await jobs(customerId)).at(-1)).toMatchObject({ created_by: company.staff, reason: 'production_not_activated' })
    expect(await tasks(customerId)).toEqual([{ ...open, company_id: company.companyId, status: 'done' }])
  }, 300_000)

  it('säljaren slutar medan bytet hålls: omprövningen startar inget åt automationskontot', async () => {
    const seller = await employ(j, company.companyId, 's2@kundresan.example', 'Säljare två', 'sales_manager')
    const { createdCustomerId: customerId } = await registerSigned(j, { ...company, seller }, offers, 'business') as unknown as { createdCustomerId: string }
    await cron('2027-01-05T03:00:00Z')
    const held = await jobs(customerId)
    expect(held).toMatchObject([{ status: 'blocked', created_by: seller }])
    await leaves(seller)
    gate.open = true
    for (const time of ['2027-01-05T12:00:00Z', '2027-01-05T20:00:00Z']) await cron(time)
    expect(await jobs(customerId)).toEqual(held)
    expect(await tasks(customerId)).toEqual([open])

    // Den nya beställaren gäller sedan även vid nästa omprövning.
    await startFromCard(company.staff, customerId)
    await cron('2027-01-05T21:00:00Z')
    expect(await tasks(customerId)).toEqual([{ ...open, status: 'done' }])
    await cron('2027-01-06T06:00:00Z')
    const after = await jobs(customerId)
    expect(after.length).toBeGreaterThan(2)
    expect(new Set(after.slice(1).map((job) => job.created_by))).toEqual(new Set([company.staff]))
    expect(await tasks(customerId)).toEqual([{ ...open, status: 'done' }])
    gate.open = false
  }, 300_000)

  it('en person utan rätt att starta byten sparar anläggningen: bytet går inte vidare, inte heller vid omprövning', async () => {
    const limited = await employ(j, company.companyId, 'k3@kundresan.example', 'Utan byten', 'operations_agent')
    await j.stack.query(`insert into public.user_permissions(user_id, company_id, permission_id, effect, status, is_active) select $1, $2, id, 'deny', 'active', true from public.permissions where key = 'switching.write'`, [limited, company.companyId])
    const { createdCustomerId: customerId } = await registerSigned(j, company, offers, 'private', START, { facilityId: null, meterPointId: null, phone: '0709998877', firstName: 'Kristina', lastName: 'Provberg', personalNumber: '198112189876', email: 'kp@kund.example', invoiceEmail: 'kp@kund.example', street: 'Provgatan 77', signedPowerOfAttorneySignerName: 'Kristina Provberg' }) as unknown as { createdCustomerId: string }
    await cron('2027-01-06T07:00:00Z')
    await j.actAs(limited, company.companyId)
    const { saveCustomerSiteAction } = await import('@/app/admin/customers/[id]/actions')
    await saveCustomerSiteAction(form({ customer_id: customerId, id: await siteOf(customerId), site_flow_type: 'switch', site_name: 'Hem', site_type: 'consumption', status: 'draft', facility_id: '735999123456789018', street: 'Provgatan 77', postal_code: ADDRESS.postalCode, city: ADDRESS.city, country: 'SE', annual_consumption_kwh: '8000' }))
    await afterResponse()
    const saved = await jobs(customerId)
    expect(await j.stack.query(`select metadata->>'ordered_by' as person from public.supplier_switch_requests where customer_id = $1`, [customerId])).toEqual([{ person: limited }])
    gate.open = true
    for (const time of ['2027-01-06T08:00:00Z', '2027-01-06T18:00:00Z', '2027-01-07T04:00:00Z']) await cron(time)
    gate.open = false
    // Varken automationskontot eller säljaren får stå för bytet i hens ställe.
    const all = await jobs(customerId)
    expect(all.map((job) => job.created_by)).toEqual(saved.map((job) => job.created_by))
    expect(all.some((job) => job.created_by === process.env.GRIDEX_AUTOMATION_USER_ID)).toBe(false)
    expect(await tasks(customerId)).toEqual([open])
    expect(await j.stack.query(`select id from public.ediel_messages where company_id = $1 and message_code like 'Z03%'`, [company.companyId])).toEqual([])
  }, 300_000)

  it('en ansökan utan personal som beställare fortsätter av sig själv som förut', async () => {
    const { createdCustomerId: customerId } = await registerSigned(j, company, offers, 'private', START, { facilityId: '735123456789000167', meterPointId: '735123456789000167', phone: '0709998866', firstName: 'Wilma', lastName: 'Webbsson', personalNumber: '198103122225', email: 'w@kund.example', invoiceEmail: 'w@kund.example', street: 'Webbvägen 5', signedPowerOfAttorneySignerName: 'Wilma Webbsson' }) as unknown as { createdCustomerId: string }
    // Som kundens egen ansökan på hemsidan: ingen i personalen står på jobbet eller bytet.
    await j.stack.query(`update public.customer_operation_jobs set created_by = null where customer_id = $1`, [customerId])
    await cron('2027-01-07T05:00:00Z')
    expect(await jobs(customerId)).toMatchObject([{ status: 'blocked', created_by: null }])
    gate.open = true
    await cron('2027-01-07T13:00:00Z')
    gate.open = false
    const all = await jobs(customerId)
    expect(all).toHaveLength(2)
    expect(all[1]).toMatchObject({ created_by: process.env.GRIDEX_AUTOMATION_USER_ID, last_error: null })
    expect(all[1].reason).not.toBe('switch_orderer_not_authorized')
    expect(await tasks(customerId)).toEqual([])
  }, 300_000)

  it('ett byte som lagts in för hand av en behörig stänger uppgiften; högst en öppen uppgift per anläggning', async () => {
    const [{ customer_id: customerId, site_id: siteId }] = await j.stack.query<{ customer_id: string; site_id: string }>(`select customer_id, site_id from public.customer_operation_tasks where task_type = 'switch_orderer_review' and status = 'open'`)
    const again = `insert into public.customer_operation_tasks(company_id, customer_id, site_id, task_type, title) values ($1, $2, $3, 'switch_orderer_review', 'x')`
    await expect(j.stack.query(again, [company.companyId, customerId, siteId])).rejects.toThrow(/switch_orderer_open_uidx/)
    await j.stack.query(`update public.supplier_switch_requests set status = 'cancelled_before_start' where site_id = $1`, [siteId])
    await j.stack.query(`insert into public.supplier_switch_requests(company_id, customer_id, site_id, metering_point_id, incoming_supplier_name, request_type, status, requested_start_date, created_by, customer_contract_id)
      select $1, $2, $3, id, 'Bolag A', 'switch', 'queued', '2027-03-01', $4, (select id from public.customer_contracts where site_id = $3 limit 1) from public.metering_points where site_id = $3 limit 1`, [company.companyId, customerId, siteId, company.staff])
    expect(await tasks(customerId)).toEqual([{ ...open, status: 'done' }])
  })
})
