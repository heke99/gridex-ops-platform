// Isolerad PostgreSQL. Bara identiteter och beroendetabeller är påhittade.
// Granskningen använder den befintliga superadminfunktionen och den befintliga
// registerläsaren utan att anropa någon webbtjänst eller ordinarie import.
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, expect, it } from 'vitest'

const admin = '00000000-0000-4000-8000-000000000001'
const second = '00000000-0000-4000-8000-000000000002'
const other = '00000000-0000-4000-8000-000000000003'
const sha = (text: string) => createHash('sha256').update(text).digest('hex')
const stamp = '2025-01-02T03:04:05Z'
const xml = `<?xml version="1.0"?><CompanyListMessage><Header GeneratedAt="${stamp}"/><Market Code="EL"><Company><Name>Fiktiv Ö</Name></Company></Market></CompanyListMessage>`
const plan = { items: [{ name: 'Fiktiv Ö', reason: 'new' }] }
const migration = (name: string) => readFileSync(`supabase/migrations/${name}.sql`, 'utf8')
function section(name: string, start: string, end: string) {
  const sql = migration(name)
  const from = sql.indexOf(start), to = sql.indexOf(end, from)
  if (from < 0 || to <= from) throw Error(`Saknar beroende i ${name}`)
  return sql.slice(from, to)
}

type Snapshot = {
  actors: { edielId: string }[]
  unidentified: { actorId: string; name: string }[]
  gridOwners: { company_id: string | null; environment: string }[]
  snapshotHash: string
}
type Receipt = { previewId: string; generatedAt: string; receivedAt: string; sourceSha256: string; snapshotSha256: string; planSha256: string }
let db: PGlite
let initial: Snapshot

async function service<T>(sql: string, args: unknown[]) {
  await db.exec('SET ROLE service_role')
  try {
    return (await db.query<{ result: T }>(`SELECT ${sql} AS result`, args)).rows[0].result
  } finally { await db.exec('RESET ROLE') }
}
const snapshot = (actor = admin) => service<Snapshot>('public.ediel_registry_review_snapshot_v1($1)', [actor])
const read = (actor: string, id: string) => service<Receipt & { reviewPlan: unknown }>('public.ediel_read_registry_preview_v1($1,$2)', [actor, id])
const archive = (body = xml, source = sha(body), actor = admin, review: unknown = plan, current = initial.snapshotHash) =>
  service<Receipt>('public.ediel_archive_registry_preview_v1($1,$2,$3,$4,$5)', [
    actor, Buffer.from(body).toString('base64'), source, current, JSON.stringify(review),
  ])
