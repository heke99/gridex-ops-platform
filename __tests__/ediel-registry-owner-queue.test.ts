// 65. De riktiga köfunktionerna, låsen, granskningsloggen och återställningen
// körs i den lokala databasen. Bara filen, arbetslistorna och verifierarens
// utfall ersätts. Ingen hämtning av register eller certifikat görs.
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, afterEach, beforeAll, beforeEach, expect, it } from 'vitest'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'
import { applyForwardMigration } from './helpers/forwardMigration'
import { begin, PLATFORM_ADMIN, refusal, rollback, seed, uid } from './helpers/newBusinessGateDatabase'
import { prepareServiceRole } from './helpers/pgliteServiceClient'

let db: PGlite
const rows = async (sql: string) => (await db.query(sql)).rows
async function run(queue: 'settle' | 'recheck') {
  await db.exec('set local role service_role')
  try {
    const result = await db.query<{ value: Record<string, unknown> }>(`select public.ediel_${queue}_registry_grid_owners_v1() as value`)
    return result.rows[0].value
  } finally { await db.exec('reset role') }
}
beforeAll(async () => {
  db = await createFullCanonicalDatabase()
  await prepareServiceRole(db)
  for (const migration of ['20270120680670_settle_registry_grid_owners', '20270120680671_recheck_registry_grid_owners',
    '20270120680682_registry_owner_queue_failures']) await applyForwardMigration(db, migration)
  await seed(db, `
    insert into auth.users(id) values ('${PLATFORM_ADMIN}');
    insert into public.user_profiles(id,user_status) values ('${PLATFORM_ADMIN}','active');
    insert into public.admin_users(user_id,role,is_active) values ('${PLATFORM_ADMIN}','super_admin',true);
    ${[1, 2, 3].map(n => `
      insert into public.platform_market_actors(id,name) values ('${uid(n + 50)}','Nät ${n}');
      insert into public.grid_owners(id,name,owner_code,platform_market_actor_id,ediel_id,environment,
        supplier_switch_ready,utilts_ready_for_metering_flow)
        values ('${uid(n + 60)}','Nät ${n}','N${n}','${uid(n + 50)}','9900${n}','production',${n === 3},true);
    `).join('')}
  `)
  await db.exec(`
    create or replace function gridex_registry_import.governing_registry_file_v1()
    returns table(source_sha256 text,actor_user_id uuid,ui_run_id uuid) language sql as $f$
      select repeat('b',64),'${PLATFORM_ADMIN}'::uuid,'${uid(15)}'::uuid
    $f$;
    create or replace function gridex_registry_import.registry_owner_work_v1(p_source text)
    returns table(owner_id uuid,actor_id uuid,legal text,org text,duplicates uuid[],new_contact jsonb,verify boolean)
    language sql as $f$
      select g.id,g.platform_market_actor_id,g.ediel_id,null::text,'{}'::uuid[],'{"utilts":{"subaddress":"PROV"}}'::jsonb,true
      from public.grid_owners g where g.company_id is null and not (g.verification_metadata ? 'registry_settlement') order by g.ediel_id
    $f$;
    create or replace function gridex_registry_import.registry_owner_recheck_v1(p_source text,p_ui_run uuid)
    returns table(actor_id uuid,legal text,kind text,basis text,reviews uuid[],issues uuid[]) language sql as $f$
      select g.platform_market_actor_id,g.ediel_id,coalesce(nullif(current_setting('test.kind',true),''),'certificate'),'underlag'::text,'{}'::uuid[],'{}'::uuid[]
        from public.grid_owners g where g.company_id is null and not exists(
          select from gridex_registry_import.owner_rechecks r where r.actor_id=g.platform_market_actor_id) order by g.ediel_id
    $f$;
    create or replace function public.ediel_verify_registry_grid_owner_v1(p_actor_user_id uuid,p_actor_id uuid)
    returns jsonb language sql as $f$
      select jsonb_build_object('gridOwnerId',g.id,'routeIds','[]'::jsonb) from public.grid_owners g where g.platform_market_actor_id=p_actor_id
    $f$;
    create or replace function gridex_registry_import.refresh_grid_owners_v1(p_actor_id uuid) returns integer language sql as 'select 1';
    create function pg_temp.stop_one() returns trigger language plpgsql as $f$
      begin raise exception 'syntetiskt fel' using errcode='23514'; end
    $f$;
  `)
}, 240_000)
beforeEach(async () => { await begin(db) })
afterEach(async () => { await rollback(db) })
afterAll(async () => { await db?.close() })

