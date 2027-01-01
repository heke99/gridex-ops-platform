import { readFileSync } from 'node:fs'
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, afterEach, beforeAll, beforeEach, expect, it } from 'vitest'
import { createProductionActivationDatabase, MAILBOX } from './helpers/productionActivationDatabase'
import { APPROVER, CLIENT_A, GRIDEX, uid } from './helpers/newBusinessGateDatabase'
import { applyForwardMigration, topLevelStatements } from './helpers/forwardMigration'
import { applyPendingMigrations } from './helpers/pendingMigrations'

let db: PGlite
const route = uid(7201), channel = uid(7202), registry = uid(7203), actor = uid(7204)
const oldCert = uid(7205), newCert = uid(7206)
const migration = '20270120680647_registry_changes_after_approval'
const original = topLevelStatements(readFileSync('supabase/migrations/20270120679507_registry_route_closure_keeps_company_live.sql', 'utf8'))
  .find(sql => sql.startsWith('CREATE OR REPLACE FUNCTION gridex_ediel_readiness.own_configuration_changes_v1('))!
const fixture = (sql: string) => db.exec(`set local session_replication_role=replica; ${sql}; set local session_replication_role=origin`)
const capture = async (id = GRIDEX) => db.query("select public.canonical_capture_ediel_configuration_snapshot($1,null,'prov')", [id])
async function approved(id = GRIDEX) {
  await capture(id)
  await fixture(`with approval as (
    insert into ediel_production_readiness_checks(company_id,status,configuration_snapshot_id)
      select '${id}','ready',id from ediel_configuration_snapshots where company_id='${id}' and payload ? 'active_rule_packs'
      order by snapshot_version desc limit 1 returning id)
    update ediel_production_state set state='live',blocked_reason=null,state_version=8,readiness_check_id=(select id from approval)
      where company_id='${id}';
    update ediel_send_locks set locked=false,locked_reason=null where company_id='${id}';
    update companies set live_ediel_enabled=true,ediel_production_enabled=true,ediel_production_status='live',
      production_status='live',live_blocked_reason=null where id='${id}'`)
}
const status = async (company = GRIDEX) => (await db.query(`
  select s.state, s.blocked_reason, l.locked, c.live_ediel_enabled, gridex_ediel_readiness.pending_own_changes_v1(c.id) pending
  from companies c join ediel_production_state s on s.company_id=c.id join ediel_send_locks l on l.company_id=c.id
  where c.id=$1 and l.environment='production'`, [company])).rows[0]
const live = { state: 'live', blocked_reason: null, locked: false, live_ediel_enabled: true, pending: [] }
const blocked = { state: 'blocked', blocked_reason: 'configuration_changed', locked: true, live_ediel_enabled: false, pending: ['routes'] }

const profile = `insert into ediel_route_profiles(id,company_id,communication_route_id,route_name,environment,message_family,
  sender_ediel_id,receiver_ediel_id,transport_type,is_enabled,is_active,metadata)
  values ('${route}','${GRIDEX}','${channel}','Prov','production','PRODAT','54321','61234','smtp',true,true,'{}')`
const linkChannel = `update communication_routes set auth_config='{"platform_actor_route_id":"${registry}"}' where id='${channel}'`
const linkParty = `insert into company_market_party_routes(company_id,market_party_id,message_family,environment,platform_actor_route_id,
  communication_route_id,route_profile_id,active) values ('${GRIDEX}','${actor}','PRODAT','production','${registry}','${channel}','${route}',true)`
const change = (set: string) => `update ediel_route_profiles set ${set} where id='${route}'`
const renew = change(`receiver_certificate_id='${newCert}'`)

