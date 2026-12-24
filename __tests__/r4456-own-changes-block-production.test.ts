// r4456: NY.68
// Ägarens beslut 2026-12-24: våra egna systemuppdateringar spärrar inte ett godkänt bolag, men bolagets egna ändringar
// gör det (1.16e). Riktiga tabeller, triggers och funktioner i PGlite mot hela schemat.
import { readFileSync } from 'node:fs'
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { ACTOR_SETTING, PACK, PRODAT_ROUTE, TEST_ROUTE, createProductionActivationDatabase } from './helpers/productionActivationDatabase'
import { CLIENT_A, GRIDEX, uid } from './helpers/newBusinessGateDatabase'

let db: PGlite
const quiet = (sql: string) => db.exec(`set local session_replication_role=replica; ${sql}; set local session_replication_role=origin`)
const capture = async (company = GRIDEX) => (await db.query<{ id: string }>(`select (public.canonical_capture_ediel_configuration_snapshot($1,null,'prov')).id`, [company])).rows[0].id
const read = async <T>(sql: string) => (await db.query<T>(sql)).rows
const state = async (company = GRIDEX) => (await read<{ state: string; reason: string | null; locked: boolean; live: boolean; version: number }>(`select s.state,s.blocked_reason as reason,l.locked,c.live_ediel_enabled as live,s.state_version::int as version
  from ediel_production_state s join companies c on c.id=s.company_id join ediel_send_locks l on l.company_id=c.id and l.environment='production' where s.company_id='${company}'`))[0]
const snapshots = async () => (await read<{ n: number }>(`select count(*)::int as n from ediel_configuration_snapshots where company_id='${GRIDEX}'`))[0].n
const LIVE = { state: 'live', reason: null, locked: false, live: true, version: 8 }
const BLOCKED = { state: 'blocked', reason: 'configuration_changed', locked: true, live: false, version: 9 }

const CERTIFICATE = uid(301), REGISTRY = uid(302), NEW_ROUTE = uid(303), COMMUNICATION = uid(304), REGISTRY_ACTOR = uid(305)
const NEW_PACK = `insert into ediel_rule_packs(market,family,guide_version,guide_revision,unh_association_code,valid_from,status,source_document,source_hash) values ('electricity','APERAK','9','9','X','2026-01-01','active','prov','${'7'.repeat(64)}')`
const registryRoute = (sender = '54321', extra = '') => `insert into ediel_route_profiles(id,company_id,communication_route_id,route_name,environment,message_family,sender_ediel_id,receiver_ediel_id,is_enabled,is_active,metadata${extra ? ',mailbox_id' : ''})
  values ('${NEW_ROUTE}','${GRIDEX}','${COMMUNICATION}','Nytt nät','production','PRODAT','${sender}','61234',true,true,'{"platform_actor_route_id":"${REGISTRY}"}'${extra})`
const certificate = (source: string, own: boolean) => `insert into ediel_certificates(id,company_id,certificate_fingerprint,secret_reference,environment,usage,source,has_private_material,is_private_material_available) values ('${CERTIFICATE}','${GRIDEX}','AB','x','production','outbound_recipient','${source}',${own},${own})`

beforeAll(async () => {
  db = await createProductionActivationDatabase()
  await db.exec(`set session_replication_role=replica;
    insert into platform_actor_routes(id,actor_id,message_family,environment,party_id,interchange_party_id,communication_address,is_verified,auto_send_allowed,status) values ('${REGISTRY}','${REGISTRY_ACTOR}','PRODAT','production','61234','61234','nat@nat.test',true,true,'active');
    insert into communication_routes(id,company_id,route_name,target_system,environment_type) values ('${COMMUNICATION}','${GRIDEX}','Nytt nät','ediel','production');
    insert into ediel_production_state(company_id,state,state_version) values ('${CLIENT_A}','live',8);
    insert into ediel_send_locks(company_id,environment,lock_key,locked) values ('${CLIENT_A}','production','b',false);
    set session_replication_role=origin`)
  for (const company of [GRIDEX, CLIENT_A]) await capture(company)
  await db.exec(`set session_replication_role=replica; update ediel_production_state set state='live',blocked_reason=null,state_version=8;
    update ediel_send_locks set locked=false,locked_reason=null; update companies set live_ediel_enabled=true,ediel_production_enabled=true,ediel_production_status='live',production_status='live',live_blocked_reason=null; set session_replication_role=origin`)
}, 300_000)
afterAll(async () => { await db?.close() })
beforeEach(async () => { await db.exec('begin') })
afterEach(async () => { await db.exec('rollback') })

