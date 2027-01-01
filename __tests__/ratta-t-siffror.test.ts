// Rättningarna 20270120679555–557 och den riktiga inbjudan mot hela databasschemat.
// Alla namn, id och adresser är påhittade.
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, beforeEach, describe, expect, expectTypeOf, it, vi } from 'vitest'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'
import { orgNumber, seedCaptureCatalogs } from './helpers/captureCatalogs'
import { insertMigrationReferenceRows } from './helpers/migrationReferenceRows'
import { applyForwardMigration } from './helpers/forwardMigration'
import { seed, uid } from './helpers/newBusinessGateDatabase'
import { pgliteServiceClient, prepareServiceRole } from './helpers/pgliteServiceClient'

const h = vi.hoisted(() => ({
  service: undefined as unknown as { rpc: unknown; from: unknown },
  user: null as unknown, invite: vi.fn(), otp: vi.fn(), found: null as unknown, record: vi.fn(), profile: vi.fn(),
}))
vi.mock('@/lib/supabase/service', () => ({
  SUPABASE_SERVICE_URL: 'https://service.test',
  supabaseService: {
    from: (...args: unknown[]) => (h.service.from as (...a: unknown[]) => unknown)(...args),
    rpc: (...args: unknown[]) => (h.service.rpc as (...a: unknown[]) => unknown)(...args),
    auth: { signInWithOtp: h.otp, admin: { inviteUserByEmail: h.invite, getUserById: async (id: string) => ({ data: { user: { id, email: 'ny@person.test', email_confirmed_at: '2026-10-01', app_metadata: {} } }, error: null }) } },
  },
}))
vi.mock('@/lib/supabase/server', () => ({ createSupabaseServerClient: async () => ({ auth: { getUser: async () => ({ data: { user: h.user }, error: null }) } }) }))
vi.mock('@/lib/auth/authEmailFlow', () => ({ findAuthUserByEmail: async () => h.found, getBaseAppUrl: () => 'https://app.test', recordAuthEmailEvent: h.record, upsertAuthUserProfile: h.profile }))
import { acceptCompanyInvitationByToken, deliverCompanyInvitationIntent, getCompanyInvitationByToken, provisionCompanyInvitation } from '@/lib/auth/companyInvitationFlow'
import { recalculateCompanyOnboardingReadiness } from '@/lib/onboarding/companyReadiness'

const ADMIN = uid(1), READER = uid(2), STAFF = uid(3)
const migrations = ['20270120679555_portfolio_and_analytics_counts', '20270120679556_white_label_history', '20270120679557_company_onboarding_single_path']
let db: PGlite
let next = 500
const id = () => uid(next++)
const rows = async <T = Record<string, unknown>>(sql: string, params: unknown[] = []) => (await db.query<T>(sql, params)).rows
const one = async <T = Record<string, unknown>>(sql: string, params: unknown[] = []) => (await rows<T>(sql, params))[0]
async function company(extra = '') {
  const c = id()
  await seed(db, `insert into companies(id,name,legal_name,org_number,status,lifecycle_status,is_active,external_tenant_reference,primary_contact_email)
    values ('${c}','Bolag ${next}','Bolag ${next}','${orgNumber(next)}','active','active',true,'tenant_${String(next).padStart(36, '0')}','info@bolag.test');${extra.replaceAll('$C', c)}`)
  return c
}
const signedIn = (user: string) => db.query(`select set_config('request.jwt.claims',$1,false), set_config('request.jwt.claim.sub',$2,false)`, [JSON.stringify({ sub: user, role: 'authenticated' }), user])

beforeAll(async () => {
  db = await createFullCanonicalDatabase()
  await prepareServiceRole(db)
  h.service = pgliteServiceClient(() => db) as never
  await seed(db, `
    insert into auth.users(id,email,email_confirmed_at) values ('${ADMIN}','admin@person.test',now()),('${READER}','lasare@person.test',now()),('${STAFF}','ny@person.test',now()) on conflict (id) do nothing;
    insert into user_profiles(id,email,full_name,user_status) values ('${ADMIN}','admin@person.test','Admin','active'),('${READER}','lasare@person.test','Läsare','active'),('${STAFF}','ny@person.test','Rätt Namn','active');
    insert into admin_users(user_id,role,is_active) values ('${ADMIN}','super_admin',true)`)
  await seedCaptureCatalogs(db)
  await insertMigrationReferenceRows(db, ['public.canonical_tenant_access_role_mapping'])
  await seed(db, `insert into roles(key,name) values ('customer_service_agent','Kundservice')`)
  for (const name of migrations) await applyForwardMigration(db, name)
}, 300_000)
afterAll(async () => { await db?.close() })