beforeAll(async () => {
  db = await createProductionActivationDatabase()
  await applyPendingMigrations(db, '20270120680647')
  await applyForwardMigration(db, migration)
}, 300_000)
beforeEach(async () => {
  await db.exec('begin')
  await fixture(`
    insert into platform_market_actors(id,name,status,match_status,country_code) values ('${actor}','Nät','active','verified','SE');
    insert into platform_actor_roles(actor_id,actor_role,is_active) values ('${actor}','grid_owner',true);
    insert into platform_actor_identifiers(actor_id,identifier_type,identifier_value,is_verified) values ('${actor}','EdielId','61234',true);
    insert into platform_actor_routes(id,actor_id,message_family,environment,party_id,interchange_party_id,communication_address,is_verified,auto_send_allowed,status,registry_market,communication_type)
      values ('${registry}','${actor}','PRODAT','production','61234','61234','nat@prov.invalid',true,true,'active','EL','smtp');
    insert into communication_routes(id,company_id,route_name,target_system,environment_type,target_email,endpoint)
      values ('${channel}','${GRIDEX}','Prov','ediel','production','nat@prov.invalid','nat@prov.invalid');
    insert into ediel_certificates(id,company_id,certificate_fingerprint,secret_reference,environment,usage,source,owner_ediel_id,has_private_material,is_private_material_available)
      values ('${oldCert}','${GRIDEX}','AB','x','production','outbound_recipient','manual','61234',false,false),
             ('${newCert}','${GRIDEX}','CD','y','production','outbound_recipient','expisoft_ldap','61234',false,false);
    insert into ediel_production_state(company_id,state,state_version) values ('${CLIENT_A}','live',8);
    insert into ediel_send_locks(company_id,environment,lock_key,locked) values ('${CLIENT_A}','production','b',false)`)
  for (const id of [GRIDEX, CLIENT_A]) { await approved(id); expect(await status(id)).toEqual(live) }
})
afterEach(async () => {
  try {
    expect(await status(CLIENT_A)).toEqual(live)
    expect((await db.query('select 1 from ediel_messages union all select 1 from ediel_outbox union all select 1 from outbound_requests')).rows).toEqual([])
  } finally { await db.exec('rollback') }
})
afterAll(async () => { await db?.close() })

// Samma skrivning med föregångaren och med rättningen, utan att provet öppnar bolaget emellan.
async function compare(sql: string) {
  await db.exec('savepoint fore')
  await db.exec(original)
  await db.exec(sql)
  expect(await status()).toEqual(blocked)
  await db.exec('rollback to savepoint fore; release savepoint fore')
  await db.exec(sql)
  expect(await status()).toEqual(live)
}

it('en ny verifierad nätägarväg med registerkopplingen på kommunikationsvägen', async () => {
  await db.exec(linkChannel)
  await compare(profile)
})

it.each([['kommunikationsvägen', linkChannel], ['bolagets koppling', linkParty]])('mottagarcertifikatet förnyas via %s', async (_, link) => {
  await fixture(`${profile}; ${link}; ${change(`receiver_certificate_id='${oldCert}'`)}`)
  await approved()
  await compare(renew)
})

it.each([
  ['okänd avsändare', "sender_ediel_id='99998'"],
  ['egen subadress', "sender_subaddress='NY'"],
  ['annan mottagare', "receiver_ediel_id='61235'"],
  ['annan adress', "receiver_email='okand@prov.invalid'"],
  ['egen brevlåda', `mailbox_id='${MAILBOX}'`],
  ['eget certifikat', `certificate_id='${newCert}'`],
])('ett mottagarbyte tillsammans med %s kräver nytt godkännande', async (_, set) => {
  await fixture(`${profile}; ${linkChannel}; ${change(`receiver_certificate_id='${oldCert}'`)}`)
  await approved()
  await db.exec(change(`receiver_certificate_id='${newCert}',${set}`))
  expect(await status()).toMatchObject({ ...blocked, pending: expect.arrayContaining(['routes']) })
})

it.each([
  ['annan ägare', "owner_ediel_id='61235'"],
  ['okänd ägare', 'owner_ediel_id=null'],
  ['testcertifikat', "environment='test'"],
  ['egen nyckel', 'has_private_material=true'],
  ['handregistrerat', "source='manual'"],
])('förnyelse godtas inte med %s', async (_, set) => {
  await fixture(`${profile}; ${linkParty}; ${change(`receiver_certificate_id='${oldCert}'`)};
    update ediel_certificates set ${set} where id='${newCert}'`)
  await approved()
  await db.exec(renew)
  expect(await status()).toEqual(blocked)
})

it('både registerkopplingar och mottagare måste stämma', async () => {
  await fixture(`${profile}; ${linkParty}; ${change(`receiver_certificate_id='${oldCert}'`)};
    update communication_routes set auth_config='{"platform_actor_route_id":"${uid(7999)}"}' where id='${channel}'`)
  await approved()
  await db.exec(renew)
  expect(await status()).toEqual(blocked)
})

