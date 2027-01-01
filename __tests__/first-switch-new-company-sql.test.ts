// Ett nytt bolags första byte med bara de roller som produkten själv delar ut. De äldre proven la in
// rättigheterna direkt på personerna, och därför syntes det aldrig att ingen roll hade dem.
import { afterAll, afterEach, beforeAll, beforeEach, expect, it } from 'vitest'
import type { PGlite } from '@electric-sql/pglite'
import { getRoleProfilePermissions } from '@/lib/admin/accessModel'
import { applyForwardMigration } from './helpers/forwardMigration'
import { A, B, BRP, GRID, base64, call, must, brpFieldSource, createRegisteredSupplyDatabase, stockholmDay } from './helpers/registeredSupplyBasisFixture'
import { seedSignedContract } from './helpers/signedSwitchContract'

const ADDED = ['communication.write', 'ediel.source.review', 'billing_underlay.write']
const ROLES = ['super_admin', 'owner', 'company_admin', 'admin', 'operations_manager', 'operations_agent', 'sales_manager', 'customer_service_manager', 'finance_readonly']
const account = '77770000-0000-4000-8000-000000000001'
const seller = '77770000-0000-4000-8000-000000000002'
const closed = '77770000-0000-4000-8000-000000000003'
let db: PGlite

beforeAll(async () => {
  db = await createRegisteredSupplyDatabase()
  await applyForwardMigration(db, '20270120679287_company_brp_national.sql')
  await applyForwardMigration(db, '20270120679288_signed_contract_source_check.sql')
  const keys = [...new Set(ROLES.flatMap(role => getRoleProfilePermissions(role)))]
  await db.query(`insert into public.permissions(key,name,is_active) select k,k,true from unnest($1::text[]) k on conflict do nothing`, [keys])
  for (const role of ROLES) {
    await db.query(`insert into public.roles(key,name,scope,is_active) values ($1,$1,$2,true) on conflict do nothing`, [role, role === 'super_admin' ? 'platform' : 'company'])
    // Rollen som den såg ut i drift före ändringen.
    const before = getRoleProfilePermissions(role === 'owner' ? 'company_admin' : role).filter(key => !ADDED.includes(key))
    await db.query(`insert into public.role_permissions(role_id,role_key,permission_id,permission_key,effect)
      select r.id,r.key,p.id,p.key,'allow' from public.roles r, public.permissions p where r.key=$1 and p.key=any($2::text[])`, [role, before])
  }
  await db.exec(`set session_replication_role=replica;
    delete from public.user_permissions; delete from public.user_roles; delete from public.company_memberships; delete from public.admin_users;
    insert into auth.users(id,email_confirmed_at) values ('${account}',now()),('${seller}',now());
    insert into public.user_profiles(id,user_status) values ('${account}','active'),('${seller}','active');
    update public.companies set status='active',is_active=true where id in ('${A.company}','${B.company}');
    insert into public.companies(id,name,status,is_active) values ('${closed}','Avslutat provbolag','archived',false);
    set session_replication_role=origin;`)
  const grid = await db.query<{ id: string }>('insert into public.platform_grid_owners(name,ediel_id,market_actor_id) values ($1,$2,$3) returning id', ['Syntetiskt nät', GRID.ediel, GRID.actor])
  await db.query('insert into public.platform_grid_areas(grid_area_code,grid_owner_id) values ($1,$2)', [GRID.area, grid.rows[0].id])
  await applyForwardMigration(db, '20270120680636_chosen_balance_responsible.sql')
}, 180000)
beforeEach(async () => { await db.exec('begin') })
afterEach(async () => { await db.exec('rollback') })
afterAll(async () => { await db?.close() })