describe('portföljens siffror', () => {
  const month = (c: string, m: string) => one(`select new_customers n, churned_customers ut, active_customers aktiva, poa_active giltiga, metering_requests_total total, metering_requests_historical hist, metering_requests_ongoing lop
    from gridex_customer_portfolio_monthly_internal($1,$2,$2)`, [c, m])
  const period = (c: string, customer: string, start: string, end: string | null, point = id()) => seed(db, `insert into customer_supply_periods(id,company_id,customer_id,metering_point_id,start_date,end_date,status)
    values ('${id()}','${c}','${customer}','${point}','${start}',${end ? `'${end}'` : 'null'},'active')`)

  it('PROD-270: en återkommande kund räknas ut och in, en förlängning gör det inte', async () => {
    const c = await company(), returning = id(), steady = id()
    await period(c, returning, '2026-01-01', '2026-03-01'); await period(c, returning, '2026-06-01', null)
    await period(c, steady, '2026-01-01', '2026-03-01'); await period(c, steady, '2026-03-01', null)
    expect(await month(c, '2026-01-01')).toMatchObject({ n: 2, ut: 0, aktiva: 2 })
    expect(await month(c, '2026-03-01')).toMatchObject({ n: 0, ut: 1, aktiva: 1 })
    expect(await month(c, '2026-06-01')).toMatchObject({ n: 1, ut: 0, aktiva: 2 })
  })

  it('PROD-315: fullmakten gäller i de månader den gällde, ett utkast aldrig', async () => {
    const c = await company()
    const poa = (status: string, signed: string | null, rest: string) => seed(db, `insert into powers_of_attorney(id,company_id,customer_id,scope,status,signed_at,created_at,${rest.split('=')[0]})
      values ('${id()}','${c}','${id()}','supplier_switch','${status}',${signed ? `'${signed}'` : 'null'},'2026-01-10','${rest.split('=')[1]}')`)
    await poa('expired', '2026-01-10', 'valid_to=2026-04-15'); await poa('revoked', '2026-01-10', 'revoked_at=2026-03-20'); await poa('draft', null, 'valid_to=2027-01-01')
    expect(await month(c, '2026-02-01')).toMatchObject({ giltiga: 2 })
    expect(await month(c, '2026-03-01')).toMatchObject({ giltiga: 1 })
    expect(await month(c, '2026-04-01')).toMatchObject({ giltiga: 0 })
  })

  it('PROD-314, PROD-316 och PROD-325: svensk månad, bara skickade, månadsbeställningen är löpande och analysen säger samma sak', async () => {
    const c = await company(), point = id()
    const request = (values: string) => `insert into grid_owner_data_requests(id,company_id,customer_id,request_scope,status,requested_at,sent_at,requested_period_start,requested_period_end) values ('${id()}','${c}','${id()}',${values});`
    await seed(db, `insert into customers(id,company_id,full_name,created_at) values ('${id()}','${c}','Kund','2020-01-01');
      ${request(`'meter_values','sent','2026-04-30T22:30:00Z','2026-04-30T22:30:00Z','2023-05-01','2026-04-30'`)}
      ${request(`'meter_values','sent','2026-05-31T22:30:00Z','2026-05-31T22:30:00Z','2023-05-01','2026-04-30'`)}
      ${request(`'meter_values','pending','2026-05-10','2026-05-10'::timestamptz - interval '1 day','2023-05-01','2026-04-30'`).replace(`'2026-05-10'::timestamptz - interval '1 day'`, 'null')}
      ${request(`'customer_masterdata','sent','2026-05-10','2026-05-10',null,null`)}
      insert into grid_owner_data_requests(id,company_id,customer_id,metering_point_id,request_scope,status,requested_at,sent_at,requested_period_start,requested_period_end,automation_origin,automation_key,request_payload)
      values ('${id()}','${c}','${id()}','${point}','meter_values','sent','2026-05-05','2026-05-05','2026-03-31','2026-04-30','metering_market_data_autopilot_v1','meter-values:${c}:${point}:2026-04',
        '{"billing_month":"2026-04","time_zone":"Europe/Stockholm","requested_period_start":"2026-03-31T22:00:00.000Z","requested_period_end":"2026-04-30T22:00:00.000Z"}')`)
    expect(await month(c, '2026-05-01')).toMatchObject({ total: 2, hist: 1, lop: 1 })
    expect(await month(c, '2026-06-01')).toMatchObject({ total: 1 })
    await db.query(`select gridex_rebuild_company_analytics_month($1,'2026-05-01')`, [c])
    expect(await one(`select requested_metering_values n from company_monthly_metrics where company_id=$1 and month='2026-05-01'`, [c])).toMatchObject({ n: 2 })
  })

  it('PROD-163 och PROD-164: gallrade kundrader skrivs inte om, bolagets sidoroll styr lagringstiden', async () => {
    const c = await company(`insert into customers(id,company_id,full_name,created_at) values ('${id()}','$C','Kund','2020-01-01');`)
    await seed(db, `insert into tenant_actor_roles(company_id,environment,actor_id,role_code,valid_from) values ('${c}','production','${id()}','energy_service_company','2026-01-01')`)
    const kept = async (m: string) => { await db.query('select gridex_rebuild_company_analytics_month($1,$2)', [c, m]); return (await one<{ n: number }>(`select count(*)::int n from customer_monthly_metrics where company_id=$1 and month=$2`, [c, m])).n }
    const recent = (await one<{ m: string }>(`select (date_trunc('month',now() at time zone 'Europe/Stockholm')-interval '2 months')::date::text m`)).m
    await seed(db, 'create temp table sparade_regler as table customer_data_purge_policies; delete from customer_data_purge_policies')
    try {
      expect(await kept('2021-01-01')).toBe(1)
      await seed(db, `delete from customer_monthly_metrics where company_id='${c}';
        insert into customer_data_purge_policies(category,actor_role,retention_months,basis,source) values ('customer_monthly_metrics','energy_service_company',24,'end_of_statistics_month','Prov')`)
      expect(await kept('2021-01-01')).toBe(0)
      expect(await kept(recent)).toBe(1)
    } finally {
      await seed(db, 'delete from customer_data_purge_policies; insert into customer_data_purge_policies table sparade_regler')
    }
  })
})