describe('systemets uppgifter spärrar inte', () => {
  it.each([
    ['ett nytt regelpaket', NEW_PACK],
    ['ett ändrat regelpaket', `update ediel_rule_packs set guide_revision='2' where id='${PACK}'`],
    ['en ny regelversion', `insert into ediel_rule_versions(message_family,message_code,version_code,status) values ('PRODAT','Z03','prov','active')`],
    ['en ändrad meddelandeprofil', `update ediel_message_profiles set profile='{"a":1}' where message_code='Z03'`],
    ['en ny regelprofil för bolaget', `set local session_replication_role=replica; insert into ediel_rule_profiles(id,company_id,profile_key,message_family,profile_name) values ('${uid(310)}','${GRIDEX}','prov','PRODAT','Prov'); set local session_replication_role=origin;
      insert into ediel_rule_profile_versions(company_id,rule_profile_id,profile_key,version,status,checksum,rules) values ('${GRIDEX}','${uid(310)}','prov','1','active','${'8'.repeat(64)}','{}')`],
  ])('%s sparas som en ny bild, och bolaget är kvar i drift', async (_, sql) => {
    const before = await snapshots()
    await db.exec(sql)
    expect(await snapshots()).toBe(before + 1)
    expect(await state()).toEqual(LIVE)
    expect(await state(CLIENT_A)).toMatchObject({ state: 'live' })
    // Bilden är sparad och är den som gäller.
    expect(await read(`select s.configuration_snapshot_id=(select id from ediel_configuration_snapshots where company_id='${GRIDEX}' order by snapshot_version desc limit 1) as current from ediel_production_state s where company_id='${GRIDEX}'`)).toEqual([{ current: true }])
  })

  it('en rutt ur nätägarregistret, mottagarens certifikat och registrets ändringar', async () => {
    await db.exec(registryRoute()); await db.exec(certificate('expisoft_ldap', false))
    await db.exec(`update ediel_route_profiles set receiver_certificate_id='${CERTIFICATE}' where id='${NEW_ROUTE}'`)
    await db.exec(`update platform_actor_routes set party_id='61235',interchange_party_id='61235' where id='${REGISTRY}'; update ediel_route_profiles set receiver_ediel_id='61235' where id='${NEW_ROUTE}'`)
    expect(await state()).toEqual(LIVE)
    expect(await snapshots()).toBeGreaterThan(3)
  })

  it('uppgifter för testmiljön, och en skrivning som inte ändrar något', async () => {
    await db.exec(`update ediel_route_profiles set receiver_ediel_id='91100' where id='${TEST_ROUTE}'; update ediel_mailboxes set last_polled_at=now(); update ediel_route_profiles set updated_at=now() where id='${PRODAT_ROUTE}'`)
    expect(await state()).toEqual(LIVE)
  })
})