it('en väg stängs utan att övriga stängs och kan inte öppnas utan verifiering', async () => {
  await fixture(`${profile}; ${linkChannel}`)
  await approved()
  await db.exec(`update platform_actor_routes set status='needs_review',is_verified=false,auto_send_allowed=false where id='${registry}'`)
  await db.exec(change('is_enabled=false'))
  expect(await status()).toEqual(live)
  expect((await db.query('select is_enabled from ediel_route_profiles where id=$1', [route])).rows).toEqual([{ is_enabled: false }])
  await db.exec(change('is_enabled=true'))
  expect(await status()).toEqual(blocked)
})

it('en adressändring i registret stoppar kontrollen av just den vägen', async () => {
  await fixture(`
    insert into gridex_registry_import.normalized_batches(source_sha256,records)
      values (encode(sha256('prov'::bytea),'hex'),'[{"edielId":"61234","market":"EL","countryCode":"SE","roles":["grid_owner"]}]');
    insert into gridex_registry_import.batches(source_sha256,normalized_sha256,source_bytes,source_kind,actor_user_id,import_run_id,ui_run_id,result)
      select source_sha256,encode(sha256(convert_to(records::text,'UTF8')),'hex'),'prov','companies_xml','${APPROVER}',gen_random_uuid(),gen_random_uuid(),'{}'
        from gridex_registry_import.normalized_batches;
    insert into gridex_registry_import.market_records(actor_id,market,source_sha256,record_sha256,record)
      select '${actor}','EL',source_sha256,encode(sha256(convert_to((records->0)::text,'UTF8')),'hex'),records->0
        from gridex_registry_import.normalized_batches;
    insert into gridex_registry_import.market_current(actor_id,market,source_sha256)
      select actor_id,market,source_sha256 from gridex_registry_import.market_records;
    insert into gridex_registry_import.route_market_sources(route_id,actor_id,market,source_sha256,record_sha256,wire_tuple)
      select r.id,r.actor_id,m.market,m.source_sha256,m.record_sha256,gridex_registry_import.route_tuple_v1(r)
        from platform_actor_routes r join gridex_registry_import.market_records m using(actor_id);
    insert into gridex_registry_import.route_market_current(route_id,source_sha256)
      select route_id,source_sha256 from gridex_registry_import.route_market_sources`)
  await db.exec(`${linkChannel}; ${profile}; ${renew}`)
  const check = () => db.query<{ status: string }>(
    "select gridex_registry_import.dispatch_source_v1($1,$2,$3,'production','PRODAT',null)->>'status' as status", [GRIDEX, channel, route])
  expect((await check()).rows).toEqual([{ status: 'source_qualified' }])
  await db.exec(`update platform_actor_routes set communication_address='andrad@prov.invalid' where id='${registry}'`)
  await db.exec('savepoint kontroll')
  await expect(check()).rejects.toThrow('ediel_registry_current_el_route_source_required')
  await db.exec('rollback to savepoint kontroll')
  await capture()
  expect(await status()).toEqual(live)
})

it('ett gemensamt mottagarcertifikat kan kopplas utan att bolaget spärras', async () => {
  await fixture(`${profile}; ${linkChannel}; ${change(`receiver_certificate_id='${oldCert}'`)};
    update ediel_certificates set company_id=null,scope='platform_shared' where id='${newCert}'`)
  await approved()
  await compare(renew)
})

it.each([
  ['fel bolag', `update communication_routes set company_id='${CLIENT_A}' where id='${channel}'`],
  ['annan meddelandetyp', `update platform_actor_routes set message_family='UTILTS' where id='${registry}'`],
  ['ingen nätägarroll', `update platform_actor_roles set is_active=false where actor_id='${actor}'`],
  ['okänd adress', `update communication_routes set target_email='annan@prov.invalid' where id='${channel}'`],
  ['inte verifierad', `update platform_actor_routes set is_verified=false where id='${registry}'`],
])('ny väg ger inget undantag med %s', async (_, set) => {
  await fixture(`${linkChannel}; ${set}`)
  await fixture(profile)
  await capture()
  expect(await status()).toEqual(blocked)
})
