// 21.3. Normal användning av tre uppdragsbolag på ombudets gemensamma transport.
import { randomUUID } from 'node:crypto'
import { NextRequest } from 'next/server'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import { applyForwardMigration } from './helpers/forwardMigration'
import { meterValueWithinSupply, readCustomerSupplyWindows } from '@/lib/customer-portal/consumptionAccess'
import { agentChain, principals } from './helpers/agentSupplyChain'
import { createNativeRestStack } from './helpers/nativeRestStack'
import { gridex, NETWORK, smtpEnvironment } from './helpers/supplyReceptionStack'
import { saveAreasAction } from '@/app/admin/ediel/ny-elhandlare/area-actions'
import { saveContact } from '@/app/admin/ediel/kontaktprofil/actions'
import { saveOperationsContact } from '@/components/admin/companies/saveOperationsContact'
import { registerReview } from '@/app/admin/ediel/transportkontroller/actions'
import { reviewRpc } from '@/lib/ediel/reviews/ruleReviewStore'
import { registerCompanyBrpAction, reviewCompanyBrpAction } from '@/app/admin/ediel/signed-brp-declarations/actions'
import { GET as downloadSource } from '@/app/api/ediel/company-brp/[registrationId]/original/route'
import { listCompanyBrp } from '@/lib/ediel/production/brpRegister'
import { getCustomerPortalContext, listPortalContracts, listPortalMeteringPoints, listPortalMeteringValues, listPortalSites } from '@/lib/customer-portal/db'
import { listBillingUnderlaysByCustomerId, listMeteringValuesByCustomerId } from '@/lib/cis/db-data'

