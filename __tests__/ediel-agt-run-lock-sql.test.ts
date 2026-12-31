// Aktörstestets lås, ersättning av en körning och bytet av testinställning, mot hela databasschemat. Inget sänds.
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { applyForwardMigration } from './helpers/forwardMigration'
import { begin, CLIENT_A, CLIENT_B, configure, createEdielTestDatabase, OUTSIDER, PORTAL, refusal, REGISTRAR, rollback, seed, startRun, nextId, linkMessage, type Setup } from './helpers/edielTestRunDatabase'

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
  for (const name of ['20270120679500_ediel_test_case_register', '20270120679501_ediel_agt_test_run_lock', '20270120679502_ediel_test_settings_single_switch', '20270120679503_ediel_company_readiness_repairs', '20270120679504_ediel_wizard_and_brp_single_switch', '20270120679505_ediel_test_and_route_references', '20270120679506_ediel_system_test_cleanup_and_settings']) await applyForwardMigration(db, name)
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
  it('ett certifikat måste vara bolagets eget eller gemensamt', async () => {
    const [foreign, shared] = [nextId(), nextId()]
    for (const [id, company] of [[foreign, CLIENT_B], [shared, null]]) await seed(db, `insert into ediel_certificates(id,company_id,certificate_fingerprint,secret_reference) values ('${id}',${company ? `'${company}'` : 'null'},'${id}','prov')`)
    const old = await startRun(db, CLIENT_A, 'L1', prodat)
    for (const id of [foreign, nextId()]) {
      expect((await refusal(db, () => replace(old, next({ certificate_id: id }))))?.message).toBe('agt_test_replacement_scope_mismatch')
      expect(await status(old)).toBe('running')
    }
    expect(await status(await replace(old, next({ certificate_id: shared })))).toBe('running')
  })
  it('kan bara användas av systemet', async () => {
    expect(await rows(`select r from unnest(array['anon','authenticated']) r where has_function_privilege(r,'public.canonical_replace_agt_test_run(jsonb,jsonb,text)','execute')
      or has_function_privilege(r,'public.canonical_switch_ediel_test_settings(jsonb,text,text)','execute')
      or has_function_privilege(r,'public.canonical_switch_ediel_test_settings_batch(jsonb)','execute') or has_function_privilege(r,'public.canonical_cancel_and_clear_system_test_run(uuid,uuid,uuid,text,text)','execute')`)).toEqual([])
  })
})