const roles = () => applyInside('20270120680634_first_switch_role_permissions.sql')
const automation = () => applyInside('20270120680635_automation_account_every_company.sql')
/** Migreringen körs i provets transaktion, så att läget före och efter kan jämföras. */
async function applyInside(file: string) {
  const inner = { exec: (sql: string) => db.exec(sql.replace(/^BEGIN;$/m, '').replace(/^COMMIT;$/m, '')), query: db.query.bind(db) } as unknown as PGlite
  await applyForwardMigration(inner, file)
}
const member = (user: string, role: string, company = A.company) => db.exec(`
  insert into public.company_memberships(company_id,user_id,membership_role,role_key,status,is_active,accepted_at) values ('${company}','${user}','member','${role}','active',true,now());
  insert into public.user_roles(company_id,user_id,role,role_id,status,is_active) select '${company}','${user}',key,id,'active',true from public.roles where key='${role}'`)
const ensure = (user = account) => call<{ added: string[] }>(db, 'service_role', 'gridex_ensure_automation_access_v1', { p_user_id: user })
async function contractCheck(actor: string, pdf: string | null = null, company = A) {
  const { rows } = await db.query<{ day: string }>('select (current_date+7)::text as day')
  return must(call<{ status: string; reason?: string }>(db, 'service_role', 'ediel_ensure_signed_contract_sources_v1', {
    p_company_id: company.company, p_customer_id: company.customer, p_contract_id: company.contract, p_site_id: company.site, p_point_id: company.point,
    p_actor_user_id: actor, p_at: rows[0].day + 'T00:00:00+01:00', p_environment: 'test', p_agreement_base64: pdf, p_check_only: false }))
}
/** Avtalskontroll, mätmetod och balansansvar: allt som måste vara klart innan anmälan skapas. */
async function readyForSwitch(actor: string) {
  expect(await contractCheck(actor)).toMatchObject({ status: 'pdf_required' })
  expect(await contractCheck(actor, base64(A.agreement))).toMatchObject({ status: 'ready' })
  expect(await must(call(db, 'service_role', 'ediel_contract_metering_request_source_v1', { p_company_id: A.company, p_contract_id: A.contract, p_actor_user_id: actor, p_environment: 'test' })))
    .toMatchObject({ status: 'authorized' })
  expect(await must(brpFieldSource(db, A, stockholmDay(7), { p_actor_user_id: actor }))).toMatchObject({ status: 'authorized', brpEdielId: BRP.ediel })
}
const chooseBrp = (by: string) => db.exec(`insert into public.ediel_brp_settings(company_id,environment,brp_ediel_id,brp_name,is_default,created_by,updated_by)
  values ('${A.company}','test','${BRP.ediel}','Syntetisk balansansvarig',true,'${by}','${by}'); set constraints all immediate; set constraints all deferred`)

it.each(['owner', 'company_admin', 'admin', 'operations_manager'])('rollen %s räcker för hela förberedelsen av bytet, och räckte inte före ändringen', async role => {
  await member(seller, role)
  await seedSignedContract(db, false)
  await chooseBrp(seller)
  expect(await contractCheck(seller)).toMatchObject({ status: 'held', reason: 'permission' })
  await roles()
  await readyForSwitch(seller)
})

it.each(['operations_agent', 'sales_manager', 'customer_service_manager', 'finance_readonly'])('rollen %s får inget nytt', async role => {
  const held = async () => (await db.query(`select permission_key from public.role_permissions where role_key=$1 order by 1`, [role])).rows
  const before = await held()
  await roles()
  expect(await held()).toEqual(before)
})

it('en uttrycklig nekan på rollen eller personen står kvar', async () => {
  await db.exec(`insert into public.role_permissions(role_id,role_key,permission_id,permission_key,effect) select r.id,r.key,p.id,p.key,'deny'
    from public.roles r, public.permissions p where r.key='admin' and p.key='communication.write'`)
  await roles()
  expect((await db.query(`select effect from public.role_permissions where role_key='admin' and permission_key='communication.write'`)).rows).toEqual([{ effect: 'deny' }])
  await member(seller, 'owner')
  await seedSignedContract(db, false)
  await db.exec(`insert into public.user_permissions(user_id,company_id,permission_id,permission_key,effect,status,is_active) select '${seller}','${A.company}',id,key,'deny','active',true
    from public.permissions where key='ediel.source.review'`)
  expect(await contractCheck(seller)).toMatchObject({ status: 'held', reason: 'permission' })
})