describe('bolagets egna uppgifter spärrar', () => {
  it.each([
    ['Ediel-id', 'actor_profiles', `update ediel_actor_settings set ediel_id='54322',actor_ediel_id='54322' where id='${ACTOR_SETTING}'`],
    ['subadress', 'actor_profiles', `update ediel_actor_settings set sender_subaddress='NY' where id='${ACTOR_SETTING}'`],
    ['avsändare på en rutt', 'routes', `update ediel_route_profiles set sender_ediel_id='54322' where id='${PRODAT_ROUTE}'`],
    ['mottagare på en egen rutt', 'routes', `update ediel_route_profiles set receiver_ediel_id='61234' where id='${PRODAT_ROUTE}'`],
    ['en borttagen rutt', 'routes', `delete from ediel_route_profiles where id='${PRODAT_ROUTE}'`],
    ['en egen brevlåda', 'mailboxes', `insert into ediel_mailboxes(company_id,environment,mailbox_name,email_address,is_active) values ('${GRIDEX}','production','Egen','egen@bolag.test',true)`],
    ['ett eget certifikat', 'certificates', certificate('manual', true)],
    ['ett certifikat med privat nyckel som utges för att vara mottagarens', 'certificates', certificate('expisoft_ldap', true)],
    ['en registerrutt med en okänd avsändare', 'routes', registryRoute('99999')],
    ['en registerrutt med en egen brevlåda', 'routes', registryRoute('54321', `,'${uid(41)}'`)],
  ])('%s', async (_, part, sql) => {
    await db.exec(sql)
    expect(await state()).toEqual(BLOCKED)
    expect(await state(CLIENT_A)).toMatchObject({ state: 'live', locked: false })
    expect(await read(`select metadata->'changed' as changed from ediel_go_live_events where event_type='configuration_change_blocked' and company_id='${GRIDEX}'`)).toEqual([{ changed: [part] }])
    expect(await read(`select after_state->>'state' as state,reason from canonical_audit_events where company_id='${GRIDEX}'`)).toEqual([{ state: 'blocked', reason: 'configuration_changed' }])
  })

  it('en egen ändring som sparas samtidigt som systemets', async () => {
    // Bolagskortet har ingen egen trigger. Ändringen följer med nästa bild, här när ett regelpaket läggs till.
    await db.exec(`update companies set production_ediel_id='54322' where id='${GRIDEX}'`)
    await db.exec(NEW_PACK)
    expect(await state()).toEqual(BLOCKED)
    expect(await state(CLIENT_A)).toMatchObject({ state: 'live' })
  })

  it('en registerrutt som pekas om till en mottagare utanför registret', async () => {
    await db.exec(registryRoute()); expect(await state()).toEqual(LIVE)
    await db.exec(`update ediel_route_profiles set receiver_ediel_id='77777' where id='${NEW_ROUTE}'`)
    expect(await state()).toEqual(BLOCKED)
  })

  it('ett pausat bolag förblir pausat', async () => {
    await quiet(`update ediel_production_state set state='paused' where company_id='${GRIDEX}'`)
    await db.exec(`update ediel_actor_settings set sender_subaddress='NY' where id='${ACTOR_SETTING}'`)
    expect((await state()).state).toBe('paused')
  })
})

it('uppgifter som går tillbaka till ett tidigare läge ger en ny gällande bild, och ett rolltest gör den inte inaktuell', async () => {
  const first = await capture()
  await db.exec(`update ediel_rule_packs set guide_revision='2' where id='${PACK}'`)
  await db.exec(`update ediel_rule_packs set guide_revision='1' where id='${PACK}'`)
  const current = await capture()
  expect(current).not.toBe(first)
  const blockers = async () => (await read<{ b: string[] }>(`select public.canonical_company_readiness('${GRIDEX}','${current}')->'blockers' as b`))[0].b
  expect(await blockers()).not.toContain('configuration_snapshot_stale')
  await db.exec(`insert into ediel_configuration_snapshots(company_id,snapshot_version,payload,configuration_hash,reason) values ('${GRIDEX}',99,'{"test_context":{}}','${'e'.repeat(64)}','rolltest')`)
  expect(await capture()).toBe(current)
  expect(await blockers()).not.toContain('configuration_snapshot_stale')
  expect(await state()).toEqual(LIVE)
})

describe('migreringen över de kända formerna av bildfunktionen', () => {
  const NAME = 'public.canonical_capture_ediel_configuration_snapshot_v1_unchecked'
  const migration = readFileSync('supabase/migrations/20261231880000_ediel_own_changes_block_production.sql', 'utf8')
  const body = (file: string) => readFileSync(`supabase/migrations/${file}.sql`, 'utf8').match(/^create or replace function public\.canonical_capture_ediel_configuration_snapshot_v1_unchecked\([\s\S]*?^\$\$;/m)![0]
  const form = async () => (await read<{ h: string }>(`select md5(prosrc) as h from pg_proc where oid='${NAME}(uuid,uuid,text)'::regprocedure`))[0].h

  it.each(['20260903162000_ediel_tenant_readiness_revalidation', '20260930145202_ediel_scoped_capability_readiness'])('ersätter formen från %s', async (file) => {
    const wanted = await form()
    await db.exec(body(file)); expect(await form()).not.toBe(wanted)
    await db.exec(migration)
    expect(await form()).toBe(wanted)
  })

  it('stannar vid en okänd form', async () => {
    await db.exec(body('20260930145202_ediel_scoped_capability_readiness').replace('company_id_required', 'okand_andring'))
    await expect(db.exec(migration)).rejects.toThrow('configuration_snapshot_predecessor_required')
  })
})