const count = async () => (await db.query<{ n: number }>('SELECT count(*)::int n FROM gridex_registry_import.xml_previews')).rows[0].n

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
 CREATE FUNCTION public.canonical_actor_is_platform_admin(uuid) RETURNS boolean LANGUAGE sql AS $$SELECT EXISTS(SELECT FROM public.admin_users WHERE is_active AND user_id=$1)$$;
 CREATE FUNCTION public.gridex_normalize_platform_role(text) RETURNS text LANGUAGE sql AS $$SELECT lower($1)$$;
 INSERT INTO auth.users VALUES('${admin}'),('${second}'),('${other}');
 INSERT INTO public.admin_users VALUES('${admin}','super_admin',true),('${second}','super_admin',true),('${other}','platform_admin',true);
 CREATE TABLE public.grid_owners(id uuid PRIMARY KEY,name text,company_id uuid,ediel_id text,org_number text,communication_email text,default_prodat_subaddress text,default_utilts_subaddress text,is_active boolean,verified_for_customer_flow boolean,environment text,excluded text);
 INSERT INTO public.grid_owners(id,name,company_id,environment,excluded) VALUES('${admin}','Fiktiv A',null,'production','private'),('${second}','Fiktiv B','${admin}','test','private');
 CREATE TABLE public.platform_market_actors(id uuid PRIMARY KEY,name text,legal_name text,org_number text,metadata jsonb,country_code text);
 CREATE TABLE public.platform_actor_identifiers(id serial, actor_id uuid,identifier_type text,identifier_value text);
 CREATE TABLE public.platform_actor_roles(id serial,actor_id uuid,actor_role text,is_active boolean);
 CREATE TABLE public.platform_actor_routes(id serial,actor_id uuid,message_family text,environment text,application_reference text,subaddress text,communication_type text,communication_address text,party_id text,interchange_party_id text,party_id_qualifier text,party_id_responsible text,interchange_id_qualifier text,edi_charset text,edi_syntax text);
 INSERT INTO public.platform_market_actors(id,name) VALUES('${admin}','Fiktiv A'),('${second}','Fiktiv B'),('${other}','Fiktiv C');
 INSERT INTO public.platform_actor_identifiers(actor_id,identifier_type,identifier_value) VALUES('${admin}','EdielId','10101'),('${admin}','EdielId','20202'),('${other}','EdielId','30303');
  `)
  await db.exec(section('20261231870000_ediel_portal_proof_super_admin_approval',
    'CREATE OR REPLACE FUNCTION gridex_ediel_readiness.actor_is_super_admin_v1', '-- Godkännandet'))
  await db.exec(section('20260930172759_ediel_atomic_registry_import_v1',
    'CREATE FUNCTION gridex_registry_import.immutable_v1', 'CREATE TRIGGER registry_batch_immutable'))
  await db.exec(section('20261001000600_ediel_registry_txt_preview_and_route_history',
    'CREATE FUNCTION public.ediel_read_registry_preview_snapshot_v1', 'REVOKE ALL ON FUNCTION gridex_registry_import.capture_route_version_v1'))
  await db.exec(migration('20270120679240_registry_review_archive'))
  initial = await snapshot()
}, 60000)
afterAll(async () => { await db?.close() })

it('keeps multiple identifiers, actors without an id and duplicate candidates from other companies', async () => {
  expect(initial.actors.map(x => x.edielId)).toEqual(['10101', '20202', '30303'])
  expect(initial.unidentified).toEqual([{ actorId: second, name: 'Fiktiv B' }])
  expect(initial.gridOwners).toHaveLength(2)
  expect(initial.gridOwners[1]).toMatchObject({ environment: 'test', company_id: admin })
  expect(initial.gridOwners[0]).not.toHaveProperty('excluded')
  expect(initial.snapshotHash).toMatch(/^[a-f0-9]{64}$/)
})

it('rejects anonymous, tenant and non-superadmin calls to the archive and prevents raw table access', async () => {
  await expect(snapshot(other)).rejects.toThrow('super_admin_required')
  await expect(archive(xml, sha(xml), other)).rejects.toThrow('super_admin_required')
  await expect(service('count(*) FROM gridex_registry_import.xml_previews', [])).rejects.toThrow('permission denied')
  for (const role of ['anon', 'authenticated']) {
    await db.exec(`SET ROLE ${role}`)
    try {
      await expect(db.query('SELECT public.ediel_registry_review_snapshot_v1($1)', [admin])).rejects.toThrow('permission denied')
      await expect(db.query('SELECT public.ediel_read_registry_preview_v1($1,$2)', [admin, second])).rejects.toThrow('permission denied')
      await expect(db.query('SELECT public.ediel_archive_registry_preview_v1($1,null,null,null,null)', [admin])).rejects.toThrow('permission denied')
    } finally { await db.exec('RESET ROLE') }
  }
})

it('rejects a wrong checksum, empty plan, wrong snapshot, malformed headers, missing source and future dates', async () => {
  const before = await count()
  await expect(archive(xml, '0'.repeat(64))).rejects.toThrow('exact_source_hash_required')
  await expect(archive(xml, sha(xml), admin, {})).rejects.toThrow('review_input_required')
  await expect(archive(xml, sha(xml), admin, plan, 'f'.repeat(64))).rejects.toThrow('snapshot_changed')
  for (const bad of [xml.replace(stamp, ''), xml.replace(stamp, '2025-02-31T12:00:00Z'), xml.replace('GeneratedAt', 'Missing'),
    xml.replace('Code="EL"', 'Code="GAS"'), xml.replace('Z"', '"'), xml.replace('<Header', '<Header/><Header'),
    xml.replace('<CompanyListMessage>', '<!DOCTYPE x><CompanyListMessage>'), xml + '<x/>']) {
    await expect(archive(bad)).rejects.toThrow('xml_or_generated_at_invalid')
  }
  await expect(archive(xml.replace('2025', '2999'))).rejects.toThrow('future_source')
  expect(await count()).toBe(before)
})

it('preserves the original bytes and plan exactly once with server time, without changing any actor or owner', async () => {
  const before = await count()
  const saved = await archive()
  expect(saved).toMatchObject({ sourceSha256: sha(xml), snapshotSha256: initial.snapshotHash })
  expect(saved.planSha256).toMatch(/^[a-f0-9]{64}$/)
  expect(Date.parse(saved.generatedAt)).toBe(Date.parse(stamp))
  expect(Date.parse(saved.receivedAt)).toBeGreaterThan(Date.parse(stamp))
  expect(saved).not.toHaveProperty('reviewPlan')
  expect(await archive()).toEqual(saved)
  expect(await count()).toBe(before + 1)
  expect(await read(admin, saved.previewId)).toEqual({ ...saved, reviewPlan: plan })
  await expect(read(second, saved.previewId)).rejects.toThrow('unavailable')
  await expect(read(other, saved.previewId)).rejects.toThrow('super_admin_required')
  const original = (await db.query<{ b: string }>("SELECT encode(source_bytes,'base64') b FROM gridex_registry_import.xml_previews WHERE id=$1", [saved.previewId])).rows[0].b
  expect(Buffer.from(original, 'base64')).toEqual(Buffer.from(xml))
  for (const op of ['UPDATE gridex_registry_import.xml_previews SET generated_at=now()', 'DELETE FROM gridex_registry_import.xml_previews', 'TRUNCATE gridex_registry_import.xml_previews']) {
    await expect(db.exec(op)).rejects.toThrow('batch_immutable')
  }
  expect(await read(admin, saved.previewId)).toEqual({ ...saved, reviewPlan: plan })
  expect(await snapshot()).toEqual(initial)
})

it('holds the original plan if a private owner or unidentified actor changed and rechecks access on every read', async () => {
  const body = xml.replace('Fiktiv Ö', 'Fiktiv Å')
  const saved = await archive(body)
  try {
    await db.query("UPDATE public.grid_owners SET name='Changed' WHERE id=$1", [second])
    await expect(archive(body)).rejects.toThrow('snapshot_changed')
    await db.query("UPDATE public.grid_owners SET name='Fiktiv B' WHERE id=$1", [second])
    expect(await snapshot()).toEqual(initial)
    await db.query("UPDATE public.platform_market_actors SET name='Ny' WHERE id=$1", [second])
    await expect(archive(body)).rejects.toThrow('snapshot_changed')
    await db.query('UPDATE public.admin_users SET is_active=false WHERE user_id=$1', [admin])
    await expect(read(admin, saved.previewId)).rejects.toThrow('super_admin_required')
  } finally {
    await db.query("UPDATE public.grid_owners SET name='Fiktiv B' WHERE id=$1", [second])
    await db.query("UPDATE public.platform_market_actors SET name='Fiktiv B' WHERE id=$1", [second])
    await db.query('UPDATE public.admin_users SET is_active=true WHERE user_id=$1', [admin])
  }
})
