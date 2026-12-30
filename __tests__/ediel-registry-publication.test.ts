// SQL-kedjan körs i en egen databas med påhittade identiteter och en XML-fil utan riktiga adresser.
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { afterAll, afterEach, beforeAll, beforeEach, expect, it } from 'vitest'

const admin = '00000000-0000-4000-8000-000000000001'
const second = '00000000-0000-4000-8000-000000000002'
const other = '00000000-0000-4000-8000-000000000003'
const sha = (text: string) => createHash('sha256').update(text).digest('hex')
const first = '2026-12-27T16:52:55+01:00'
const file = (stamp = first, name = 'Fiktiv Ö') =>
  `<CompanyListMessage><Header GeneratedAt="${stamp}"/><Market Code="EL"><Company><Name>${name}</Name></Company></Market></CompanyListMessage>`
const owner = { edielId: '10101', role: 'grid_owner', status: 'candidate', reasons: [] }
const held = { edielId: '123456', role: 'electricity_supplier', status: 'held', reasons: ['invalid_id'] }
const route = { edielId: owner.edielId, family: 'PRODAT', status: 'candidate', reason: null, routeSha256: sha('synthetic') }
const blocked = { edielId: owner.edielId, family: 'UTILTS', status: 'held', reason: 'missing_route', routeSha256: null }
const publication = { version: 1, entries: [owner, held], routes: [route, blocked] }
const legacy = { version: 1, rows: [{ id: owner.edielId, change: 'new' }, { id: held.edielId, change: 'unclear' }] }
const plan = { ...legacy, publication }
const migration = (name: string) => readFileSync(`supabase/migrations/${name}.sql`, 'utf8')
function section(name: string, start: string, end: string) {
  const sql = migration(name)
  const from = sql.indexOf(start), to = sql.indexOf(end, from)
  if (from < 0 || to <= from) throw Error(`Saknar beroende i ${name}`)
  return sql.slice(from, to)
}

