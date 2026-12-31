// Bolagets Ediel-förberedelser mot hela databasschemat: certifikat, leveransstart, giltighetstid, profiler, rutter och balansansvarig.
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { applyForwardMigration } from './helpers/forwardMigration'
import { begin, CLIENT_A, CLIENT_B, createEdielTestDatabase, nextId, OUTSIDER, refusal, REGISTRAR, rollback, seed } from './helpers/edielTestRunDatabase'

let db: PGlite
const rows = async <T>(sql: string, params: unknown[] = []) => (await db.query<T>(sql, params)).rows
const value = async <T>(sql: string, params: unknown[] = []) => (await rows<{ v: T }>(sql, params))[0].v

beforeAll(async () => {
  db = await createEdielTestDatabase()
  for (const name of ['20270120679503_ediel_company_readiness_repairs', '20270120679504_ediel_wizard_and_brp_single_switch', '20270120679505_ediel_test_and_route_references']) await applyForwardMigration(db, name)
}, 300_000)
afterAll(async () => { await db.close() })
beforeEach(() => begin(db))
afterEach(() => rollback(db))

describe('certifikatens status', () => {
  const refresh = async (status: string, validTo: string) => {
    const id = nextId()
    await seed(db, `insert into platform_actor_certificates(id,environment,status,fingerprint_sha256,valid_to) values ('${id}','production','${status}','ab12','${validTo}')`)
    await db.query('select gridex_refresh_actor_certificate_statuses()')
    return value<string>('select status as v from platform_actor_certificates where id=$1', [id])
  }
  it.each(['invalid', 'mismatch'])('ett underkänt certifikat (%s) blir inte godkänt av nattkörningen', async (status) => {
    expect(await refresh(status, '2099-01-01')).toBe(status)
  })
  it.each([['unknown', '2099-01-01', 'valid'], ['valid', '2020-01-01', 'expired'], ['expires_soon', '2099-01-01', 'valid']])('övriga räknas om som förut (%s, %s)', async (status, to, expected) => {
    expect(await refresh(status, to)).toBe(expected)
  })
})

describe('leveransstarternas räkning', () => {
  it('räknar klara, stoppade och kvarhållna var för sig', async () => {
    const outcomes = ['activated', 'already_completed', 'waiting', 'blocked']
    await db.exec(`create table public.prov_utfall(id uuid,utfall text); create or replace function public.gridex_finalize_supplier_switch_activation(p_company_id uuid,p_request_id uuid,p_actor_user_id uuid) returns jsonb language sql as
      $$ select jsonb_build_object('status',r.utfall) from public.prov_utfall r where r.id=$2 $$`)
    // Bara räkningen provas här; spårningen av riktiga ändringar har egna prov.
    await db.exec('alter table supplier_switch_requests disable trigger user')
    const required = await rows<{ column_name: string; data_type: string }>(`select column_name,data_type from information_schema.columns where table_schema='public' and table_name='supplier_switch_requests' and is_nullable='NO' and column_default is null`)
    for (const outcome of outcomes) {
      const row: Record<string, string> = { ...Object.fromEntries(required.map((c) => [c.column_name, c.data_type === 'uuid' ? nextId() : c.data_type === 'text' ? 'x' : '2026-01-01'])),
        id: nextId(), company_id: CLIENT_A, customer_id: nextId(), status: 'accepted', inbound_z04_message_id: nextId(), requested_start_date: '2026-01-01', confirmed_start_date: '2026-01-01' }
      await db.exec('set session_replication_role=replica')
      await db.query(`insert into supplier_switch_requests(${Object.keys(row).join(',')}) values (${Object.keys(row).map((_, n) => `$${n + 1}`).join(',')})`, Object.values(row))
      await db.exec('set session_replication_role=origin')
      await db.query('insert into prov_utfall values ($1,$2)', [row.id, outcome])
    }
    const result = await value<Record<string, unknown>>('select gridex_process_ready_supplier_switch_activations($1) as v', [REGISTRAR])
    expect(result).toMatchObject({ scanned: 4, activated: 1, alreadyCompleted: 1, waiting: 1, blocked: 1, failed: 0, ready: 2, held: 2 })
  })
})

