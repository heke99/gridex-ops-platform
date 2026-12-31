// Aktörstestets lås, ersättning av en körning och bytet av testinställning, mot hela databasschemat. Inget sänds.
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { applyForwardMigration } from './helpers/forwardMigration'
import { begin, CLIENT_A, CLIENT_B, configure, createEdielTestDatabase, OUTSIDER, PORTAL, refusal, REGISTRAR, rollback, startRun, nextId, type Setup } from './helpers/edielTestRunDatabase'

const prodat: Setup = { role: 'supplier', family: 'PRODAT', environment: 'agt_test', package: 'agt_ddq_prodat_l' }
let db: PGlite
const rows = async <T>(sql: string, params: unknown[] = []) => (await db.query<T>(sql, params)).rows
type Lock = { active_test_run_id: string | null; free: boolean }
const locks = (company = CLIENT_A) => rows<Lock>('select active_test_run_id,released_at is not null as free from ediel_test_run_locks where company_id=$1 order by created_at,id', [company])
const held = async (company = CLIENT_A) => (await locks(company)).filter((lock) => !lock.free).map((lock) => lock.active_test_run_id)
const oldLock = (run: string | null, expires: string) => db.query(`insert into ediel_test_run_locks(company_id,actor_role,message_family,environment_type,active_test_run_id,expires_at)
  values ($1,'supplier','PRODAT','agt_test',$2,$3)`, [CLIENT_A, run, expires])

beforeAll(async () => {
  db = await createEdielTestDatabase()
  for (const name of ['20270120679500_ediel_test_case_register', '20270120679501_ediel_agt_test_run_lock', '20270120679502_ediel_test_settings_single_switch']) await applyForwardMigration(db, name)
}, 300_000)
afterAll(async () => { await db.close() })
beforeEach(() => begin(db))
afterEach(() => rollback(db))

describe('låset följer körningen', () => {
  let config: Awaited<ReturnType<typeof configure>>
  beforeEach(async () => { config = await configure(db, CLIENT_A, prodat) })

  it('tas av varje start och hindrar en andra körning i samma område', async () => {
    const run = await startRun(db, CLIENT_A, 'L1', prodat)
    expect(await held()).toEqual([run])
    expect((await refusal(db, () => startRun(db, CLIENT_A, 'L2', prodat)))?.message).toBe('agt_test_already_active')
    expect(await rows('select id from ediel_test_runs')).toHaveLength(1)
  })
  it('hindrar inte ett annat bolag, en annan meddelandefamilj eller systemtest', async () => {
    const utilts: Setup = { role: 'supplier', family: 'UTILTS', environment: 'agt_test', package: 'agt_ddq_utilts_s03' }
    await configure(db, CLIENT_B, prodat); await configure(db, CLIENT_A, utilts)
    await startRun(db, CLIENT_A, 'L1', prodat)
    const other = await startRun(db, CLIENT_B, 'L1', prodat)
    await startRun(db, CLIENT_A, 'UL1', utilts, { setup_package: 'agt_ddq_utilts_s03' })
    expect(await held(CLIENT_B)).toEqual([other])
    expect(await held()).toHaveLength(2)
  })
  it.each(['failed', 'cancelled'])('släpps när körningen blir %s, och nästa start går igenom', async (status) => {
    const run = await startRun(db, CLIENT_A, 'L1', prodat)
    await db.query('update ediel_test_runs set status=$2,completed_at=now() where id=$1', [run, status])
    expect(await held()).toEqual([])
    const next = await startRun(db, CLIENT_A, 'L2', prodat)
    expect(await held()).toEqual([next])
  })
  it('släpps när körningen blir inaktuell', async () => {
    const run = await startRun(db, CLIENT_A, 'L1', prodat)
    await db.query('update ediel_test_runs set is_stale=true where id=$1', [run])
    expect(await held()).toEqual([])
  })
  it('ett utgånget lås stoppar inte nästa start', async () => {
    await oldLock(null, '2026-01-01T00:00:00Z')
    const run = await startRun(db, CLIENT_A, 'L1', prodat)
    expect(await locks()).toHaveLength(2); expect(await held()).toEqual([run])
  })
  it('ett kvarglömt lås för en avslutad körning stoppar inte nästa start', async () => {
    const old = await startRun(db, CLIENT_A, 'L1', prodat)
    await db.query(`update ediel_test_runs set status='failed' where id=$1`, [old])
    await oldLock(old, '2099-01-01T00:00:00Z')
    expect(await held()).toEqual([old])
    const run = await startRun(db, CLIENT_A, 'L2', prodat)
    expect(await held()).toEqual([run])
  })
  it('en nekad körning lämnar inget lås efter sig', async () => {
    await db.query(`update ediel_active_test_configurations set status='inactive' where id=$1`, [config.config])
    expect((await refusal(db, () => startRun(db, CLIENT_A, 'L1', prodat)))?.message).toBe('active_role_scoped_test_configuration_required')
    expect(await locks()).toEqual([])
  })
  it('ett utkast tar låset först när det börjar pågå', async () => {
    const draft = await startRun(db, CLIENT_A, 'L1', prodat, { status: 'draft' })
    expect(await locks()).toEqual([])
    await db.query(`update ediel_test_runs set status='running' where id=$1`, [draft])
    expect(await held()).toEqual([draft])
  })
})

