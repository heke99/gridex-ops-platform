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
const plan = { version: 1, rows: [{ id: '10101', change: 'new' }] }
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
const sourceSql = 'SELECT public.ediel_registry_review_source_v1($1,$2) AS result'
const readSql = 'SELECT public.ediel_registry_file_decision_v1($1,$2) AS result'
const approveSql = 'SELECT public.ediel_approve_registry_preview_v1($1,$2,$3,$4,$5,$6) AS result'
const read = (p: Preview, actor = admin) => statement<Decision | null>(readSql, [actor, p.previewId])
const approve = (p: Preview, actor = admin, recomputed: unknown = plan) =>
  statement<Decision>(approveSql, [actor, p.previewId, p.sourceSha256, p.snapshotSha256, p.planSha256, JSON.stringify(recomputed)])
const count = () => statement<number>('SELECT count(*)::int AS result FROM gridex_registry_import.xml_file_decisions', [], null)

it('binds one immutable file decision to the exact source and private review without importing or opening routes', async () => {
  const current = await snapshot()
  const p = await archive()
  expect(await read(p)).toBeNull()
  expect(await statement(sourceSql, [admin, p.previewId])).toEqual({
    sourceBase64: Buffer.from(file()).toString('base64'), sourceSha256: sha(file()),
  })
  const decision = await approve(p)
  expect(decision).toEqual({
    decisionId: expect.any(String), previewId: p.previewId, generatedAt: p.generatedAt, approvedAt: expect.any(String),
    sourceSha256: sha(file()), snapshotSha256: p.snapshotSha256, planSha256: p.planSha256, status: 'file_approved', published: false,
  })
  expect(Date.parse(decision.approvedAt)).toBeGreaterThanOrEqual(Date.parse(first))
  expect(await approve(p)).toEqual(decision)
  expect(await read(p)).toEqual(decision)
  expect(await count()).toBe(1)
  expect(await snapshot()).toEqual(current)
  for (const table of ['gridex_registry_import.batches', 'public.platform_market_actors', 'public.platform_actor_routes']) {
    expect(await statement(`SELECT count(*)::int AS result FROM ${table}`, [], null)).toBe(0)
  }
  for (const command of ['UPDATE gridex_registry_import.xml_file_decisions SET approved_at=now()',
    'DELETE FROM gridex_registry_import.xml_file_decisions', 'TRUNCATE gridex_registry_import.xml_file_decisions']) {
    await expect(statement(command, [], null)).rejects.toThrow('immutable')
  }
  expect(await read(p)).toEqual(decision)
})

it('rejects direct access, missing rights, foreign copies and revoked authority', async () => {
  const p = await archive()
  for (const role of ['anon', 'authenticated'] as const) {
    for (const sql of [sourceSql, readSql, approveSql]) {
      const args = sql === approveSql ? [admin, p.previewId, p.sourceSha256, p.snapshotSha256, p.planSha256, JSON.stringify(plan)] : [admin, p.previewId]
      await expect(statement(sql, args, role)).rejects.toThrow('permission denied')
    }
  }
  await expect(statement('SELECT * FROM gridex_registry_import.xml_file_decisions')).rejects.toThrow('permission denied')
  await expect(statement('SELECT gridex_registry_import.review_snapshot_core_v1($1)', [admin])).rejects.toThrow('permission denied')
  for (const actor of [other, second]) {
    const reason = actor === second ? 'unavailable' : 'super_admin_required'
    await expect(statement(sourceSql, [actor, p.previewId])).rejects.toThrow(reason)
    await expect(read(p, actor)).rejects.toThrow(reason)
    await expect(approve(p, actor)).rejects.toThrow(reason)
  }
  await db.query('UPDATE public.admin_users SET is_active=false WHERE user_id=$1', [admin])
  await expect(approve(p)).rejects.toThrow('super_admin_required')
  await expect(read(p)).rejects.toThrow('super_admin_required')
  await expect(statement(sourceSql, [admin, p.previewId])).rejects.toThrow('super_admin_required')
  expect(await count()).toBe(0)
})

it('permits one global decision even for a separately archived copy with a different snapshot', async () => {
  const p = await archive()
  const firstDecision = await approve(p)
  await db.exec("UPDATE public.grid_owners SET name='Ny uppgift'")
  await expect(approve(p)).rejects.toThrow('review_changed')
  const ownCopy = await archive(file(), second)
  expect(ownCopy.snapshotSha256).not.toBe(p.snapshotSha256)
  await expect(approve(ownCopy, second)).rejects.toThrow('already_approved')
  expect(await read(ownCopy, second)).toBeNull()
  await expect(read(p, second)).rejects.toThrow('unavailable')
  expect(await read(p)).toEqual(firstDecision)
  expect(await count()).toBe(1)
})

it('checks all digests, the server recomputation, version, nonempty rows and the live snapshot', async () => {
  const p = await archive()
  for (const key of ['sourceSha256', 'snapshotSha256', 'planSha256']) {
    await expect(approve({ ...p, [key]: sha('other') })).rejects.toThrow('review_changed')
  }
  await expect(approve(p, admin, { ...plan, rows: [{ id: '20202' }] })).rejects.toThrow('review_changed')
  for (const invalid of [{ ...plan, version: 2 }, { ...plan, rows: [] }, { version: 1 }]) {
    await expect(approve(await archive(file(), admin, invalid), admin, invalid)).rejects.toThrow('review_changed')
  }
  await db.exec("UPDATE public.grid_owners SET name='Ändrad'")
  await expect(approve(p)).rejects.toThrow('review_changed')
  expect(await count()).toBe(0)
})

it('holds the withdrawn file, older sources and collisions at an identical generation time', async () => {
  for (const date of ['2026-06-15T00:00:00Z', '2026-12-27T15:52:54Z']) {
    await expect(approve(await archive(file(date)))).rejects.toThrow('superseded')
  }
  const p = await archive()
  const later = await archive(file('2026-12-27T15:52:56Z'))
  await expect(approve(p)).rejects.toThrow('superseded')
  const collision = await archive(file('2026-12-27T15:52:56Z', 'Annan aktör'), second)
  await expect(approve(later)).rejects.toThrow('superseded')
  await expect(approve(collision, second)).rejects.toThrow('superseded')
  expect(await count()).toBe(0)
})

it('binds even imports whose transaction started earlier and allows renewed review without exposing import ids', async () => {
  const before = await snapshot()
  const p = await archive()
  await db.exec(`INSERT INTO gridex_registry_import.batches VALUES(repeat('1',64),repeat('2',64),gen_random_uuid(),gen_random_uuid(),now()-interval '1 hour')`)
  const after = await snapshot()
  expect(after.snapshotHash).not.toBe(before.snapshotHash)
  expect({ ...after, snapshotHash: before.snapshotHash }).toEqual(before)
  await expect(approve(p)).rejects.toThrow('review_changed')
  const fresh = await archive()
  expect(fresh.previewId).not.toBe(p.previewId)
  expect(fresh.sourceSha256).toBe(p.sourceSha256)
  expect((await approve(fresh)).published).toBe(false)
  expect(await count()).toBe(1)
})

it('rejects a file that has already been applied as an import', async () => {
  await db.query(`INSERT INTO gridex_registry_import.batches VALUES($1,repeat('2',64),gen_random_uuid(),gen_random_uuid(),now()-interval '1 hour')`, [sha(file())])
  await expect(approve(await archive())).rejects.toThrow('superseded')
  expect(await count()).toBe(0)
})