describe('plattformens historik', () => {
  it('svensk månad börjar före UTC vid nyår och sommartid', async () => {
    for (const [instant, month] of [
      ['2026-12-31T22:59:59Z', '2026-12-01'], ['2026-12-31T23:00:00Z', '2027-01-01'],
      ['2027-03-31T21:59:59Z', '2027-03-01'], ['2027-03-31T22:00:00Z', '2027-04-01'],
    ]) {
      const row = await one<{ m: string }>("select date_trunc('month',$1::timestamptz at time zone 'Europe/Stockholm')::date::text m", [instant])
      expect(row.m).toBe(month)
    }
  })

  it('PROD-310 och PROD-269: historiken stannar hos rätt plattform och ett gammalt formulär nekas', async () => {
    expect(await one(`select kind from platform_table_classification where table_name='white_label_company_periods'`)).toEqual({ kind: 'tenant' })
    const first = id(), second = id(), c = await company()
    await seed(db, `insert into white_label_platforms(id,name) values ('${first}','Ett'),('${second}','Två')`)
    await db.query('update companies set white_label_platform_id=$2 where id=$1', [c, first])
    await seed(db, `update white_label_company_periods set valid_from='2026-01-01' where company_id='${c}'`)
    await signedIn(ADMIN)
    const assign = (to: string | null, expected: string | null) => db.query('select gridex_assign_company_to_whitelabel_checked_v1($1,$2,$3)', [c, to, expected])
    await expect(assign(second, second)).rejects.toThrow('white_label_assignment_changed')
    expect(await one('select white_label_platform_id p from companies where id=$1', [c])).toEqual({ p: first })
    await assign(second, first)
    const seen = async (platform: string, m: string) => (await rows('select company_id from gridex_whitelabel_portfolio_overview($1,$2)', [platform, m])).length
    const now = (await one<{ m: string }>(`select date_trunc('month',now() at time zone 'Europe/Stockholm')::date::text m`)).m
    await seed(db, `insert into company_monthly_metrics(company_id,month,portfolio_computed_at) values ('${c}','2026-02-01',now())`)
    expect([await seen(first, '2026-02-01'), await seen(second, '2026-02-01')]).toEqual([1, 0])
    await seed(db, `delete from company_monthly_metrics where company_id='${c}'`)
    expect([await seen(first, now), await seen(second, now)]).toEqual([0, 1])
    // Den tidigare plattformen ser bara det som sparades för dess egna månader, med dåvarande namn.
    await seed(db, `update companies set name='Nytt namn',status='paused' where id='${c}';
      insert into company_monthly_metrics(company_id,month,active_customers,portfolio_computed_at) values ('${c}','2026-02-01',7,now());
      insert into customer_portfolio_forecast_snapshots(company_id,as_of_month,month,month_index,forecast_kwh) values ('${c}','2026-02-01','2026-02-01',1,50)`)
    const row = (platform: string, m: string) => one(`select company_name n,company_status s,active_customers a,forecast_month_kwh f from gridex_whitelabel_portfolio_overview($1,$2)`, [platform, m])
    const old = await row(first, '2026-02-01')
    expect(old).toMatchObject({ s: 'active', a: 7 }); expect(old.n).not.toBe('Nytt namn'); expect(Number(old.f)).toBe(50)
    await seed(db, `delete from customer_portfolio_forecast_snapshots where company_id='${c}'`)
    expect(await row(first, '2026-02-01')).toMatchObject({ a: 7, f: null })
    expect(await row(first, '2026-03-01')).toBeUndefined()
    expect(await row(second, now)).toMatchObject({ n: 'Nytt namn', s: 'paused' })
    await signedIn(READER)
    await expect(assign(first, second)).rejects.toThrow('Only platform superadmins')
  })
})