const delivery = vi.hoisted(() => vi.fn(async () => { throw new Error('external_delivery_forbidden') }))
vi.mock('nodemailer', () => ({ default: { createTransport: () => ({ sendMail: delivery }) } }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/platform/schemaReadiness', () => ({ assertPlatformSchemaReady: async () => undefined }))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('next/headers', () => ({ cookies: async () => stack.cookieStore, headers: async () => new Headers() }))

const stack = createNativeRestStack()
const chain = agentChain(stack, { start: '2026-11-30', end: '2026-12-02' })
const companies = principals.filter(c => c.id !== gridex.id).map(c => ({ ...c, reviewer: randomUUID() }))

const registrar = randomUUID()
const formFor = (values: Record<string, string>) => {
  const form = new FormData()
  for (const [k, v] of Object.entries(values)) form.set(k, v)
  return form
}
const redirectTo = (path: string) => ({ digest: expect.stringContaining(path) })

beforeAll(async () => {
  for (const [k, v] of Object.entries(smtpEnvironment)) vi.stubEnv(k, v)
  await chain.start()
  await applyForwardMigration(stack.db(), '20270120603000_portal_z05lk_verified_supply_end')
  for (const file of ['20270120679285_correction_full_credit', '20270120679400_correction_task_on_finalized_underlay', '20270120680000_estimated_consumption_billing', '20270120680001_contract_notice_days']) await applyForwardMigration(stack.db(), file)
  expect(companies).toHaveLength(3)
  const db = stack.db()
  // Separat plattformsanvändare för uppstartsformulären.
  await db.query("insert into auth.users(id,email,email_confirmed_at) values ($1,'start@example.invalid',now())", [registrar])
  await db.query("insert into user_profiles(id,user_status) values ($1,'active')", [registrar])
  await db.query("insert into admin_users(user_id,role,is_active) values ($1,'super_admin',true)", [registrar])
  // Bolagsadministratören behöver också sin ordinarie personalroll för gränssnittet.
  const roleId = randomUUID()
  await db.query("insert into roles(id,key,name,scope) values ($1,'company_admin','Bolagsadministratör','company')", [roleId])
  await db.query(`insert into role_permissions(role_id,role_key,permission_id,permission_key)
    select $1,'company_admin',id,key from permissions where key in (
      'communication.read','communication.write','customers.read','customers.write','contracts.read','contracts.write')`, [roleId])
  for (const c of companies) {
    await db.query("insert into user_roles(company_id,user_id,role,role_id) values ($1,$2,'company_admin',$3)", [c.id, c.actor, roleId])
  }
  // Ett eget granskarpar i varje bolag.
  const reviewerRole = randomUUID()
  await db.query("insert into roles(id,key,name,scope) values ($1,'brp_reviewer','Provgranskare','company')", [reviewerRole])
  await db.exec("insert into permissions(key,name,is_active) values ('ediel.source.review','Granska underlag',true) on conflict do nothing")
  await db.query(`insert into role_permissions(role_id,role_key,permission_id,permission_key)
    select $1,'brp_reviewer',id,key from permissions where key in (
      'communication.read','communication.write','customers.read','customers.write','contracts.read','contracts.write','ediel.source.review')`, [reviewerRole])
  for (const c of companies) {
    await db.query("insert into auth.users(id,email,email_confirmed_at) values ($1,$2,now())", [c.reviewer, 'granskare-' + c.ediel + '@example.invalid'])
    await db.query("insert into user_profiles(id,user_status) values ($1,'active')", [c.reviewer])
    await db.query(`insert into company_memberships(company_id,user_id,membership_role,status,is_active,accepted_at)
      values ($1,$2,'admin','active',true,now())`, [c.id, c.reviewer])
    await db.query("insert into user_roles(company_id,user_id,role,role_id) values ($1,$2,'brp_reviewer',$3)", [c.id, c.reviewer, reviewerRole])
  }
  // Samma nätägare men bolagen har valt var sin balansansvarig.
  for (const [ediel, role] of [[NETWORK, 'grid_owner'], ...companies.map(c => [c.brp, 'balance_responsible'])]) {
    const actor = randomUUID()
    await db.query("insert into platform_market_actors(id,name,status,match_status) values ($1,$2,'active','verified')", [actor, 'Prov ' + ediel])
    await db.query("insert into platform_actor_identifiers(actor_id,identifier_type,identifier_value,is_verified) values ($1,'EdielId',$2,true)", [actor, ediel])
    await db.query('insert into platform_actor_roles(actor_id,actor_role,is_active) values ($1,$2,true)', [actor, role])
  }
}, 300000)
afterAll(async () => {
  await stack.stop()
  vi.unstubAllEnvs()
  expect(delivery).not.toHaveBeenCalled()
  expect(stack.unsupported).toEqual([])
})

it('visar mätserie, underlag och kundportal för tre bolag över flytt och månadsskifte', async () => {
  const accounts = []
  for (const c of companies) {
    stack.signIn(c.actor, c.id)
    const profile = await stack.db().query('select sender_ediel_id, mailbox from ediel_route_profiles where company_id=$1 and id=$2', [c.id, c.profile])
    expect(profile.rows).toEqual([{ sender_ediel_id: gridex.ediel, mailbox: smtpEnvironment.EDIEL_SMTP_FROM }])
    const account = await chain.switchIn(c)
    const period = await chain.activate(account)
    await chain.readings(account, '2026-11-30')
    await chain.invoice(account, '2026-11', period, 24)
    const owner = randomUUID()
    await stack.db().query('insert into auth.users(id,email,email_confirmed_at) values ($1,$2,now())', [owner, 'kund-' + c.ediel + '@example.invalid'])
    await stack.db().query(`insert into customer_portal_accounts(company_id,user_id,customer_id,match_method,status,is_active,role)
      values ($1,$2,$3,'manual','active',true,'owner')`, [c.id, owner, account.customer])
    accounts.push({ account, period, owner })
  }
  for (const { account: { c, customer, pointId } } of accounts) {
    stack.signIn(c.actor, c.id)
    const values = await listMeteringValuesByCustomerId(customer, { companyId: c.id })
    expect(values).toHaveLength(24)
    for (const value of values) {
      expect(value).toMatchObject({ company_id: c.id, customer_id: customer, metering_point_id: pointId, value_kwh: c.n })
    }
    const underlays = await listBillingUnderlaysByCustomerId(customer, { companyId: c.id })
    expect(underlays).toMatchObject([{ company_id: c.id, customer_id: customer, total_kwh: 24 * c.n, underlay_month: 11, underlay_year: 2026 }])
  }
  for (const { account, period } of accounts) {
    stack.signIn(account.c.actor, account.c.id)
    await chain.planMove(account, '2026-12-01')
    await chain.readings(account, '2026-12-01')
    await chain.invoice(account, '2026-12', period, 24)
  }
  for (const { account: { c, customer, site, contract, pointId }, owner } of accounts) {
    stack.signIn(owner)
    const context = await getCustomerPortalContext()
    expect(context).toMatchObject({ companyId: c.id, customerIds: [customer] })
    const sites = await listPortalSites(context)
    expect(sites).toMatchObject([{ id: site, customer_id: customer }])
    expect(await listPortalMeteringPoints(context, sites)).toMatchObject([{ id: pointId, company_id: c.id, customer_id: customer }])
    expect(await listPortalContracts(context, sites[0])).toMatchObject([{ id: contract, company_id: c.id, customer_id: customer }])
    const values = await listPortalMeteringValues(context)
    expect(values).toHaveLength(48)
    expect(values.reduce((sum, value) => sum + Number(value.value_kwh), 0)).toBe(48 * c.n)
  }
  for (const { account, period, owner } of accounts) {
    const { c, customer } = account
    stack.signIn(c.actor, c.id)
    await chain.moveOut(account, period)
    const result = await stack.db().query(`select p.status,p.end_date,p.actual_end_date,p.market_end_at,m.message_code,
      t.source_objects->0->>'reason' reason,
      (select count(*)::int from gridex_portal_verified_supply_ends_v1(p.company_id,p.customer_id,array[p.id])) as verified
      from customer_supply_periods p
      join ediel_messages m on m.company_id=p.company_id and p.source_end_message_id=m.id
      left join gridex_received_sources.supply_source_transitions t on t.company_id=p.company_id and t.source_message_id=m.id
      where p.company_id=$1 and p.customer_id=$2 and p.id=$3`, [c.id, customer, period])
    expect(result.rows).toMatchObject([{ status: 'ended', message_code: 'Z05', reason: 'Z23', verified: 1 }])
    stack.signIn(owner)
    const values = await listPortalMeteringValues(await getCustomerPortalContext())
    expect(values, c.key).toHaveLength(48)
    expect(values.reduce((sum, value) => sum + Number(value.value_kwh), 0)).toBe(48 * c.n)
    const scope = { companyId: c.id, customerId: customer }
    const windows = await readCustomerSupplyWindows(scope)
    expect(windows).toMatchObject([{ to: '2026-12-01T23:00:00.000Z' }])
    const interval = { company_id: c.id, customer_id: customer, metering_point_id: account.pointId }
    const end = '2026-12-01T23:00:00Z'
    expect(meterValueWithinSupply(scope, { ...interval, period_start: '2026-12-01T22:00:00Z', period_end: end }, windows)).toBe(true)
    expect(meterValueWithinSupply(scope, { ...interval, period_start: end, period_end: '2026-12-02T00:00:00Z' }, windows)).toBe(false)
    const totals = await stack.db().transaction(async tx => {
      await tx.exec('set transaction read only')
      await tx.exec('set local role service_role')
      const delivery = await tx.query(`select contract_id,period_id,supply_status,last_delivery_date::text from gridex_list_portal_contract_delivery_ends_v1(
        $1,array[$2::uuid],array[$3::uuid])`, [c.id, customer, account.contract])
      expect(delivery.rows).toEqual([{ contract_id: account.contract, period_id: period, supply_status: 'ended', last_delivery_date: '2026-12-01' }])
      return tx.query(`select total_kwh::float8 as kwh,value_count::int as hours
        from gridex_portal_monthly_consumption_v2($1,array[$2::uuid],'2026-11-01','2026-12-01') order by month_key`, [c.id, customer])
    })
    expect(totals.rows).toEqual([{ kwh: 24 * c.n, hours: 24 }, { kwh: 24 * c.n, hours: 24 }])
  }
}, 300000)

it('registrerar ett ångrat byte inför nästa leverans för vart och ett av bolagen', async () => {
  for (const c of companies) {
    stack.signIn(c.actor, c.id)
    await chain.withdraw(c)
  }
}, 180000)

it('varje bolag registrerar och hämtar sitt BRP-underlag för en andra persons granskning', async () => {
  for (const c of companies) {
    stack.signIn(c.actor, c.id)
    const form = formFor({ expectedCompanyId: c.id, environment: 'test', gridAreaCode: 'TES', direction: 'consumption',
      dsoEdielId: NETWORK, brpEdielId: c.brp, validFrom: '2026-11-01', sourceReference: 'Intyg ' + c.ediel, sourceVersion: '1' })
    form.set('source', new File(['Provintyg ' + c.ediel], 'intyg.txt', { type: 'text/plain' }))
    await expect(registerCompanyBrpAction(form)).rejects.toMatchObject(redirectTo('ok=registered'))
  }
  for (const c of companies) {
    stack.signIn(c.actor, c.id)
    const records = await listCompanyBrp({ companyId: c.id, actorUserId: c.actor })
    expect(records).toMatchObject([{ registeredBy: c.actor, status: 'registered', brpEdielId: c.brp, sourceReference: 'Intyg ' + c.ediel }])
    const { registrationId } = records[0]
    const request = new NextRequest(`https://offline.invalid/api/ediel/company-brp/${registrationId}/original`)
    const response = await downloadSource(request, { params: Promise.resolve({ registrationId }) })
    expect(response.status).toBe(200)
    expect(response.headers.get('cache-control')).toBe('private, no-store')
    expect(await response.text()).toBe('Provintyg ' + c.ediel)
    stack.signIn(c.reviewer, c.id)
    const form = formFor({ registrationId, sourceSha256: records[0].sourceSha256, decision: 'approve', reason: 'Intyget stämmer med valt område och bolag.' })
    await expect(reviewCompanyBrpAction(form)).rejects.toMatchObject(redirectTo('ok=approved'))
  }
  for (const c of companies) {
    stack.signIn(c.actor, c.id)
    const records = await listCompanyBrp({ companyId: c.id, actorUserId: c.actor })
    expect(records).toMatchObject([{ registeredBy: c.actor, status: 'approved', brpEdielId: c.brp, sourceReference: 'Intyg ' + c.ediel }])
  }
}, 120000)

it('sparar och läser bolagets transportkontroll med gemensam adress', async () => {
  for (const c of companies) {
    stack.signIn(c.actor, c.id)
    const form = formFor({ environment: 'test', reference: 'Prov-' + c.ediel, rule: 'TR.07',
      prodatSingle: 'on', utiltsSingle: 'on', portalMatched: 'on' })
    await expect(registerReview(c.id, null, form)).rejects.toMatchObject(redirectTo('/admin/ediel/transportkontroller'))
  }
  for (const c of companies) {
    stack.signIn(c.actor, c.id)
    const { data, error } = await reviewRpc('gridex_transport_reviews_v1', { p_company: c.id, p_actor: c.actor })
    expect(error).toBeNull()
    expect(data).toMatchObject([{ company_id: c.id, environment: 'test', reference: 'Prov-' + c.ediel, open: false }])
  }
}, 120000)

it('plattformsadministratören sparar nätområden och rätt kundkontakt för varje uppdrag', async () => {
  stack.signIn(registrar)
  for (const c of companies) {
    const area = formFor({ company_id: c.id, environment: 'test', codes: 'TES\nA0' + c.n })
    await expect(saveAreasAction(area)).rejects.toMatchObject(redirectTo('saved=1'))
    const contact = formFor({ company: c.id, environment: 'test', recipient: 'Kund', phone: '08000000' + c.n,
      name: c.key, email: c.ediel + '@example.invalid', return_email: 'svar-' + c.ediel + '@example.invalid' })
    await expect(saveContact(contact)).rejects.toMatchObject(redirectTo('saved=1'))
  }
  for (const c of companies) {
    const areas = await reviewRpc('gridex_admin_supplier_areas_v1', { p_company_id: c.id, p_environment: 'test' })
    expect(areas.error).toBeNull()
    expect(areas.data).toMatchObject({ expected: ['A0' + c.n, 'TES'] })
    const contact = await stack.db().query(`select contact_name, contact_email, return_email from ediel_contact_profiles
      where company_id=$1 and recipient_type='Kund'`, [c.id])
    expect(contact.rows).toEqual([{ contact_name: c.key, contact_email: c.ediel + '@example.invalid', return_email: 'svar-' + c.ediel + '@example.invalid' }])
  }
}, 120000)

it('plattformens val av driftkontakt följer bolagets egen administratör', async () => {
  stack.signIn(registrar)
  for (const c of companies) {
    const result = await saveOperationsContact(c.id, null, formFor({ contact_id: c.actor }))
    expect(result).toMatchObject({ ok: true })
  }
  for (const c of companies) {
    const contact = await stack.db().query("select gridex_company_operations_contact_user_v1($1,'test') as id", [c.id])
    expect(contact.rows).toEqual([{ id: c.actor }])
  }
}, 120000)

it.each(companies)('läser den bekräftade slutgränsen utan föregående flyttanmälan i $key', async c => {
  stack.signIn(c.actor, c.id)
  const summer = agentChain(stack, { start: '2026-06-29', end: '2026-07-01' })
  const account = await summer.switchIn(c, 'unplanned')
  const period = await summer.activate(account)
  await summer.moveOut(account, period)
  const windows = await readCustomerSupplyWindows({ companyId: c.id, customerId: account.customer })
  expect(windows).toMatchObject([{ to: '2026-06-30T23:00:00.000Z' }])
  await stack.db().transaction(async tx => {
    await tx.exec('set transaction read only')
    await tx.exec('set local role service_role')
    const result = await tx.query(`select period_id,last_delivery_date::text from gridex_list_portal_contract_delivery_ends_v1(
      $1,array[$2::uuid],array[$3::uuid])`, [c.id, account.customer, account.contract])
    expect(result.rows).toEqual([{ period_id: period, last_delivery_date: '2026-06-30' }])
  })
}, 120000)