type Preview = { previewId: string; generatedAt: string; sourceSha256: string; snapshotSha256: string; planSha256: string }
type Decision = Preview & { decisionId: string; approvedAt: string; status: string; published: boolean }
let db: PGlite
beforeAll(async () => {
  db = new PGlite()
  await db.exec(`
    CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
    CREATE SCHEMA auth; CREATE SCHEMA gridex_ediel_readiness; CREATE SCHEMA gridex_registry_import;
    CREATE TABLE auth.users(id uuid PRIMARY KEY);
    CREATE TABLE public.user_profiles(id uuid);
    CREATE TABLE public.admin_users(user_id uuid,role text,is_active boolean);
    CREATE TABLE public.roles(id uuid,key text,name text);
    CREATE TABLE public.user_roles(user_id uuid,role_id uuid,company_id uuid,is_active boolean,status text,role text);
    CREATE FUNCTION public.canonical_actor_is_platform_admin(uuid) RETURNS boolean LANGUAGE sql AS $$
      SELECT EXISTS(SELECT FROM public.admin_users WHERE is_active AND user_id=$1)$$;
    CREATE FUNCTION public.gridex_normalize_platform_role(text) RETURNS text LANGUAGE sql AS $$SELECT lower($1)$$;
    INSERT INTO auth.users VALUES('${admin}'),('${second}'),('${other}');
    INSERT INTO public.admin_users VALUES('${admin}','super_admin',true),('${second}','super_admin',true),('${other}','platform_admin',true);
    CREATE TABLE public.grid_owners(id uuid PRIMARY KEY,name text,company_id uuid,ediel_id text,org_number text,
      communication_email text,default_prodat_subaddress text,default_utilts_subaddress text,
      is_active boolean,verified_for_customer_flow boolean,environment text);
    INSERT INTO public.grid_owners(id,name,company_id) VALUES('${admin}','Fiktiv A','${second}');
    CREATE TABLE public.platform_market_actors(id uuid PRIMARY KEY,name text,legal_name text,org_number text,metadata jsonb,country_code text);
    CREATE TABLE public.platform_actor_identifiers(id serial, actor_id uuid,identifier_type text,identifier_value text);
    CREATE TABLE public.platform_actor_roles(id serial,actor_id uuid,actor_role text,is_active boolean);
    CREATE TABLE public.platform_actor_routes(id serial,actor_id uuid,message_family text,environment text,application_reference text,
      subaddress text,communication_type text,communication_address text,party_id text,interchange_party_id text,
      party_id_qualifier text,party_id_responsible text,interchange_id_qualifier text,edi_charset text,edi_syntax text);
    CREATE TABLE gridex_registry_import.batches(source_sha256 text PRIMARY KEY,normalized_sha256 text NOT NULL,
      import_run_id uuid UNIQUE NOT NULL,ui_run_id uuid UNIQUE NOT NULL,created_at timestamptz NOT NULL DEFAULT now());
  `)
  await db.exec(section('20261231870000_ediel_portal_proof_super_admin_approval',
    'CREATE OR REPLACE FUNCTION gridex_ediel_readiness.actor_is_super_admin_v1', '-- Godkännandet'))
  await db.exec(section('20260930172759_ediel_atomic_registry_import_v1',
    'CREATE FUNCTION gridex_registry_import.immutable_v1', 'CREATE TRIGGER registry_batch_immutable'))
  await db.exec(section('20261001000600_ediel_registry_txt_preview_and_route_history',
    'CREATE FUNCTION public.ediel_read_registry_preview_snapshot_v1', 'REVOKE ALL ON FUNCTION gridex_registry_import.capture_route_version_v1'))
  await db.exec(migration('20270120679240_registry_review_archive'))
  await db.exec(migration('20270120679241_registry_file_decision'))
  await db.exec(migration('20270120679242_registry_publication'))
  // Bara provdatabasen har en anropare. Behåll migreringens verkliga ACL även i proven.
  await db.exec(`CREATE SCHEMA fixture;
    CREATE FUNCTION fixture.record(uuid,uuid,jsonb) RETURNS uuid LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog AS $$
      SELECT gridex_registry_import.record_publication_plan_v1($1,$2,$3)
    $$;
    REVOKE ALL ON FUNCTION fixture.record(uuid,uuid,jsonb) FROM PUBLIC;
    GRANT USAGE ON SCHEMA fixture TO service_role;
    GRANT EXECUTE ON FUNCTION fixture.record(uuid,uuid,jsonb) TO service_role;`)
}, 60000)
beforeEach(async () => { await db.exec('BEGIN') })
afterEach(async () => { await db.exec('ROLLBACK') })
afterAll(async () => { await db?.close() })

// Ett väntat databasfel ska inte avbryta de övriga kontrollerna i samma prov.
async function statement<T>(sql: string, args: unknown[] = [], role: 'service_role' | 'anon' | 'authenticated' | null = 'service_role') {
  await db.exec('SAVEPOINT one_call')
  try {
    if (role) await db.exec(`SET LOCAL ROLE ${role}`)
    const result = await db.query<{ result: T }>(sql, args)
    await db.exec('RESET ROLE; RELEASE SAVEPOINT one_call')
    return result.rows[0]?.result
  } catch (error) {
    await db.exec('ROLLBACK TO SAVEPOINT one_call; RELEASE SAVEPOINT one_call')
    throw error
  }
}
const snapshot = () => statement<{ snapshotHash: string }>('SELECT public.ediel_registry_review_snapshot_v1($1) AS result', [admin])
async function archive(body = file(), actor = admin, review: unknown = plan) {
  return statement<Preview>('SELECT public.ediel_archive_registry_preview_v1($1,$2,$3,$4,$5) AS result', [
    actor, Buffer.from(body).toString('base64'), sha(body), (await snapshot()).snapshotHash, JSON.stringify(review),
  ])
}
async function decide(review: unknown = plan) {
  const p = await archive(file(), admin, review)
  return statement<Decision>('SELECT public.ediel_approve_registry_preview_v1($1,$2,$3,$4,$5,$6) AS result',
    [admin, p.previewId, p.sourceSha256, p.snapshotSha256, p.planSha256, JSON.stringify(review)])
}
const record = (d: Pick<Decision, 'decisionId'>, proposal: unknown = publication, actor = admin) =>
  statement<string>('SELECT fixture.record($1,$2,$3) AS result', [actor, d.decisionId, JSON.stringify(proposal)])
