import { performance } from 'node:perf_hooks'
import { afterAll, beforeAll, expect, it } from 'vitest'
import type { PGlite } from '@electric-sql/pglite'
import { applyForwardMigration } from './helpers/forwardMigration'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'

let db: PGlite
const route = (i: number) => '25000000-0000-4000-8000-' + String(i).padStart(12, '0')
const routes = Array.from({ length: 300 }, (_, i) => route(i + 1))

beforeAll(async () => {
  db = await createFullCanonicalDatabase()
  await applyForwardMigration(db, '20270120680644_registry_route_sources')
  // Endast lokala provrader. Registreringen och filinläsningen ingår inte i läsprovet.
  await db.exec(`
    BEGIN;
    SET LOCAL session_replication_role=replica;
    CREATE TEMP TABLE fixture ON COMMIT DROP AS
      SELECT i, ('25000000-0000-4000-8000-'||lpad(i::text,12,'0'))::uuid rid,
        gen_random_uuid() aid, (50000+i)::text party, CASE WHEN i=2 THEN 'GAS' ELSE 'EL' END market
        FROM generate_series(1,300) i;
    INSERT INTO public.platform_market_actors(id,name,status,match_status)
      SELECT aid,'Prov '||i,'active','verified' FROM fixture;
    INSERT INTO public.platform_actor_identifiers(actor_id,identifier_type,identifier_value,is_verified)
      SELECT aid,'EdielId',party,true FROM fixture;
    INSERT INTO public.platform_actor_routes(id,actor_id,environment,message_family,status,is_verified,communication_type,
      communication_address,party_id,interchange_party_id,registry_market)
      SELECT rid,aid,'production','PRODAT','active',true,'smtp','prov@example.invalid',party,party,market FROM fixture;
    WITH rec AS (
      SELECT *,jsonb_build_object('edielId',party,'market',market,'name','Prov '||i,'countryCode','SE',
        'roles',jsonb_build_array('grid_owner'),'detail',repeat('x',256)) obj FROM fixture
    ), src AS (
      SELECT encode(sha256('prov'::bytea),'hex') sha,jsonb_agg(obj ORDER BY i) records FROM rec
    ), b AS (
      INSERT INTO gridex_registry_import.batches(source_sha256,normalized_sha256,source_bytes,source_kind,actor_user_id,import_run_id,ui_run_id,result)
      SELECT sha,encode(sha256(convert_to(records::text,'UTF8')),'hex'),'prov'::bytea,'csv',gen_random_uuid(),gen_random_uuid(),gen_random_uuid(),'{}' FROM src
    ), n AS (
      INSERT INTO gridex_registry_import.normalized_batches(source_sha256,records) SELECT sha,records FROM src
    ), m AS (
      INSERT INTO gridex_registry_import.market_records(actor_id,market,source_sha256,record_sha256,record)
      SELECT aid,market,sha,encode(sha256(convert_to(obj::text,'UTF8')),'hex'),obj FROM rec,src RETURNING *
    ), c AS (
      INSERT INTO gridex_registry_import.market_current(actor_id,market,source_sha256) SELECT actor_id,market,source_sha256 FROM m
    ), s AS (
      INSERT INTO gridex_registry_import.route_market_sources(route_id,actor_id,market,source_sha256,record_sha256,wire_tuple)
      SELECT r.id,m.actor_id,m.market,m.source_sha256,m.record_sha256,gridex_registry_import.route_tuple_v1(r)
        FROM m JOIN public.platform_actor_routes r ON r.actor_id=m.actor_id RETURNING *
    )
    INSERT INTO gridex_registry_import.route_market_current(route_id,source_sha256) SELECT route_id,source_sha256 FROM s;
    COMMIT;
  `)
}, 600_000)
afterAll(async () => { await db?.close() })

type Result = { routeId: string; status: string; market?: string; reason?: string }
const read = async (ids: string[], single = false) => (await db.query<{ result: Result[] }>(single
  ? 'SELECT jsonb_agg(public.ediel_registry_route_source_v1(id) ORDER BY n) result FROM unnest($1::uuid[]) WITH ORDINALITY AS ids(id,n)'
  : 'SELECT public.ediel_registry_route_sources_v1($1::uuid[]) result', [ids])).rows[0].result

