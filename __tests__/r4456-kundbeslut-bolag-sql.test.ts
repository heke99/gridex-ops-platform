// r4456: 24.3, 25.27
import { readFileSync } from 'node:fs'
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'
import { applyForwardMigration } from './helpers/forwardMigration'
import { insertMigrationReferenceRows } from './helpers/migrationReferenceRows'
import { prepareServiceRole } from './helpers/pgliteServiceClient'
import { seedTwoTenants, selectAs } from './helpers/twoTenantNativeSql'

const id = (n: number) => '07906100-0000-4000-8000-' + String(n).padStart(12, '0')
const company = id(1), other = id(2), member = id(3), outsider = id(4), platform = id(5)
const customer = id(6), site = id(7), meter = id(8), delegated = id(9)
let db: PGlite

beforeAll(async () => {
  db = await createFullCanonicalDatabase()
  await applyForwardMigration(db, '20270120679061_customer_decision_company')
  await prepareServiceRole(db)
  await seedTwoTenants(db, { companyA: company, companyB: other, adminA: member, adminB: outsider },
    ['masterdata.write', 'customers.move_out.register', 'switching.write'])
  await insertMigrationReferenceRows(db, ['gridex_correction_process.epochs', 'gridex_ediel_retention.process_class_catalog'])
  await insertMigrationReferenceRows(db, ['gridex_ediel_retention.record_class_catalog'], file => file.startsWith('20261001012305_'))
  await db.exec(`set session_replication_role=replica;
    insert into auth.users(id,email_confirmed_at) values ('${platform}',now()),('${delegated}',now());
    insert into user_profiles(id,user_status) values ('${platform}','active'),('${delegated}','active');
    insert into admin_users(user_id,role,is_active) values ('${platform}','platform_admin',true);
    insert into company_memberships(company_id,user_id,membership_role,status,is_active,accepted_at,role_key)
      values ('${company}','${delegated}','member','active',true,now(),'member');
    insert into permissions(key,name,is_active) values('customers.write','customers.write',true) on conflict do nothing;
    insert into user_permissions(user_id,company_id,permission_id,permission_key,effect,status,is_active)
      select '${delegated}','${company}',id,key,'allow','active',true from permissions where key='customers.write';
    insert into customers(id,company_id,status) values ('${customer}','${company}','active');
    insert into customer_sites(id,company_id,customer_id) values ('${site}','${company}','${customer}');
    insert into metering_points(id,company_id,customer_id,site_id,metering_point_id) values ('${meter}','${company}','${customer}','${site}','735123456789012345');
    set session_replication_role=origin;`)
}, 300_000)
afterAll(async () => { await db?.close() })

// Samma giltiga kund, anläggning och mätpunkt vid varje anrop. Bara handläggaren växlar.
const decision = (scope: string, scopeId: string | null) =>
  `gridex_register_customer_lifecycle_decision_v1($1,$2,$3,'withdrawal','${scope}',${scopeId ? "'" + scopeId + "'" : 'null'},now(),'Prov')`
const archive = "gridex_archive_customer_v1($1,$2,$3,'Prov')"
const calls = [
  decision('customer', null), decision('site', site), decision('metering_point', meter),
  archive,
  "gridex_close_customer_lifecycle_v1($1,$2,$3,'terminate',current_date,'Prov','Prov',false)",
  "gridex_close_customer_lifecycle_v1($1,$2,$3,'move_out',current_date,'Prov','Prov',false)",
  "gridex_end_customer_on_request_v1($1,$2,$3,'customer','archive','Prov')",
  "gridex_end_customer_on_request_v1($1,$2,$3,'switch','terminate','Prov',current_date,'Prov')",
]
const run = (call: string, actor: string) => selectAs(db, { role: 'service_role' }, 'select public.' + call + ' as result', [company, customer, actor])
it.each(calls)('kräver rätt bolag för %s', async call => {
  for (const actor of [member, platform]) {
    const reply = await run(call, actor)
    expect(reply.error).toBeNull()
    expect(reply.data).toEqual([{ result: expect.any(Object) }])
  }
  expect((await run(call, outsider)).error?.code).toBe('42501')
  expect((await selectAs(db, { role: 'authenticated', userId: member },
    'select public.' + call, [company, customer, member])).error?.code).toBe('42501')
})

it('behåller det delegerade kundavslutet i DB-05', async () => {
  const command = "gridex_register_customer_lifecycle_decision_v1($1,$2,$3,'cancelled','customer',null,now(),'Prov')"
  expect((await run(command, delegated)).data).toMatchObject([{ result: { scope_type: 'customer',
    effect: { already_archived: false, closed_sites: 1, closed_metering_points: 1 } } }])
  expect((await run(command, outsider)).error?.code).toBe('42501')
})

const serviceCaller = `set local role service_role; set local request.jwt.claims='{"role":"service_role"}'`
const act = (call: string, actor: string) => db.query('select public.' + call + ' as result', [company, customer, actor])