describe('ONB-06 till ONB-11: startlistan', () => {
  const tasks = async (c: string) => {
    await recalculateCompanyOnboardingReadiness(c)
    return Object.fromEntries((await rows<{ task_key: string; status: string }>('select task_key,status from company_onboarding_tasks where company_id=$1', [c])).map(row => [row.task_key, row.status]))
  }
  it('utkast, fel behörighet och avstängd brevlåda räcker inte', async () => {
    const c = await company(`
      insert into legal_text_versions(id,company_id,type,version,title,body,status) values ('${id()}','$C','terms','1','T','B','draft');
      insert into integration_api_clients(company_id,name,status,key_prefix,secret_hash,scopes) values ('$C','X','active','x${next}','y${next}',array['website_legal.read']);
      insert into ediel_mailboxes(id,company_id,mailbox_name,environment,is_active) values ('${id()}','$C','Brev','test',false);`)
    expect(await tasks(c)).toMatchObject({ legal_default_package: 'pending', api_client_scopes: 'pending', website_portal_integration: 'pending', shared_mailbox_transport: 'pending', production_certificate: 'pending', customer_automation_readiness: 'pending' })
  })
  it('energitjänsteföretaget prövas mot sin roll och behöver ingen balansansvarig, elhandlaren gör det', async () => {
    const actor = (role: string) => `insert into ediel_actor_settings(id,company_id,environment,actor_name,actor_ediel_id,role,actor_role,is_active) values ('${id()}','$C','test','Aktör','12345','${role}','${role}',true);`
    expect(await tasks(await company(actor('energy_service_company')))).toMatchObject({ test_ediel_actor_settings: 'complete', production_ediel_actor_settings: 'pending', brp_settings: 'complete' })
    expect(await tasks(await company(actor('supplier')))).toMatchObject({ test_ediel_actor_settings: 'complete', brp_settings: 'pending' })
    expect(await tasks(await company(actor('supplier') + actor('energy_service_company')))).toMatchObject({ brp_settings: 'pending' })
  })
})