it('driftkontot förbereder bytet i ett nytt bolag utan att någon har lagt till det', async () => {
  await roles(); await automation()
  await seedSignedContract(db, false)
  await chooseBrp(seller)
  expect(await contractCheck(account)).toMatchObject({ status: 'held', reason: 'permission' })
  expect((await must(ensure())).added.sort()).toEqual([A.company, B.company].sort())
  await readyForSwitch(account)
  expect((await must(ensure())).added).toEqual([])
  expect((await db.query(`select company_id,actor_user_id from public.audit_logs where action='company_membership.automation_account_added' order by 1`)).rows)
    .toEqual([A.company, B.company].sort().map(company_id => ({ company_id, actor_user_id: account })))
  // Ett bolag som skapas senare kommer med vid nästa körning.
  await db.exec(`update public.companies set status='onboarding',is_active=true where id='${closed}'`)
  expect((await must(ensure())).added).toEqual([closed])
})

it('driftkontot når aldrig ett annat bolags avtal genom sitt eget bolag', async () => {
  await roles(); await automation(); await must(ensure())
  await seedSignedContract(db, false)
  expect(await contractCheck(account, null, { ...A, company: B.company })).toMatchObject({ status: 'held' })
  expect((await db.query('select count(*)::int n from gridex_contract_source_intake.artifacts')).rows).toEqual([{ n: 0 }])
})

it('ett avstängt konto, ett avstängt medlemskap och en nekan väcks aldrig till liv', async () => {
  await roles(); await automation()
  await member(account, 'operations_manager')
  await db.exec(`update public.company_memberships set status='disabled',is_active=false where user_id='${account}'`)
  expect((await must(ensure())).added).toEqual([B.company])
  expect((await db.query(`select status,is_active from public.company_memberships where user_id=$1 and company_id=$2`, [account, A.company])).rows).toEqual([{ status: 'disabled', is_active: false }])
  await db.exec(`update auth.users set banned_until=now()+interval '1 year' where id='${seller}'`)
  expect((await ensure(seller)).error?.message).toBe('automation_account_not_active')
  for (const caller of ['anon', { user: account }] as const) expect((await call(db, caller, 'gridex_ensure_automation_access_v1', { p_user_id: account })).error?.code).toBe('42501')
})

it('ett jobb från kundens signatur körs av driftkontot när den som lade upp avtalet saknar rätten', async () => {
  await roles(); await automation()
  await member(seller, 'sales_manager')
  const job = async (key: string, type = 'start_supplier_switch') => (await db.query<{ created_by: string | null; by: string | null }>(
    `insert into public.customer_operation_jobs(company_id,customer_id,customer_site_id,metering_point_id,job_type,idempotency_key,payload,created_by)
     values ('${A.company}','${A.customer}','${A.site}','${A.point}',$2,$1,'{"trigger":"contract_signed"}','${seller}') returning created_by,payload->>'contract_registered_by' "by"`, [key, type])).rows[0]
  expect(await job('contract-signed:1')).toEqual({ created_by: null, by: seller })
  // Ett jobb som personen själv startar byter aldrig utförare.
  expect(await job('manual:1')).toEqual({ created_by: seller, by: null })
  // En uttrycklig nekan följer med och stoppar jobbet.
  await db.exec(`savepoint denied; insert into public.user_permissions(user_id,company_id,permission_id,permission_key,effect,status,is_active) select '${seller}','${A.company}',id,key,'deny','active',true
    from public.permissions where key='communication.write'`)
  expect(await job('contract-signed:2')).toEqual({ created_by: seller, by: null })
  await db.exec(`rollback to denied; update public.user_roles set role='owner',role_id=(select id from public.roles where key='owner') where user_id='${seller}'`)
  expect(await job('contract-signed:3')).toEqual({ created_by: seller, by: null })
})