const save = (change: Record<string, unknown>, company = CLIENT_A) => db.query('select canonical_save_ediel_actor_profile($1)', [JSON.stringify({
  company_id: company, actor_role: 'supplier', actor_user_id: REGISTRAR, idempotency_key: `prov:${nextId()}`, production_ediel_id: '11001', ...change })])
const profile = (company = CLIENT_A) => value<string | null>(`select (select id from ediel_actor_settings where company_id=$1 and environment='production' and is_active) as v`, [company])
const addRoute = async (actor: string, change: { company?: string; sender?: string } = {}) => {
  const id = nextId()
  await seed(db, `insert into ediel_route_profiles(id,company_id,environment,sender_ediel_id,receiver_ediel_id,message_family,actor_setting_id,is_active,is_enabled) values ('${id}','${change.company ?? CLIENT_A}','production','${change.sender ?? '11001'}','20002','PRODAT','${actor}',true,true)`)
  return id
}
const owner = (route: string) => value<string | null>('select actor_setting_id as v from ediel_route_profiles where id=$1', [route])

describe('en aktörsprofil som slås på igen', () => {
  it('tar med sina egna rutter och sparar en bild av det', async () => {
    await save({})
    const first = (await profile())!
    const mine = await addRoute(first), otherId = await addRoute(first, { sender: '99999' }), foreign = await addRoute(first, { company: CLIENT_B })
    await save({ production_ediel_id: null })
    expect(await profile()).toBeNull()
    await save({})
    const second = (await profile())!
    expect(second).not.toBe(first)
    expect(await owner(mine)).toBe(second)
    // En rutt med annat id och en rad hos ett annat bolag rörs inte.
    expect([await owner(otherId), await owner(foreign)]).toEqual([first, first])
    const latest = await value<string>('select payload::text as v from ediel_configuration_snapshots where company_id=$1 order by snapshot_version desc limit 1', [CLIENT_A])
    expect(latest).toContain(second)
  })
  it('en vanlig sparning lämnar rutterna orörda', async () => {
    await save({})
    const first = (await profile())!, route = await addRoute(first)
    await save({ production_mailbox: 'ny@bolag.test' })
    expect([await profile(), await owner(route)]).toEqual([first, first])
  })
})

describe('giltighetstid i bolagets förberedelser', () => {
  const blockers = () => value<string[]>(`select canonical_company_readiness($1)->'blockers' as v`, [CLIENT_A])
  beforeEach(async () => { await save({}); await addRoute((await profile())!) })
  it('gällande profil och rutt räknas', async () => {
    const found = await blockers()
    for (const code of ['production_profile_identity_ambiguous', 'production_profile_identity_missing', 'production_route_missing']) expect(found).not.toContain(code)
  })
  it.each(["valid_to='2020-01-01'", "valid_from='2099-01-01'"])('en profil utanför sin giltighetstid räknas inte (%s)', async (set) => {
    await seed(db, `update ediel_actor_settings set ${set} where environment='production'`)
    expect(await blockers()).toContain('production_profile_identity_ambiguous')
  })
  it.each(["valid_to=now()-interval '1 day'", "valid_from=now()+interval '1 day'"])('en rutt utanför sin giltighetstid räknas inte (%s)', async (set) => {
    await seed(db, `update ediel_route_profiles set ${set}`)
    expect(await blockers()).toContain('production_route_missing')
  })
  it('sista giltighetsdagen räknas', async () => {
    await seed(db, `update ediel_actor_settings set valid_to=(now() at time zone 'Europe/Stockholm')::date where environment='production'`)
    expect(await blockers()).not.toContain('production_profile_identity_ambiguous')
  })
})