describe('en ny körning ersätter den gamla i ett steg', () => {
  let config: Awaited<ReturnType<typeof configure>>
  const next = (change: Record<string, unknown> = {}) => ({ company_id: CLIENT_A, role_code: 'supplier', test_suite: 'PRODAT', test_case_code: 'L1', status: 'running', environment: 'test',
    environment_type: 'agt_test', message_family: 'PRODAT', updated_by: REGISTRAR, started_at: '2026-12-02T10:00:00Z', ...change })
  const replace = async (run: string, body: Record<string, unknown>, snapshot = config.snapshot) => (await rows<{ id: string }>('select (public.canonical_replace_agt_test_run($1,$2,$3)).id', [
    JSON.stringify(body), JSON.stringify([{ id: run, status: 'running', configuration_snapshot_id: snapshot }]), 'Ny körning för samma testfall.']))[0].id
  const status = async (run: string) => (await rows<{ status: string }>('select status from ediel_test_runs where id=$1', [run]))[0].status
  beforeEach(async () => { config = await configure(db, CLIENT_A, prodat) })

  it('avbryter den gamla och låter den nya ta låset', async () => {
    const old = await startRun(db, CLIENT_A, 'L1', prodat)
    const run = await replace(old, next())
    expect([await status(old), await status(run)]).toEqual(['cancelled', 'running'])
    expect(await held()).toEqual([run])
  })
  it('behåller den gamla när den nya nekas', async () => {
    const old = await startRun(db, CLIENT_A, 'L1', prodat)
    await db.query(`update ediel_active_test_configurations set status='inactive' where id=$1`, [config.config])
    expect((await refusal(db, () => replace(old, next())))?.message).toBe('active_role_scoped_test_configuration_required')
    expect(await status(old)).toBe('running'); expect(await held()).toEqual([old])
  })
  it.each([['ett annat testfall', { test_case_code: 'L2' }], ['ett annat bolag', { company_id: CLIENT_B }]])('rör inte en körning för %s', async (_name, change) => {
    const old = await startRun(db, CLIENT_A, 'L1', prodat)
    expect((await refusal(db, () => replace(old, next(change))))?.message).toBe('agt_test_replacement_changed')
    expect(await status(old)).toBe('running')
  })
  it('kan bara användas av systemet', async () => {
    expect(await rows(`select r from unnest(array['anon','authenticated']) r where has_function_privilege(r,'public.canonical_replace_agt_test_run(jsonb,jsonb,text)','execute')
      or has_function_privilege(r,'public.canonical_switch_ediel_test_settings(jsonb,text,text)','execute')`)).toEqual([])
  })
})

describe('bytet av testinställning görs i ett steg', () => {
  let config: Awaited<ReturnType<typeof configure>>
  const settings = (change: Record<string, unknown> = {}) => ({ company_id: CLIENT_A, environment: 'test', test_suite: 'AGT', sender_actor_setting_id: config.actor, route_profile_id: config.route, setup_package: prodat.package,
    actor_role: 'supplier', message_family: 'PRODAT', environment_type: 'agt_test', metadata: {}, is_active: true, updated_by: REGISTRAR, ...change })
  const change = async (body: Record<string, unknown>) => (await rows<{ value: { system_test_settings_id: string; configuration_snapshot_id: string | null } }>('select public.canonical_switch_ediel_test_settings($1,$2,$3) as value', [JSON.stringify(body), 'supplier', 'prov av bytet']))[0].value
  const active = () => rows<{ id: string; system_test_settings_id: string | null }>(`select id,system_test_settings_id from ediel_active_test_configurations where company_id=$1 and status='active'`, [CLIENT_A])
  const activeSettings = () => rows<{ id: string }>('select id from ediel_system_test_settings where company_id=$1 and is_active', [CLIENT_A])
  beforeEach(async () => {
    config = await configure(db, CLIENT_A, prodat)
    const communication = nextId()
    await db.query(`insert into communication_routes(id,company_id,route_name,is_active,route_scope,route_type,target_system,target_email,environment_type) values ($1,$2,'AGT prov',true,'supplier_switch','ediel_partner','ediel','portal@portal.test','agt_test')`, [communication, CLIENT_A])
    await db.query('update ediel_route_profiles set communication_route_id=$2 where id=$1', [config.route, communication])
  })

  it('byter inställning och aktiv konfiguration tillsammans', async () => {
    const first = await change(settings())
    const second = await change(settings({ default_receiver_subaddress: 'PRODAT' }))
    expect(await activeSettings()).toEqual([{ id: second.system_test_settings_id }])
    expect((await active()).map((row) => row.system_test_settings_id)).toEqual([second.system_test_settings_id])
    expect(first.configuration_snapshot_id).toBeTruthy()
    await startRun(db, CLIENT_A, 'L1', prodat)
  })
  it('ett fel mitt i lämnar den gamla inställningen i kraft', async () => {
    const first = await change(settings())
    await db.query('update ediel_route_profiles set receiver_ediel_id=null where id=$1', [config.route])
    expect(await refusal(db, () => change(settings()))).not.toBeNull()
    expect(await activeSettings()).toEqual([{ id: first.system_test_settings_id }])
    expect(await active()).toHaveLength(1)
  })
  it('nekar obehörig person och annat bolags rutt', async () => {
    expect((await refusal(db, () => change(settings({ updated_by: OUTSIDER }))))?.message).toBe('actor_not_authorized_for_test_settings')
    const other = await configure(db, CLIENT_B, prodat)
    expect((await refusal(db, () => change(settings({ route_profile_id: other.route }))))?.message).toBe('test_settings_scope_mismatch')
    expect(PORTAL).toBeTruthy()
  })
})