it('rullar tillbaka hela den felande nätägaren och tar nästa även vid nästa körning', async () => {
  await db.exec(`create trigger stop_one before update of verification_metadata on public.grid_owners
    for each row when (new.id='${uid(61)}') execute function pg_temp.stop_one()`)
  expect(await run('settle')).toMatchObject({ status: 'done', contacts: 1, more: true })
  expect(await rows('select ediel_id, default_utilts_subaddress as sub from public.grid_owners order by ediel_id'))
    .toEqual([{ ediel_id: '99001', sub: null }, { ediel_id: '99002', sub: 'PROV' }, { ediel_id: '99003', sub: null }])
  expect(await run('settle')).toMatchObject({ status: 'done', contacts: 1, more: false })
  expect(await run('settle')).toEqual({ status: 'idle' })
  expect(await rows(`select entity_id from public.audit_logs where action='registry_grid_owner_contact_replaced' order by entity_id`))
    .toEqual([{ entity_id: uid(62) }, { entity_id: uid(63) }])
  expect(await rows(`select queue,error_state,retry_at>failed_at as later from gridex_registry_import.owner_queue_failures`))
    .toEqual([{ queue: 'settlement', error_state: '23514', later: true }])
  expect(await rows(`select look_again_at = retry_at as earliest
    from gridex_registry_import.owner_settlement_checks cross join gridex_registry_import.owner_queue_failures`))
    .toEqual([{ earliest: true }])
  await db.exec(`drop trigger stop_one on public.grid_owners;
    update gridex_registry_import.owner_queue_failures set retry_at=now()-interval '1 minute';
    update gridex_registry_import.owner_settlement_checks set look_again_at=now()-interval '1 minute'`)
  expect(await run('settle')).toMatchObject({ contacts: 1 })
  expect(await rows('select actor_id from gridex_registry_import.owner_queue_failures')).toEqual([])
}, 60_000)

it('ett fel efter verifieringen lämnar inget falskt kvitto och ett certifikat kan öppna enbart mätvärden', async () => {
  await db.exec(`create trigger stop_one before insert on gridex_registry_import.owner_rechecks
    for each row when (new.actor_id='${uid(51)}') execute function pg_temp.stop_one()`)
  expect(await run('recheck')).toEqual({ status: 'done', switching: 0, metering: 1, held: 1, more: true })
  expect(await run('recheck')).toEqual({ status: 'done', switching: 1, metering: 0, held: 0, more: false })
  expect(await run('recheck')).toEqual({ status: 'idle' })
  expect(await rows(`select entity_id, new_values->'supplierSwitch' as ready from public.audit_logs
      where action='registry_grid_owner_certificate_rechecked' order by entity_id`))
    .toEqual([{ entity_id: uid(62), ready: false }, { entity_id: uid(63), ready: true }])
  expect(await rows('select queue,error_state from gridex_registry_import.owner_queue_failures'))
    .toEqual([{ queue: 'certificate', error_state: '23514' }])
  await db.exec(`drop trigger stop_one on gridex_registry_import.owner_rechecks;
    update gridex_registry_import.owner_queue_failures set retry_at=now()-interval '1 minute'`)
  expect(await run('recheck')).toEqual({ status: 'done', switching: 0, metering: 1, held: 0, more: false })
  expect(await rows('select actor_id from gridex_registry_import.owner_queue_failures')).toEqual([])
  expect(await rows("select id from public.audit_logs where action='registry_grid_owner_certificate_rechecked'")).toHaveLength(3)
}, 60_000)

it('behåller prövningen hos tjänsten och visar inte fellistan för användare', async () => {
  expect(await rows(`select role_name from unnest(array['anon','authenticated']) role_name
    where has_function_privilege(role_name,'public.ediel_settle_registry_grid_owners_v1(uuid)','execute')
       or has_function_privilege(role_name,'public.ediel_recheck_registry_grid_owners_v1(uuid)','execute')`)).toEqual([])
  expect(await rows(`select role_name from unnest(array['anon','authenticated','service_role']) role_name
    where has_table_privilege(role_name,'gridex_registry_import.owner_queue_failures','select,insert,update,delete')`)).toEqual([])
})

it('öppnar inte byte vid en prövning enbart för mätvärden', async () => {
  await db.exec("set local test.kind='metering_only'")
  expect(await run('recheck')).toEqual({ status: 'done', switching: 0, metering: 2, held: 0, more: true })
  expect(await run('recheck')).toEqual({ status: 'done', switching: 0, metering: 0, held: 1, more: false })
  expect(await rows(`select reason from gridex_registry_import.owner_rechecks where actor_id='${uid(53)}'`))
    .toEqual([{ reason: 'ediel_registry_metering_only_required' }])
  expect(await rows(`select entity_id from public.audit_logs
      where action='registry_grid_owner_opened_for_metering' order by entity_id`))
    .toEqual([{ entity_id: uid(61) }, { entity_id: uid(62) }])
}, 60_000)

it.each(['40001', '42501'])('döljer inte ett transaktions- eller behörighetsfel (%s)', async code => {
  await db.exec(`
    create or replace function pg_temp.stop_one() returns trigger language plpgsql as $f$
      begin raise exception 'avbrott' using errcode='${code}'; end
    $f$;
    create trigger stop_settle before update of verification_metadata on public.grid_owners
      for each row when (new.id='${uid(62)}') execute function pg_temp.stop_one();
    create trigger stop_retry before insert on gridex_registry_import.owner_rechecks
      for each row when (new.actor_id='${uid(52)}') execute function pg_temp.stop_one();
  `)
  for (const queue of ['settle','recheck']) {
    expect(await refusal(db, () => db.exec(`set local role service_role;
      select public.ediel_${queue}_registry_grid_owners_v1(); reset role`))).toMatchObject({ code })
  }
  expect(await rows('select actor_id from gridex_registry_import.owner_queue_failures')).toEqual([])
  expect(await rows("select id from public.audit_logs where action like 'registry_grid_owner_%'")).toEqual([])
}, 60_000)
