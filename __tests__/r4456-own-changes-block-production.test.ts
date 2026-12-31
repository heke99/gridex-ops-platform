// r4456: NY.68
// Ägarens beslut 2026-12-24: våra egna systemuppdateringar spärrar inte ett godkänt bolag, men bolagets egna ändringar
// gör det (1.16e). Riktiga tabeller, triggers och funktioner i PGlite mot hela schemat.
import { readFileSync } from 'node:fs'
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { ACTOR_SETTING, MAILBOX, PACK, PRODAT_ROUTE, TEST_ROUTE, UTILTS_ROUTE, createProductionActivationDatabase } from './helpers/productionActivationDatabase'
import { CLIENT_A, GRIDEX, uid } from './helpers/newBusinessGateDatabase'
import { applyForwardMigration } from './helpers/forwardMigration'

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
  await applyForwardMigration(db, '20270120679507_registry_route_closure_keeps_company_live')
  await applyForwardMigration(db, '20270120680242_reopened_route_keeps_registry_link')
  // Den tidigare sökningen behålls bara här, som facit för den snabbare.
  await db.exec(`do $$ begin execute replace(pg_get_functiondef('gridex_ediel_readiness.approved_snapshot_v1(uuid)'::regprocedure),'approved_snapshot_v1(','approved_snapshot_before('); end $$`)
  await applyForwardMigration(db, '20270120680243_approved_snapshot_reads_one_row')
  await db.exec(`set session_replication_role=replica;
    insert into platform_actor_routes(id,actor_id,message_family,environment,party_id,interchange_party_id,communication_address,is_verified,auto_send_allowed,status) values ('${REGISTRY}','${REGISTRY_ACTOR}','PRODAT','production','61234','61234','nat@nat.test',true,true,'active');
    insert into communication_routes(id,company_id,route_name,target_system,environment_type,target_email,endpoint) values ('${COMMUNICATION}','${GRIDEX}','Nytt nät','ediel','production','nat@nat.test','nat@nat.test');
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

  it('ett certifikat som ruttens certificate_id pekar ut är bolagets eget, även när det är märkt som mottagarens', async () => {
    await quiet(`${certificate('expisoft_ldap', false)}; update ediel_route_profiles set certificate_id='${CERTIFICATE}' where id='${PRODAT_ROUTE}'`)
    await capture(); await approved()
    await db.exec(`update ediel_certificates set certificate_fingerprint='CD' where id='${CERTIFICATE}'`)
    expect(await state()).toMatchObject({ state: 'blocked' }); expect(await changed()).toEqual(['certificates'])
  })

  it('ett eget certifikat som märks om till mottagarens i samma ändring', async () => {
    await quiet(certificate('manual', false)); await capture(); await approved()
    await db.exec(`update ediel_certificates set source='expisoft_ldap',certificate_fingerprint='CD' where id='${CERTIFICATE}'`)
    expect(await state()).toMatchObject({ state: 'blocked' }); expect(await changed()).toEqual(['certificates'])
  })
})

/** Bolaget godkänns med den bild som gäller nu, utan att läget i övrigt ändras. */
async function approved(company = GRIDEX) {
  await quiet(`with c as (insert into ediel_production_readiness_checks(company_id,status,configuration_snapshot_id) select '${company}','ready',id from ediel_configuration_snapshots where company_id='${company}' and payload ? 'active_rule_packs' order by snapshot_version desc limit 1 returning id)
    update ediel_production_state set readiness_check_id=(select id from c),state='live',blocked_reason=null where company_id='${company}'`)
}
const changed = async (company = GRIDEX) => (await read<{ c: string[] }>(`select gridex_ediel_readiness.pending_own_changes_v1('${company}') as c`))[0].c
const communication = (route: string) => route.replace(/^0{8}/, '00000001')

describe('mottagarens adress', () => {
  it.each([
    ['kommunikationsruttens adress', `update communication_routes set target_email='annan@okand.test' where id='${communication(PRODAT_ROUTE)}'`],
    ['kommunikationsruttens adress när target_email är tom', `update communication_routes set endpoint='annan@okand.test' where id='${communication(PRODAT_ROUTE)}'`],
    ['ruttens smtp_to', `update ediel_route_profiles set smtp_to='annan@okand.test' where id='${PRODAT_ROUTE}'`],
    ['ruttens receiver_email', `update ediel_route_profiles set receiver_email='annan@okand.test' where id='${UTILTS_ROUTE}'`],
    ['en registerrutt till en adress som registret inte har', `${registryRoute()}; update communication_routes set target_email='annan@okand.test' where id='${COMMUNICATION}'`],
    ['en ny registerrutt som redan har en annan adress', `update communication_routes set target_email='annan@okand.test' where id='${COMMUNICATION}'; ${registryRoute()}`],
  ])('%s spärrar', async (_, sql) => {
    await db.exec(sql)
    expect(await state()).toEqual(BLOCKED); expect(await changed()).toEqual(['routes'])
    expect(await state(CLIENT_A)).toMatchObject({ state: 'live', locked: false })
  })

  it('en kommunikationsrutt utan bolag spärrar de bolag som använder den', async () => {
    await quiet(`update communication_routes set company_id=null where id='${communication(PRODAT_ROUTE)}'`)
    await db.exec(`update communication_routes set target_email='annan@okand.test' where id='${communication(PRODAT_ROUTE)}'`)
    expect(await state()).toEqual(BLOCKED); expect(await state(CLIENT_A)).toMatchObject({ state: 'live' })
  })

  it('registrets nya adress spärrar inte när systemet hämtar den', async () => {
    await db.exec(registryRoute())
    await db.exec(`update platform_actor_routes set communication_address='ny@nat.test' where id='${REGISTRY}'`)
    // Ett regelpaket mellan registrets ändring och hämtningen ändrar inget för bolaget.
    await db.exec(NEW_PACK)
    await db.exec(`update communication_routes set target_email='ny@nat.test',endpoint='ny@nat.test' where id='${COMMUNICATION}'`)
    await db.exec(`update ediel_route_profiles set smtp_to='ny@nat.test',receiver_email='ny@nat.test' where id='${NEW_ROUTE}'`)
    expect(await state()).toEqual(LIVE)
  })
})

describe('en nätägare vars registerrad har spärrats eller ersatts', () => {
  const HELD = `update platform_actor_routes set is_verified=false,status='needs_review',auto_send_allowed=false where id='${REGISTRY}'`
  const change = (set: string) => `update ediel_route_profiles set ${set} where id='${NEW_ROUTE}'`
  beforeEach(async () => { await db.exec(registryRoute()); await db.exec(HELD); expect(await state()).toEqual(LIVE) })

  it.each(['is_enabled=false', 'is_active=false', 'is_enabled=false,is_active=false'])('vägen stängs med %s och bolaget är kvar i drift', async (set) => {
    await db.exec(change(set))
    expect(await state()).toEqual(LIVE); expect(await changed()).toEqual([])
    // En senare systemuppdatering ändrar inte det.
    await db.exec(NEW_PACK); expect(await state()).toEqual(LIVE)
  })

  it.each([
    ['avsändare', `sender_ediel_id='54322'`], ['avsändarens subadress', `sender_subaddress='NY'`], ['brevlåda', `mailbox_id='${uid(41)}'`], ['transport', `transport_profile_id='${uid(311)}'`],
    ['eget certifikat', `certificate_id='${uid(312)}'`], ['mottagare', `receiver_ediel_id='77777'`], ['adress', `receiver_email='annan@okand.test'`],
  ])('%s som ändras i samma skrivning spärrar', async (_, set) => {
    await quiet(`alter table ediel_route_profiles drop constraint if exists ediel_route_profiles_transport_profile_id_fkey`)
    await quiet(change(`is_enabled=false,${set}`)); await capture()
    expect(await state()).toEqual(BLOCKED); expect(await changed()).toEqual(['routes'])
    expect(await state(CLIENT_A)).toMatchObject({ state: 'live', locked: false })
  })

  it('vägen öppnas igen utan att registret har verifierat den', async () => {
    await db.exec(change('is_enabled=false')); expect(await state()).toEqual(LIVE)
    await db.exec(change('is_enabled=true')); expect(await state()).toEqual(BLOCKED)
  })

  describe('när vägen ingår i den godkända bilden', () => {
    beforeEach(async () => {
      await quiet(`update platform_actor_routes set is_verified=true,status='active' where id='${REGISTRY}'`)
      await capture(); await approved(); await quiet(HELD)
      await db.exec(change('is_enabled=false')); expect((await state()).state).toBe('live')
    })
    it('spärras bolaget när vägen öppnas igen utan verifiering, även vid nästa bild', async () => {
      await db.exec(change('is_enabled=true'))
      expect(await state()).toMatchObject({ state: 'blocked', locked: true }); expect(await changed()).toEqual(['routes'])
      await db.exec(NEW_PACK); expect(await changed()).toEqual(['routes'])
      expect(await state(CLIENT_A)).toMatchObject({ state: 'live', locked: false })
      // Stängs den igen, eller verifieras den, finns inget kvar att godkänna.
      await db.exec(change('is_enabled=false')); expect(await changed()).toEqual([])
    })
    it.each([
      ['kommunikationsvägen', `update communication_routes set auth_config='{"platform_actor_route_id":"${REGISTRY}"}' where id='${COMMUNICATION}'`],
      ['bolagets koppling', `insert into company_market_party_routes(company_id,market_party_id,message_family,environment,platform_actor_route_id,communication_route_id,route_profile_id,active)
        values ('${GRIDEX}','${REGISTRY_ACTOR}','PRODAT','production','${REGISTRY}','${COMMUNICATION}','${NEW_ROUTE}',false)`],
    ])('spärras bolaget när märkningen tas bort från den stängda vägen och den öppnas igen: registret syns i %s', async (_, link) => {
      await quiet(link)
      await db.exec(change(`metadata=metadata-'platform_actor_route_id'`)); expect((await state()).state).toBe('live')
      await db.exec(change('is_enabled=true'))
      expect((await state()).state).toBe('blocked'); expect(await changed()).toEqual(['routes'])
      await db.exec(NEW_PACK); expect(await changed()).toEqual(['routes'])
    })
    it('spärras bolaget också när vägen öppnas i två steg', async () => {
      await db.exec(change('is_active=false')); await db.exec(change('is_enabled=true')); expect((await state()).state).toBe('live')
      await db.exec(change('is_active=true')); expect((await state()).state).toBe('blocked')
    })
    it('är bolaget kvar i drift när registret har verifierat vägen före öppningen, och när raden senare spärras igen', async () => {
      await quiet(`update platform_actor_routes set is_verified=true,status='active' where id='${REGISTRY}'`)
      await db.exec(change('is_enabled=true')); expect((await state()).state).toBe('live')
      await quiet(HELD); await db.exec(NEW_PACK); expect((await state()).state).toBe('live'); expect(await changed()).toEqual([])
    })
  })

  it('en väg till en annan mottagare än registerradens räknas inte som registrets när den stängs', async () => {
    await quiet(`update ediel_route_profiles set receiver_ediel_id='77777' where id='${NEW_ROUTE}'`); await capture(); await approved()
    await db.exec(change('is_enabled=false')); expect((await state()).state).toBe('blocked')
  })

  it('vägen öppnas igen när registret har verifierat den', async () => {
    await db.exec(change('is_enabled=false'))
    await quiet(`update platform_actor_routes set is_verified=true,status='active' where id='${REGISTRY}'`)
    await db.exec(change('is_enabled=true')); expect(await state()).toEqual(LIVE)
  })

  it('en egen väg utan koppling till registret som stängs spärrar som förut', async () => {
    await db.exec(`update ediel_route_profiles set is_enabled=false where id='${PRODAT_ROUTE}'`)
    expect(await state()).toEqual(BLOCKED); expect(await changed()).toEqual(['routes'])
  })
})

describe('mottagarens certifikat förnyas', () => {
  const OLD = uid(313)
  const old = certificate('manual', false).replace(CERTIFICATE, OLD)
  beforeEach(async () => {
    await quiet(`${old}; ${registryRoute()}; update ediel_route_profiles set receiver_certificate_id='${OLD}' where id in ('${NEW_ROUTE}','${PRODAT_ROUTE}'); ${certificate('expisoft_ldap', false)}; update ediel_certificates set owner_ediel_id='61234' where id='${CERTIFICATE}'`)
    await capture(); await approved()
  })
  const link = (route: string, id: string) => db.exec(`update ediel_route_profiles set receiver_certificate_id='${id}' where id='${route}'`)

  it('ett hämtat certifikat ersätter ett handregistrerat på en registerväg', async () => {
    await link(NEW_ROUTE, CERTIFICATE)
    expect((await state()).state).toBe('live'); expect(await changed()).toEqual([])
  })
  it.each([
    ['ett annat handregistrerat certifikat läggs in på registervägen', async () => { await quiet(old.replace(OLD, uid(314))); await link(NEW_ROUTE, uid(314)) }],
    ['ett hämtat certifikat som är utfärdat till någon annan läggs in', async () => { await quiet(`update ediel_certificates set owner_ediel_id='77777' where id='${CERTIFICATE}'`); await link(NEW_ROUTE, CERTIFICATE) }],
    ['ett hämtat certifikat utan känd ägare läggs in', async () => { await quiet(`update ediel_certificates set owner_ediel_id=null where id='${CERTIFICATE}'`); await link(NEW_ROUTE, CERTIFICATE) }],
    ['en egen väg byter certifikat', () => link(PRODAT_ROUTE, CERTIFICATE)],
    ['bolagets eget certifikat byts på registervägen', () => db.exec(`update ediel_route_profiles set receiver_certificate_id='${CERTIFICATE}',certificate_id='${CERTIFICATE}' where id='${NEW_ROUTE}'`)],
  ])('%s spärrar', async (_, act) => {
    await act()
    expect((await state()).state).toBe('blocked'); expect(await changed()).toContain('routes')
  })
})

describe('en egen ändring som görs när bolaget inte är i drift', () => {
  const change = `update communication_routes set target_email='annan@okand.test' where id='${communication(PRODAT_ROUTE)}'`
  it('spärrar när ett avstängt bolag öppnas igen, även om systemet har ändrat sitt emellan', async () => {
    await quiet(`update companies set status='suspended' where id='${GRIDEX}'`)
    await db.exec(change); await db.exec(NEW_PACK)
    expect((await state()).state).toBe('live')
    await db.exec(`update companies set status='active' where id='${GRIDEX}'`)
    expect(await state()).toEqual(BLOCKED); expect(await changed()).toEqual(['routes'])
  })

  it('ett avstängt bolag utan egen ändring öppnas som förut', async () => {
    await quiet(`update companies set status='suspended' where id='${GRIDEX}'`)
    await db.exec(NEW_PACK); await db.exec(`update companies set status='active' where id='${GRIDEX}'`)
    expect(await state()).toEqual(LIVE)
  })

  it.each(['paused', 'blocked'])('väntar tills bolaget godkänns på nytt när läget är %s', async (current) => {
    await quiet(`update ediel_production_state set state='${current}' where company_id='${GRIDEX}'`)
    await db.exec(change); await db.exec(NEW_PACK)
    expect((await state()).state).toBe(current); expect(await changed()).toEqual(['routes'])
    // Kommer bolaget i drift utan ett nytt godkännande spärras det vid nästa bild.
    await quiet(`update ediel_production_state set state='live' where company_id='${GRIDEX}'`)
    await db.exec(`update ediel_rule_packs set guide_revision='3' where id='${PACK}'`)
    expect((await state()).state).toBe('blocked')
    await approved(); expect(await changed()).toEqual([])
    await db.exec(`update ediel_rule_packs set guide_revision='4' where id='${PACK}'`)
    expect((await state()).state).toBe('live')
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
  const body = (file: string) => readFileSync(`supabase/migrations/${file}.sql`, 'utf8').match(/^create or replace function public\.canonical_capture_ediel_configuration_snapshot_v1_unchecked\([\s\S]*?^(?:end )?\$\$;/mi)![0]
  /** Databasen som den ser ut före migreringen: bilden saknar de nya fälten och bolaget är i drift med den. */
  async function before() {
    await quiet(`delete from ediel_configuration_snapshots; drop trigger canonical_snapshot_communication_routes on communication_routes; update ediel_production_state set state='blocked' where company_id='${GRIDEX}'`)
    await db.exec(body('20260930145202_ediel_scoped_capability_readiness')); await capture(); await approved()
  }

  it('den första bilden efter migreringen spärrar ingen, men nästa ändring av adressen gör det', async () => {
    await before(); await db.exec(migration)
    expect(await state()).toMatchObject({ state: 'live', locked: false })
    expect(await read(`select own_changes from ediel_configuration_snapshots where company_id='${GRIDEX}' order by snapshot_version desc limit 1`)).toEqual([{ own_changes: [] }])
    await db.exec(`update communication_routes set target_email='annan@okand.test' where id='${communication(PRODAT_ROUTE)}'`)
    expect((await state()).state).toBe('blocked')
  })

  it('en egen ändring som ingen godkände före migreringen syns i den första bilden', async () => {
    await before()
    // Formen som aldrig spärrade tog en ny bild utan att säga till.
    await db.exec(`update ediel_route_profiles set mailbox_id=null where id='${PRODAT_ROUTE}' and mailbox_id='${MAILBOX}'`)
    expect((await state()).state).toBe('live')
    await db.exec(migration)
    expect((await state()).state).toBe('blocked'); expect(await changed()).toEqual(['routes'])
  })

  const form = async () => (await read<{ h: string }>(`select md5(prosrc) as h from pg_proc where oid='${NAME}(uuid,uuid,text)'::regprocedure`))[0].h

  it.each(['20260903162000_ediel_tenant_readiness_revalidation', '20260930145202_ediel_scoped_capability_readiness'])('ersätter formen från %s', async (file) => {
    // Senare migreringar (20270120679503 och 20270120679505) ändrar funktionen igen. Här jämförs filens egen form.
    await db.exec(body('20261231880000_ediel_own_changes_block_production'))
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

it('hittar samma godkända bild som den tidigare sökningen, även när äldre bilder saknar fält', async () => {
  const ids = async () => (await read<{ now: string | null; before: string | null }>(`select (gridex_ediel_readiness.approved_snapshot_v1(c)).id now,(gridex_ediel_readiness.approved_snapshot_before(c)).id before
    from unnest(array['${GRIDEX}','${CLIENT_A}','${uid(9998)}']::uuid[]) c`))
  await db.exec(NEW_PACK)
  const first = await ids()
  expect(first.map(row => row.now)).toEqual(first.map(row => row.before)); expect(first[0].now).not.toBeNull(); expect(first[2].now).toBeNull()
  // Den äldsta bilden är ett rolltest eller saknar de nyare fälten, och kontrollen vid godkännandet pekar på en senare bild.
  for (const change of [`payload=payload-'own_fields_version'`, `payload=payload-'active_rule_packs'`]) {
    await db.exec(`savepoint fall; set local session_replication_role=replica; update ediel_configuration_snapshots set ${change} where company_id='${GRIDEX}' and id='${first[0].now}'`)
    const next = await ids()
    expect(next.map(row => row.now)).toEqual(next.map(row => row.before))
    await db.exec('rollback to savepoint fall')
  }
})