const table = 'gridex_registry_import.publication_plans'
const count = () => statement<number>(`SELECT count(*)::int AS result FROM ${table}`, [], null)

it('stores one sealed plan after revalidation without importing, activating or changing the decision', async () => {
  const before = await snapshot()
  const d = await decide()
  const id = await record(d)
  expect(await record(d)).toBe(id)
  expect(await count()).toBe(1)
  expect(await statement(`SELECT publication AS result FROM ${table} WHERE id=$1 AND decision_id=$2
      AND publication_sha256=encode(sha256(convert_to(publication::text,'UTF8')),'hex')`, [id, d.decisionId], null)).toEqual(publication)
  expect(await statement('SELECT public.ediel_registry_file_decision_v1($1,$2) AS result', [admin, d.previewId])).toEqual(d)
  expect(d.published).toBe(false)
  expect(await snapshot()).toEqual(before)
  for (const target of ['gridex_registry_import.batches', 'public.platform_market_actors', 'public.platform_actor_routes']) {
    expect(await statement(`SELECT count(*)::int AS result FROM ${target}`, [], null)).toBe(0)
  }
  for (const sql of [`UPDATE ${table} SET recorded_at=now()`, `DELETE FROM ${table}`, `TRUNCATE ${table}`]) {
    await expect(statement(sql, [], null)).rejects.toThrow('immutable')
  }
  expect(await count()).toBe(1)
})

it('allows no direct caller, including service_role, or public RPC, and forces RLS', async () => {
  const signature = 'gridex_registry_import.record_publication_plan_v1(uuid,uuid,jsonb)'
  expect(await statement(`SELECT relrowsecurity AND relforcerowsecurity AS result FROM pg_class WHERE oid=$1::regclass`, [table], null)).toBe(true)
  expect(await statement("SELECT to_regprocedure('public.record_publication_plan_v1(uuid,uuid,jsonb)') AS result", [], null)).toBeNull()
  for (const role of ['anon', 'authenticated', 'service_role'] as const) {
    expect(await statement("SELECT has_function_privilege($1,$2,'EXECUTE') AS result", [role, signature], null)).toBe(false)
    expect(await statement("SELECT has_table_privilege($1,$2,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE') AS result", [role, table], null)).toBe(false)
    await expect(statement(`SELECT * FROM ${table}`, [], role)).rejects.toThrow('permission denied')
  }
})

it('requires an existing decision by the very same, still active superadmin', async () => {
  const p = await archive()
  await expect(record({ decisionId: p.previewId })).rejects.toThrow('decision_unavailable')
  const d = await decide()
  await expect(record(d, publication, second)).rejects.toThrow('decision_unavailable')
  await expect(record(d, publication, other)).rejects.toThrow('super_admin_required')
  await db.query('UPDATE public.admin_users SET is_active=false WHERE user_id=$1', [admin])
  await expect(record(d)).rejects.toThrow('super_admin_required')
  expect(await count()).toBe(0)
})

it('rejects legacy v1 file decisions without the exact sealed subplan', async () => {
  const d = await decide(legacy)
  await expect(record(d)).rejects.toThrow('publication_changed')
  await expect(record(d, null)).rejects.toThrow('publication_changed')
  expect(await count()).toBe(0)
})

it('rejects even a reordered plan, different digest or different hold on initial use and replay', async () => {
  const d = await decide()
  for (const proposal of [null, { ...publication, entries: [held, owner] },
    { ...publication, routes: [{ ...route, routeSha256: sha('different') }, blocked] },
    { ...publication, entries: [owner, { ...held, reasons: ['changed'] }] }]) {
    await expect(record(d, proposal)).rejects.toThrow('publication_changed')
  }
  expect(await count()).toBe(0)
  await record(d)
  await expect(record(d, { ...publication, routes: [] })).rejects.toThrow('publication_changed')
  expect(await count()).toBe(1)
})