it('bara tjänsten får läsa, felaktiga listor nekas', async () => {
  const permissions = await db.query(`SELECT rolname,has_function_privilege(oid,'public.ediel_registry_route_sources_v1(uuid[])','execute') allowed
    FROM pg_roles WHERE rolname IN ('authenticated','anon','service_role') ORDER BY rolname`)
  expect(permissions.rows).toEqual([{ rolname: 'anon', allowed: false }, { rolname: 'authenticated', allowed: false }, { rolname: 'service_role', allowed: true }])
  await expect(read(routes)).rejects.toThrow('ediel_registry_service_required')
  await db.exec('SET ROLE service_role')
  try {
    expect(await read([])).toEqual([])
    await expect(read([...routes, route(1)])).rejects.toThrow('ediel_registry_route_ids_invalid')
    await expect(db.query('SELECT public.ediel_registry_route_sources_v1(ARRAY[NULL::uuid])')).rejects.toThrow('ediel_registry_route_ids_invalid')
  } finally { await db.exec('RESET ROLE') }
}, 30_000)

it('samma 300 svar som singelfrågan för både el och gas, utan skrivspärr på registret', async () => {
  await db.exec('BEGIN; SET LOCAL ROLE service_role')
  try {
    const start = performance.now()
    const batch = await read(routes)
    const middle = performance.now()
    const locks = await db.query(`SELECT mode FROM pg_locks WHERE pid=pg_backend_pid() AND relation IN
      ('public.platform_actor_routes'::regclass,'public.platform_market_actors'::regclass,'public.platform_actor_identifiers'::regclass)
      AND mode<>'AccessShareLock'`)
    expect(locks.rows).toEqual([])
    const before = performance.now()
    const individual = await read(routes, true)
    const end = performance.now()
    expect(batch).toEqual(individual)
    expect(batch.filter(r => r.status === 'source_qualified')).toHaveLength(300)
    expect(batch[1].market).toBe('GAS')
    console.info('300 vägar, ms', { perRouteTotal: Math.round(end - before), batch: Math.round(middle - start) })
  } finally { await db.exec('ROLLBACK') }
}, 180_000)

it('bevarar ordning, dubbletter och spärrar vid ändrad väg, utgången identifierare och saknad källa', async () => {
  await db.exec(`BEGIN; SET LOCAL session_replication_role=replica;
    UPDATE public.platform_actor_routes SET communication_address='annan@example.invalid' WHERE id='${route(3)}';
    UPDATE public.platform_actor_identifiers SET valid_to=current_date-1 WHERE identifier_value='50004';
    DELETE FROM gridex_registry_import.route_market_current WHERE route_id='${route(5)}';
    SET LOCAL ROLE service_role`)
  try {
    const ids = [route(2), route(9), route(4), route(3), route(5), route(404), route(2)]
    const batch = await read(ids)
    expect(batch).toEqual(await read(ids, true))
    expect(batch.map(r => r.routeId)).toEqual(ids)
    expect(batch.map(r => r.status)).toEqual(['source_qualified','source_qualified','held','held','held','held','source_qualified'])
  } finally { await db.exec('ROLLBACK') }
}, 30_000)

it('nekar ändrade filer och bara den dubblerade posten när kontrollsummorna stämmer', async () => {
  await db.exec(`BEGIN; SET LOCAL session_replication_role=replica;
    UPDATE gridex_registry_import.normalized_batches SET records=records||jsonb_build_array(records->0);
    SET LOCAL ROLE service_role`)
  try {
    const ids = routes.slice(0,2)
    expect((await read(ids)).map(r => r.status)).toEqual(['held','held'])
    await db.exec(`RESET ROLE;
      UPDATE gridex_registry_import.batches SET normalized_sha256=encode(sha256(convert_to(records::text,'UTF8')),'hex')
      FROM gridex_registry_import.normalized_batches; SET LOCAL ROLE service_role`)
    const batch = await read(ids)
    expect(batch).toEqual(await read(ids, true))
    expect(batch.map(r => r.status)).toEqual(['held','source_qualified'])
    await db.exec("RESET ROLE; UPDATE gridex_registry_import.batches SET source_bytes='annan'::bytea; SET LOCAL ROLE service_role")
    expect((await read(ids)).map(r => r.status)).toEqual(['held','held'])
  } finally { await db.exec('ROLLBACK') }
}, 30_000)