describe('inbjudan', () => {
  const EMAIL = 'ny@person.test'
  let c: string
  const invite = (actorUserId = ADMIN) => provisionCompanyInvitation({ companyId: c, email: EMAIL, fullName: 'Annat Namn', membershipRole: 'support', roleKey: 'customer_service_agent', actorUserId, source: 'prov' })
  const list = () => rows<{ id: string; status: string }>('select id,status from company_invitations where company_id=$1 order by created_at,id', [c])
  beforeEach(async () => {
    vi.clearAllMocks()
    h.record.mockResolvedValue(undefined); h.profile.mockResolvedValue(undefined); h.otp.mockResolvedValue({ error: null })
    h.found = null; h.user = { id: STAFF, email: EMAIL }
    h.invite.mockResolvedValue({ data: { user: { id: STAFF, email: EMAIL, invited_at: '2026-10-01' } }, error: null })
    c = await company()
  })

  it.each([{}, { sendEmail: true as const }])('PROD-49: inbjudan skapar ett väntande mejljobb %j', async options => {
    type Command = Parameters<typeof provisionCompanyInvitation>[0]
    expectTypeOf<Command['sendEmail']>().toEqualTypeOf<true | undefined>()
    const result = await provisionCompanyInvitation({
      companyId: c, email: EMAIL, membershipRole: 'support', roleKey: 'customer_service_agent',
      actorUserId: ADMIN, source: 'prov', ...options,
    })
    expect(result).toMatchObject({ email: EMAIL, emailSent: false, emailError: null })
    expect(await rows(`select i.status as invitation, j.status as delivery
      from company_invitations i join company_provisioning_jobs j
        on j.company_id=i.company_id and j.idempotency_key=i.idempotency_key
      where i.company_id=$1 and i.token=$2 and j.job_key='auth_invite'`, [c, result.invitationToken]))
      .toEqual([{ invitation: 'pending', delivery: 'pending' }])
    expect(h.invite).not.toHaveBeenCalled()
    expect(h.otp).not.toHaveBeenCalled()
  })

  it('PROD-132: pågående utskick återanvänds, en utgången eller återkallad inbjudan ger en ny', async () => {
    const first = await invite()
    expect((await invite()).invitationToken).toBe(first.invitationToken)
    expect(await list()).toHaveLength(1)
    await seed(db, `update company_invitations set expires_at=now()-interval '1 day',created_at=now()-interval '9 days' where company_id='${c}'`)
    const second = await invite()
    expect(second.invitationToken).not.toBe(first.invitationToken)
    expect((await list()).map(({ status }) => status)).toEqual(['invitation_revoked', 'pending'])
    await seed(db, `update company_invitations set status='invitation_revoked',created_at=now()-interval '1 day' where company_id='${c}' and status='pending'`)
    expect((await invite()).invitationToken).not.toBe(second.invitationToken)
    expect((await list()).filter(({ status }) => status === 'pending')).toHaveLength(1)
  })

  it('PROD-132: en gammal inbjudan stängs även när första försöket att stänga den föll', async () => {
    await invite()
    await seed(db, `update company_provisioning_jobs set status='completed' where company_id='${c}'`)
    const from = h.service.from as (table: string) => object
    h.service.from = ((table: string) => table === 'company_invitations'
      ? new Proxy(from(table), { get: (target, key) => { if (key === 'update') throw new Error('avbrott'); const value = Reflect.get(target, key); return typeof value === 'function' ? value.bind(target) : value } })
      : from(table)) as never
    try { await expect(invite()).rejects.toThrow('avbrott') } finally { h.service.from = from }
    expect((await list()).filter(({ status }) => status === 'pending')).toHaveLength(2)
    await invite()
    expect((await list()).map(({ status }) => status)).toEqual(['invitation_revoked', 'pending'])
  })

  it('PROD-132: en felaktig administratörsinbjudan lever inte kvar när rätt roll skickas, men andra personer berörs inte', async () => {
    const base = { companyId: c, fullName: 'Annat Namn', actorUserId: ADMIN, source: 'prov' }
    await provisionCompanyInvitation({ ...base, email: 'annan@person.test', membershipRole: 'support', roleKey: 'customer_service_agent' })
    await provisionCompanyInvitation({ ...base, email: EMAIL, membershipRole: 'admin', roleKey: 'company_admin' })
    await invite()
    expect(await rows(`select email,role_key,status from company_invitations where company_id=$1 order by email,role_key`, [c])).toEqual([
      { email: 'annan@person.test', role_key: 'customer_service_agent', status: 'pending' },
      { email: EMAIL, role_key: 'company_admin', status: 'invitation_revoked' },
      { email: EMAIL, role_key: 'customer_service_agent', status: 'pending' },
    ])
  })

  it('PROD-132: egen nyckel stänger äldre inbjudningar, och samma anrop igen stänger inte en nyare', async () => {
    const send = (key: string, membershipRole: string, roleKey: string) => provisionCompanyInvitation({ companyId: c, email: EMAIL, fullName: 'Nytt Namn', actorUserId: ADMIN,
      source: 'prov', idempotencyKey: key, membershipRole, roleKey })
    const open = async () => (await rows<{ role_key: string }>(`select role_key from company_invitations where company_id=$1 and status='pending'`, [c])).map(row => row.role_key)
    await send('nyckel-1', 'admin', 'company_admin')
    await send('nyckel-2', 'support', 'customer_service_agent')
    expect(await open()).toEqual(['customer_service_agent'])
    await send('nyckel-1', 'admin', 'company_admin')
    expect(await open()).toEqual(['customer_service_agent'])
  })

  it('PROD-289: en utgången inbjudan visas som utgången och nekas med samma besked', async () => {
    const { invitationToken } = await invite()
    expect(await getCompanyInvitationByToken(invitationToken)).toMatchObject({ status: 'pending' })
    await seed(db, `update company_invitations set expires_at=now()-interval '1 minute' where company_id='${c}'`)
    expect(await getCompanyInvitationByToken(invitationToken)).toMatchObject({ status: 'expired' })
    await expect(acceptCompanyInvitationByToken(invitationToken)).rejects.toThrow('Inbjudan har gått ut')
  })

  const deliver = async (token: string) => deliverCompanyInvitationIntent({ invitationId: (await list()).at(-1)!.id, companyId: c, email: EMAIL, fullName: 'Annat Namn', token, actorUserId: ADMIN, source: 'prov', membershipRole: 'support', roleKey: 'customer_service_agent' })

  it('PROD-98: ett befintligt kontos namn skrivs inte över', async () => {
    const { invitationToken } = await invite()
    h.found = { id: STAFF, email: EMAIL, last_sign_in_at: '2026-09-01', email_confirmed_at: '2026-09-01' }
    await deliver(invitationToken)
    expect(await one('select full_name from user_profiles where id=$1', [STAFF])).toEqual({ full_name: 'Rätt Namn' })
    expect(h.profile.mock.calls[0][0]).not.toHaveProperty('fullName')
  })

  it('PROD-98: ett annat bolags inbjudan byter inte namn på ett inbjudet konto som aldrig loggat in', async () => {
    const { invitationToken } = await invite()
    h.found = { id: STAFF, email: EMAIL, invited_at: '2026-09-01' }
    await deliver(invitationToken)
    expect(await one('select full_name from user_profiles where id=$1', [STAFF])).toEqual({ full_name: 'Rätt Namn' })
    await seed(db, `update user_profiles set full_name=null where id='${STAFF}'`)
    await deliver(invitationToken)
    expect(await one('select full_name from user_profiles where id=$1', [STAFF])).toEqual({ full_name: 'Annat Namn' })
    await seed(db, `update user_profiles set full_name='Rätt Namn' where id='${STAFF}'`)
  })

  it('PROD-133 och PROD-21: ett nytt konto får välja lösenord även när kvittot och loggen inte kan sparas', async () => {
    const { invitationToken } = await invite()
    h.record.mockRejectedValue(new Error('loggen svarar inte'))
    await deliver(invitationToken)
    expect(await acceptCompanyInvitationByToken(invitationToken)).toMatchObject({ companyId: c, passwordSetupRequired: true })
    expect(await one(`select status from company_memberships where company_id=$1 and user_id=$2`, [c, STAFF])).toEqual({ status: 'active' })
  })
})