it('refuses registry drift, including a retry after a receipt already exists', async () => {
  const d = await decide()
  await record(d)
  await db.exec("UPDATE public.grid_owners SET name='Ändrad'")
  await expect(record(d)).rejects.toThrow('review_changed')
  expect(await count()).toBe(1)
})

it('rejects an intervening import even when the batch transaction began earlier', async () => {
  const d = await decide()
  await db.exec(`INSERT INTO gridex_registry_import.batches VALUES(repeat('1',64),repeat('2',64),gen_random_uuid(),gen_random_uuid(),now()-interval '1 hour')`)
  await expect(record(d)).rejects.toThrow('review_changed')
  expect(await count()).toBe(0)
})

it.each([
  [file('2026-12-27T15:52:56Z'), plan],
  [file(first, 'Annan post'), plan],
  [file(), legacy],
] as const)('rejects a newer or conflicting preview across administrators, case %#', async (body, review) => {
  const d = await decide()
  await archive(body, second, review)
  await expect(record(d)).rejects.toThrow('review_superseded')
  expect(await count()).toBe(0)
})

it.each([
  { version: 2 },
  { entries: [], routes: [] },
  { entries: [owner, owner] },
  { entries: [owner, { ...held, status: 'candidate', reasons: [] }] },
  { entries: [owner, { ...held, edielId: '91999', status: 'candidate', reasons: [] }] },
  { entries: [owner, { ...held, reasons: [] }] },
  { entries: [owner, { ...held, reasons: [null] }] },
  { entries: [owner, { ...held, role: 'unknown' }] },
  { entries: [owner, { ...held, status: null }] },
  { entries: [{ ...owner, status: 'held', reasons: ['test_actor'] }] },
  { routes: [route] },
  { routes: [route, route, blocked] },
  { routes: [route, { ...blocked, edielId: held.edielId }] },
  { routes: [{ ...route, routeSha256: 'bad' }, blocked] },
  { routes: [{ ...route, routeSha256: null }, blocked] },
  { routes: [route, { ...blocked, reason: null }] },
  { routes: [{ ...route, active: true }, blocked] },
  { active: true },
])('fails closed even if an invalid plan was sealed, case %#', async patch => {
  const malformed = { ...publication, ...patch }
  const d = await decide({ ...plan, publication: malformed })
  await expect(record(d, malformed)).rejects.toThrow('ediel_registry_publication_')
  expect(await count()).toBe(0)
})

it('rolls back the entire receipt with its caller, including the first successful insert', async () => {
  const d = await decide()
  await db.exec('SAVEPOINT outer_call')
  const rolledBack = await record(d)
  expect(await count()).toBe(1)
  await db.exec('ROLLBACK TO SAVEPOINT outer_call; RELEASE SAVEPOINT outer_call')
  expect(await count()).toBe(0)
  expect(await record(d)).not.toBe(rolledBack)
  expect(await count()).toBe(1)
})

it('rejects stale transaction snapshots', async () => {
  await db.exec('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ')
  await expect(record({ decisionId: second })).rejects.toThrow('current_snapshot_required')
  expect(await count()).toBe(0)
})

it.each(['source_sha256', 'snapshot_sha256', 'plan_sha256'])('cross-checks the private decision %s against the archived source', async key => {
  const p = await archive()
  // Simulera ett inkonsekvent kvitto som bara databasägaren kan lägga in i provdatabasen.
  const decisionId = await statement<string>(`INSERT INTO gridex_registry_import.xml_file_decisions
    (preview_id,actor_user_id,source_sha256,snapshot_sha256,plan_sha256,generated_at)
    SELECT id,actor_user_id,${key === 'source_sha256' ? "repeat('1',64)" : 'source_sha256'},
      ${key === 'snapshot_sha256' ? "repeat('2',64)" : 'snapshot_sha256'},
      ${key === 'plan_sha256' ? "repeat('3',64)" : 'plan_sha256'},generated_at
    FROM gridex_registry_import.xml_previews WHERE id=$1 RETURNING id AS result`, [p.previewId], null)
  await expect(record({ decisionId })).rejects.toThrow('review_changed')
  expect(await count()).toBe(0)
})