describe('bytet av testinställning görs i ett steg', () => {
  let config: Awaited<ReturnType<typeof configure>>
  const settings = (change: Record<string, unknown> = {}) => ({ company_id: CLIENT_A, environment: 'test', test_suite: 'AGT', sender_actor_setting_id: config.actor, route_profile_id: config.route, setup_package: prodat.package,
    actor_role: 'supplier', message_family: 'PRODAT', environment_type: 'agt_test', metadata: {}, is_active: true, updated_by: REGISTRAR, ...change })
  const change = async (body: Record<string, unknown>) => (await rows<{ value: { system_test_settings_id: string; configuration_snapshot_id: string | null } }>('select public.canonical_switch_ediel_test_settings($1,$2,$3) as value', [JSON.stringify(body), 'supplier', 'prov av bytet']))[0].value
  const active = () => rows<{ id: string; system_test_settings_id: string | null }>(`select id,system_test_settings_id from ediel_active_test_configurations where company_id=$1 and status='active'`, [CLIENT_A])
  const finished = async (code: string, setup: Setup) => { const run = await startRun(db, CLIENT_A, code, setup); await seed(db, `update ediel_test_runs set status='passed',completed_at=now() where id='${run}'`); return run }
  const stale = async () => Object.fromEntries((await rows<{ id: string; is_stale: boolean }>('select id,is_stale from ediel_test_runs')).map((run) => [run.id, run.is_stale]))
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
  it('en ändring sparas på plats, och samma inställning igen ändrar ingenting', async () => {
    const first = await change(settings())
    const state = () => rows(`select (select jsonb_agg(to_jsonb(s) order by s.id) from ediel_system_test_settings s) as settings,(select jsonb_agg(to_jsonb(c) order by c.id) from ediel_active_test_configurations c) as active,
      (select jsonb_agg(s.id order by s.id) from ediel_configuration_snapshots s) as snapshots,(select jsonb_agg(to_jsonb(r) order by r.id) from ediel_test_runs r) as runs`)
    const second = await change(settings({ smtp_provider: 'annan' }))
    expect(second).toEqual({ ...first, changed: true })
    await finished('L1', prodat)
    const before = await state()
    expect(await change(settings({ smtp_provider: 'annan' }))).toEqual({ ...first, changed: false })
    expect(await state()).toEqual(before)
  })
  it('en ny rutt för något annat gör inte samma inställning till en ny testkonfiguration', async () => {
    const first = await change(settings())
    await seed(db, `insert into ediel_route_profiles(company_id,environment,sender_ediel_id,receiver_ediel_id,message_family) values ('${CLIENT_A}','test','11001','${PORTAL}','UTILTS')`)
    expect(await change(settings())).toEqual({ ...first, changed: false })
    await db.query(`update ediel_route_profiles set receiver_sub_address='NY' where id=$1`, [config.route])
    expect((await change(settings())).configuration_snapshot_id).not.toBe(first.configuration_snapshot_id)
  })
  it('ett nytt eller ändrat aktörstest gör inte godkända systemtest inaktuella, men ändrad rutt gör aktörstestet inaktuellt', async () => {
    const tgt: Setup = { role: 'supplier', family: 'PRODAT', environment: 'tgt_test' }
    await configure(db, CLIENT_A, tgt)
    await change(settings())
    const system = await finished('1.2.1', tgt), actor = await finished('L1', prodat)
    await change(settings({ setup_package: 'agt_prov_nytt' }))
    await change(settings({ setup_package: 'agt_prov_nytt', smtp_provider: 'annan' }))
    expect(await stale()).toEqual({ [system]: false, [actor]: false })
    // Bolagets gemensamma bild sparas senare, till exempel vid startkontrollen.
    await db.query('select public.canonical_capture_ediel_configuration_snapshot_v1_unchecked($1,null,$2)', [CLIENT_A, 'prov'])
    expect(await stale()).toEqual({ [system]: false, [actor]: false })
    // Bara aktörstestets rutt ändras. Utan bolagets gemensamma bild syns vad bytet självt gör.
    await db.exec(`select set_config('gridex.skip_ediel_snapshot_trigger','on',true)`)
    await db.query(`update ediel_route_profiles set receiver_sub_address='NY' where id=$1`, [config.route])
    await change(settings())
    expect(await stale()).toEqual({ [system]: false, [actor]: true })
  })
  it('en verklig ändring i bolagets uppgifter gör fortfarande genomförda prov inaktuella', async () => {
    await change(settings())
    const run = await finished('L1', prodat)
    await db.query(`update ediel_route_profiles set receiver_sub_address='NY' where id=$1`, [config.route])
    expect(await stale()).toEqual({ [run]: true })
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
  it.each(['test_portal_counterparty_id', 'test_brp_counterparty_id', 'transport_profile_id'])('%s från ett annat bolag nekas som ett okänt id', async (field) => {
    const [own, foreign] = [nextId(), nextId()]
    for (const [id, company] of [[own, CLIENT_A], [foreign, CLIENT_B]]) await seed(db, field === 'transport_profile_id'
      ? `insert into ediel_transport_profiles(id,company_id) values ('${id}','${company}')`
      : `insert into ediel_counterparties(id,company_id,counterparty_name,counterparty_ediel_id) values ('${id}','${company}','Prov','30001')`)
    for (const id of [foreign, nextId()]) expect((await refusal(db, () => change(settings({ [field]: id }))))?.message).toBe('test_settings_scope_mismatch')
    expect(await activeSettings()).toEqual([])
    expect((await change(settings({ [field]: own }))).system_test_settings_id).toBeTruthy()
  })
  it('flera testpaket byts tillsammans, och nekas ett av dem ändras inget', async () => {
    const together = (items: unknown[]) => db.query('select public.canonical_switch_ediel_test_settings_batch($1)', [JSON.stringify(items.map((item) => ({ settings: item, configuration_role: 'supplier', reason: 'prov av bytet' })))])
    const second = settings({ setup_package: 'agt_prov_2' })
    expect((await refusal(db, () => together([settings(), { ...second, transport_profile_id: nextId() }])))?.message).toBe('test_settings_scope_mismatch')
    expect((await refusal(db, () => together([settings(), { ...second, company_id: CLIENT_B }])))?.message).toBe('test_settings_incomplete')
    expect(await activeSettings()).toEqual([])
    await together([settings(), second])
    expect(await activeSettings()).toHaveLength(2)
  })
})

describe('rensning av en systemtestkörning görs i ett steg', () => {
  const tgt: Setup = { role: 'supplier', family: 'PRODAT', environment: 'tgt_test' }
  const clear = (run: string, company = CLIENT_A, by = REGISTRAR) => db.query<{ v: Record<string, unknown> }>('select public.canonical_cancel_and_clear_system_test_run($1,$2,$3,$4,$5) as v', [company, by, run, 'Rensas i provet', '1.2.1'])
  const left = async (run: string) => (await rows<Record<string, unknown>>(`select r.status,(select count(*)::int from ediel_test_run_messages where test_run_id=r.id) as links,(select count(*)::int from ediel_test_run_steps where test_run_id=r.id) as steps,
    (select count(*)::int from ediel_test_artifacts where test_run_id=r.id) as files,(select count(*)::int from audit_logs where entity_id=r.id::text and action='ediel.system_test.cancel_and_clear_run') as audits from ediel_test_runs r where r.id=$1`, [run]))[0]
  const prepare = async (company = CLIENT_A) => {
    await configure(db, company, tgt)
    const run = await startRun(db, company, '1.2.1', tgt)
    await linkMessage(db, company, run, { family: 'PRODAT', code: 'Z03', direction: 'outbound' })
    await seed(db, `insert into ediel_test_run_steps(company_id,test_run_id,step_no,name) values ('${company}','${run}',1,'Steg'); insert into ediel_test_artifacts(company_id,test_run_id,artifact_type,title) values ('${company}','${run}','prov','Fil')`)
    return run
  }
  const whole = { status: 'running', links: 1, steps: 1, files: 1, audits: 0 }

  it('avbryter körningen, tar bort kopplingar, steg och filer och sparar en revisionsrad', async () => {
    const run = await prepare(), other = await prepare(CLIENT_B)
    expect((await clear(run)).rows[0].v).toEqual({ previousStatus: 'running', messages: 1, steps: 1, artifacts: 1 })
    expect(await left(run)).toEqual({ status: 'cancelled', links: 0, steps: 0, files: 0, audits: 1 })
    expect(await left(other)).toEqual(whole)
  })
  it('en körning som redan är avbruten rensas klart', async () => {
    const run = await prepare()
    await db.query(`update ediel_test_runs set status='cancelled',completed_at='2026-12-01T10:00:00Z',failure_reason='Första skälet' where id=$1`, [run])
    await clear(run)
    expect(await left(run)).toEqual({ status: 'cancelled', links: 0, steps: 0, files: 0, audits: 1 })
    expect(await rows('select failure_reason from ediel_test_runs where id=$1', [run])).toEqual([{ failure_reason: 'Första skälet' }])
  })
  it('ett fel sist i steget lämnar allt orört', async () => {
    const run = await prepare()
    await db.exec(`create function pg_temp.stopp() returns trigger language plpgsql as $$ begin raise exception 'prov_stopp'; end $$; create trigger prov_stopp before insert on audit_logs for each row execute function pg_temp.stopp()`)
    expect((await refusal(db, () => clear(run)))?.message).toBe('prov_stopp')
    expect(await left(run)).toEqual(whole)
  })
  it('nekar annat bolag, obehörig person, avslutad körning, aktörstest och körning med intyg', async () => {
    const run = await prepare()
    for (const id of [run, nextId()]) expect((await refusal(db, () => clear(id, CLIENT_B)))?.message).toBe('system_test_run_not_found')
    expect((await refusal(db, () => clear(run, CLIENT_A, OUTSIDER)))?.message).toBe('system_test_cleanup_not_authorized')
    await seed(db, `insert into actor_test_manual_attestations(company_id,test_run_id,test_case_code,reason,evidence_reference,requested_by) values ('${CLIENT_A}','${run}','1.2.1','Prov','PROV','${REGISTRAR}')`)
    expect((await refusal(db, () => clear(run)))?.message).toBe('system_test_run_has_evidence')
    await seed(db, `delete from actor_test_manual_attestations; update ediel_test_runs set status='failed' where id='${run}'`)
    expect((await refusal(db, () => clear(run)))?.message).toBe('system_test_run_not_clearable')
    await seed(db, `update ediel_test_runs set status='running',environment_type='agt_test' where id='${run}'`)
    expect((await refusal(db, () => clear(run)))?.message).toBe('system_test_run_not_clearable')
    expect(await left(run)).toEqual(whole)
  })
})