it.each([
  ...calls.map(call => ({ call, actor: delegated,
    revoke: `update public.company_memberships set is_active=false where user_id='${delegated}' and company_id='${company}'` })),
  { call: archive, actor: platform, revoke: `update public.admin_users set is_active=false where user_id='${platform}'` },
])('prövar bolagsrätten igen efter ändrad mätpunkt för $actor vid $call', async ({ call, actor, revoke }) => {
  // PGlite har en enda anslutning. Byt behörigheten efter skrivning på en
  // följdrad, så att en prövning enbart vid kundlåset inte räcker.
  await db.exec(`begin;
    create function pg_temp.end_customer_access() returns trigger language plpgsql as $$
    begin
      ${revoke};
      if not found then raise exception 'missing_test_actor'; end if;
      return null;
    end $$;
    create trigger end_customer_access after update of status on public.metering_points
      for each row when (new.id='${meter}' and new.status='closed') execute function pg_temp.end_customer_access();
    ${serviceCaller};`)
  try {
    await expect(act(call, actor)).rejects.toMatchObject({ code: '42501', message: 'customer_lifecycle_actor_forbidden' })
  } finally { await db.exec('rollback') }
})

it.each([member, platform])('tillåter flera beslut och en upprepad arkivering under samma transaktion för %s', async actor => {
  await db.exec(`begin; ${serviceCaller}`)
  try {
    await act(decision('metering_point', meter), actor)
    await act(decision('site', site), actor)
    expect((await act(archive, actor)).rows).toMatchObject([{ result: { already_archived: false } }])
    expect((await act(archive, actor)).rows).toMatchObject([{ result: { already_archived: true } }])
  } finally { await db.exec('rollback') }
})

it('behåller kravet på switching.write när handläggaren vill behålla bytet', async () => {
  const command = "gridex_end_customer_keep_switch_v1($1,$2,$3,'Kunden har flyttat.','customer','archive','Prov')"
  expect((await run(command, member)).error).toBeNull()
  for (const actor of [delegated, outsider]) {
    expect((await run(command, actor)).error).toMatchObject({ code: '42501', message: 'customer_confirmed_switch_permission_denied' })
  }
})

it('prövar handläggaren före avtal, avslag och avbruten process', async () => {
  for (const type of ['withdrawal', 'rejected', 'cancelled']) {
    const command = `gridex_register_customer_lifecycle_decision_v1($1,$2,$3,'${type}','contract','${id(10)}',now(),'Prov')`
    expect((await run(command, outsider)).error?.code).toBe('42501')
    expect((await run(command, member)).error?.code).toBe('P0002')
  }
})

it.each([
  { reason: 'avslutat medlemskap', actor: member, change: `update company_memberships set is_active=false where user_id='${member}'` },
  { reason: 'inbjudan', actor: member, change: `update company_memberships set status='invited' where user_id='${member}'` },
  { reason: 'inaktiv profil', actor: member, change: `update user_profiles set user_status='disabled' where id='${member}'` },
  { reason: 'spärrat konto', actor: member, change: `update auth.users set banned_until=now()+interval '1 day' where id='${member}'` },
  { reason: 'borttaget konto', actor: member, change: `update auth.users set deleted_at=now() where id='${member}'` },
  { reason: 'avslutad plattformsroll', actor: platform, change: `update admin_users set is_active=false where user_id='${platform}'` },
  { reason: 'pausat bolag', actor: member, change: `update companies set status='paused' where id='${company}'` },
  { reason: 'pausat bolag även för plattformsadmin', actor: platform, change: `update companies set status='paused' where id='${company}'` },
])('nekar avslut vid $reason', async ({ actor, change }) => {
  await db.exec(`begin; set local session_replication_role=replica; ${change};
    set local session_replication_role=origin; set local role service_role; set local request.jwt.claims='{"role":"service_role"}'`)
  try {
    await expect(db.query('select public.' + decision('customer', null), [company, customer, actor]))
      .rejects.toMatchObject({ code: '42501', message: 'customer_lifecycle_actor_forbidden' })
  } finally { await db.exec('rollback') }
})

it.each(['customer-archive-atomic','customer-lifecycle-close','customer-lifecycle-decision'])('kör befintligt SQL-prov %s på samma schema', async name => {
  // Den lokala auth-tabellen saknar tre av fälten i utflyttningsprovets konton.
  if (name === 'customer-lifecycle-close') await db.exec(
    'alter table auth.users add column if not exists aud text,add column if not exists role text,add column if not exists updated_at timestamptz')
  const sql = readFileSync('scripts/' + name + '-regression.sql', 'utf8').replace(/^\\set ON_ERROR_STOP on$/m, '')
  try { await db.exec(sql) } catch (error) {
    await db.exec('rollback')
    const failure = error as { message: string; where?: string }
    throw new Error([failure.message, failure.where].join('\n'))
  }
})