describe('kontrolljobbets kvitto', () => {
  const lease = nextId()
  const arrange = async (key?: string) => {
    await save({})
    const snapshot = await value<string>('select id as v from ediel_configuration_snapshots where company_id=$1 order by snapshot_version desc limit 1', [CLIENT_A])
    const job = nextId()
    await seed(db, `delete from company_provisioning_jobs where company_id='${CLIENT_A}'; insert into company_provisioning_jobs(id,company_id,job_key,status,idempotency_key,lease_token,attempt_count) values ('${job}','${CLIENT_A}','ediel_readiness_revalidate','processing','${key ?? snapshot}','${lease}',1)`)
    return { snapshot, job }
  }
  const complete = (job: string, snapshot: string, token = lease) => db.query('select canonical_complete_company_readiness_job($1,$2,$3)', [job, token, snapshot])
  it.each([[undefined, false], [nextId(), true]])('sparar vilken version som bedömdes och om den ersatt den beställda', async (key, superseded) => {
    const { snapshot, job } = await arrange(key)
    await complete(job, snapshot)
    const [row] = await rows<Record<string, unknown>>('select status,evaluated_snapshot_id,evaluated_snapshot_hash is not null as hashed,evaluated_snapshot_superseded from company_provisioning_jobs where id=$1', [job])
    expect(row).toEqual({ status: 'completed', evaluated_snapshot_id: snapshot, hashed: true, evaluated_snapshot_superseded: superseded })
  })
  it('hittar inget jobb med någon annans arbetslås', async () => {
    const { job, snapshot } = await arrange()
    for (const id of [job, nextId()]) expect((await refusal(db, () => complete(id, snapshot, nextId())))?.message).toBe('readiness_job_not_found')
    expect(await value('select status as v from company_provisioning_jobs where id=$1', [job])).toBe('processing')
  })
  it('nekar en version från ett annat bolag', async () => {
    const { job } = await arrange()
    await save({ production_ediel_id: '11002' }, CLIENT_B)
    const foreign = await value<string>('select id as v from ediel_configuration_snapshots where company_id=$1 limit 1', [CLIENT_B])
    expect((await refusal(db, () => complete(job, foreign)))?.message).toBe('readiness_job_snapshot_not_found')
    expect(await value('select status as v from company_provisioning_jobs where id=$1', [job])).toBe('processing')
  })
})

describe('förvald balansansvarig', () => {
  const setting = (change: Record<string, unknown> = {}) => JSON.stringify({ environment: 'production', brp_ediel_id: '30003', brp_name: 'Ny', is_default: true, ...change })
  const saveBrp = (company: string, input: string, actor = REGISTRAR) => db.query('select canonical_save_ediel_brp_setting($1,$2,$3)', [company, actor, input])
  const defaults = (company = CLIENT_A) => rows('select brp_ediel_id as id from ediel_brp_settings where company_id=$1 and is_default', [company])
  beforeEach(() => seed(db, [CLIENT_A, CLIENT_B].map((c) => `insert into ediel_brp_settings(company_id,environment,brp_ediel_id,brp_name,is_default) values ('${c}','production','30001','Gammal',true)`).join(';')))
  it('byts i ett steg, bara i det egna bolaget', async () => {
    await saveBrp(CLIENT_A, setting())
    expect(await defaults()).toEqual([{ id: '30003' }])
    expect(await defaults(CLIENT_B)).toEqual([{ id: '30001' }])
    await saveBrp(CLIENT_A, setting({ brp_name: 'Nyare' }))
    expect(await rows(`select brp_name from ediel_brp_settings where company_id=$1 and brp_ediel_id='30003'`, [CLIENT_A])).toEqual([{ brp_name: 'Nyare' }])
  })
  it('nekar den som saknar rätt i bolaget', async () => {
    expect((await refusal(db, () => saveBrp(CLIENT_A, setting(), OUTSIDER)))?.message).toBe('brp_actor_not_authorized')
    expect(await defaults()).toEqual([{ id: '30001' }])
  })
  it.each([{ brp_name: '' }, { valid_from: '2027-02-01', valid_to: '2027-01-01' }, { valid_from: 'inte ett datum' }])('vid fel ligger det gamla valet kvar (%o)', async (change) => {
    expect(await refusal(db, () => saveBrp(CLIENT_A, setting(change)))).not.toBeNull()
    expect(await defaults()).toEqual([{ id: '30001' }])
  })
})

describe('ruttguidens byte', () => {
  let actor: string
  const replacement = (change: Record<string, unknown> = {}) => [{ family: 'PRODAT',
    route: { route_name: 'Ny', route_scope: 'supplier_switch', is_active: true, auth_config: {}, company_id: CLIENT_B },
    profile: { message_family: 'PRODAT', sender_ediel_id: '11001', is_active: true, is_enabled: true, environment: 'test', metadata: { source: 'platform_go_live_route_wizard' }, ...change } }]
  const replace = (profiles: string[], routes: string[], input: unknown, by = REGISTRAR) => db.query<{ v: Array<{ routeId: string; profileId: string }> }>(
    'select canonical_replace_wizard_routes($1,$2,$3,$4,$5,$6,$7) as v', [CLIENT_A, actor, by, profiles, routes, ['supplier_switch'], JSON.stringify(input)])
  const old = async (mode = 'shadow') => {
    const route = nextId(), profileId = nextId()
    await seed(db, `insert into communication_routes(id,company_id,route_name,route_scope,target_system) values ('${route}','${CLIENT_A}','Gammal','supplier_switch','production_ediel');
      insert into ediel_route_profiles(id,company_id,communication_route_id,environment,sender_ediel_id,message_family,actor_setting_id,production_mode,is_active,is_enabled,metadata) values ('${profileId}','${CLIENT_A}','${route}','production','11001','PRODAT','${actor}','${mode}',true,true,'{"source":"platform_go_live_route_wizard"}')`)
    return { route, profile: profileId }
  }
  const active = () => rows<{ id: string }>('select id from communication_routes where company_id=$1 and is_active', [CLIENT_A])
  beforeEach(async () => { await save({}); actor = (await profile())! })
  it('stänger den gamla och skapar den nya i samma steg, alltid i rätt bolag och som skugga', async () => {
    const before = await old()
    const [created] = (await replace([before.profile], [before.route], replacement())).rows[0].v
    expect(await active()).toEqual([{ id: created.routeId }])
    expect(await rows('select company_id,environment,production_mode,communication_route_id,actor_setting_id from ediel_route_profiles where id=$1', [created.profileId]))
      .toEqual([{ company_id: CLIENT_A, environment: 'production', production_mode: 'shadow', communication_route_id: created.routeId, actor_setting_id: actor }])
    expect(await rows('select is_active,production_mode from ediel_route_profiles where id=$1', [before.profile])).toEqual([{ is_active: false, production_mode: 'disabled' }])
  })
  it('vid fel i den nya profilen ligger den gamla kvar i drift', async () => {
    const before = await old()
    expect(await refusal(db, () => replace([before.profile], [before.route], replacement({ default_timezone: 'fel' })))).not.toBeNull()
    expect(await active()).toEqual([{ id: before.route }])
    expect(await rows('select is_active from ediel_route_profiles where id=$1', [before.profile])).toEqual([{ is_active: true }])
  })
  it('nekar den som saknar rätt i bolaget', async () => {
    const before = await old()
    expect((await refusal(db, () => replace([before.profile], [before.route], replacement(), OUTSIDER)))?.message).toBe('wizard_actor_not_authorized')
    expect(await active()).toEqual([{ id: before.route }])
  })
  it('en brevlåda måste vara bolagets egen eller gemensam', async () => {
    const before = await old(), [foreign, shared] = [nextId(), nextId()]
    for (const [id, company] of [[foreign, CLIENT_B], [shared, null]]) await seed(db, `insert into ediel_mailboxes(id,company_id,mailbox_name,email_address) values ('${id}',${company ? `'${company}'` : 'null'},'Prov','prov@prov.example.invalid')`)
    for (const id of [foreign, nextId()]) expect((await refusal(db, () => replace([before.profile], [before.route], replacement({ mailbox_id: id }))))?.message).toBe('wizard_row_scope_mismatch')
    expect(await active()).toEqual([{ id: before.route }])
    await replace([before.profile], [before.route], replacement({ mailbox_id: shared }))
    expect(await active()).toHaveLength(1)
  })
  it('rör aldrig en rutt i drift', async () => {
    const before = await old('live')
    expect((await refusal(db, () => replace([before.profile], [before.route], replacement())))?.message).toBe('wizard_profiles_changed')
    expect((await refusal(db, () => replace([], [], replacement())))?.message).toBe('wizard_routes_changed')
    expect(await active()).toEqual([{ id: before.route }])
  })
})

it('bara systemets egen roll får använda de nya funktionerna', async () => {
  for (const name of ['canonical_replace_wizard_routes(uuid,uuid,uuid,uuid[],uuid[],text[],jsonb)', 'canonical_save_ediel_brp_setting(uuid,uuid,jsonb)', 'canonical_complete_company_readiness_job(uuid,uuid,uuid)'])
    expect(await rows(`select has_function_privilege('authenticated','public.${name}','execute') as a,has_function_privilege('anon','public.${name}','execute') as b,has_function_privilege('service_role','public.${name}','execute') as c`)).toEqual([{ a: false, b: false, c: true }])
})
