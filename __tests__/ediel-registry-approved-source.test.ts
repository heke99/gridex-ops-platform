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
  await db.exec(migration('20270120679246_registry_approved_source'))
  // Bara provdatabasen har en anropare. Behåll migreringens verkliga ACL även i proven.
  await db.exec(`CREATE SCHEMA fixture;
    CREATE FUNCTION fixture.install(uuid,uuid,jsonb) RETURNS uuid LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog AS $$
      SELECT gridex_registry_import.install_electricity_source_v1($1,$2,$3)
    $$;
    REVOKE ALL ON FUNCTION fixture.install(uuid,uuid,jsonb) FROM PUBLIC;
    GRANT EXECUTE ON FUNCTION fixture.install(uuid,uuid,jsonb) TO service_role;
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
async function archive(body:string, actor:string, review: unknown) {
  return statement<Preview>('SELECT public.ediel_archive_registry_preview_v1($1,$2,$3,$4,$5) AS result', [
    actor, Buffer.from(body).toString('base64'), sha(body), (await snapshot()).snapshotHash, JSON.stringify(review),
  ])
}
const record = (d: Pick<Decision, 'decisionId'>, proposal: unknown, actor = admin) =>
  statement<string>('SELECT fixture.record($1,$2,$3) AS result', [actor, d.decisionId, JSON.stringify(proposal)])
const table = 'gridex_registry_import.publication_plans'
const count = () => statement<number>(`SELECT count(*)::int AS result FROM ${table}`, [], null)


// Integrationsprov. Byt bara serverns transport, anropa de riktiga SQL-funktionerna i PGlite.
import { vi } from 'vitest'
import { parseActorRegistryXml } from '@/lib/actor-registry/parseActorRegistryXml'
import { buildRegistryFileReview, registryReviewSnapshot } from '@/lib/actor-registry/registryFileReview'
import { archiveReview, readReview, approveReviewedFile, readFileDecision } from '@/lib/actor-registry/registryReviewArchive'

vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { rpc: bridge } }))

async function bridge(name: string, input: Record<string, unknown>) {
  const signatures: Record<string, string[]> = {
    ediel_registry_review_snapshot_v1: ['p_actor_user_id'],
    ediel_archive_registry_preview_v1: ['p_actor_user_id', 'p_source_base64', 'p_source_sha256', 'p_snapshot_sha256', 'p_review_plan'],
    ediel_read_registry_preview_v1: ['p_actor_user_id', 'p_preview_id'],
    ediel_registry_review_source_v1: ['p_actor_user_id', 'p_preview_id'],
    ediel_registry_file_decision_v1: ['p_actor_user_id', 'p_preview_id'],
    ediel_approve_registry_preview_v1: ['p_actor_user_id', 'p_preview_id', 'p_source_sha256', 'p_snapshot_sha256', 'p_plan_sha256', 'p_recomputed_plan'],
  }
  if (!Object.hasOwn(signatures, name)) throw Error('unexpected_test_rpc')
  const fields = signatures[name]
  expect(Object.keys(input).sort()).toEqual([...fields].sort())
  const placeholders = fields.map((field, i) => field + ' => $' + (i + 1)).join(',')
  const args = fields.map(field => typeof input[field] === 'object' ? JSON.stringify(input[field]) : input[field])
  const data = await statement('SELECT public.' + name + '(' + placeholders + ') AS result', args)
  return { data, error: null }
}

const xmlBody = (address = 'prodat@example.invalid', date = first) => `<CompanyListMessage><Header GeneratedAt="${date}"/>
<Market Code="EL" CountryCode="SE"><Company><Name>Älvström Elnät</Name>
<Identifiers><Key Type="EdielId">70101</Key><Key Type="OrgNo">555555-5555</Key></Identifiers>
<Roles><Role>Netowner</Role></Roles><EdielAddressing>
<EDIFACTDetails Type="PRODAT"><CommunicationAddress Type="SMTP">${address}</CommunicationAddress>
<PartyId>70101</PartyId><InterchangePartyId>70101</InterchangePartyId><Subaddress>ANO</Subaddress></EDIFACTDetails>
<EDIFACTDetails Type="UTILTS"><CommunicationAddress Type="SMTP">utilts@example.invalid</CommunicationAddress>
<PartyId>70101</PartyId><InterchangePartyId>70101</InterchangePartyId></EDIFACTDetails>
</EdielAddressing></Company></Market></CompanyListMessage>`

async function seedSnapshot() {
  await db.exec(`
    INSERT INTO public.platform_market_actors VALUES
      ('${admin}','Älvström Elnät','Älvström Elnät','5555555555','{"market":"EL"}','SE'),
      ('${second}','Åkermark','Åkermark',NULL,'{"market":"EL"}','SE');
    INSERT INTO public.platform_actor_identifiers(actor_id,identifier_type,identifier_value) VALUES
      ('${admin}','EdielId','70101'),('${second}','EdielId','70102');
    INSERT INTO public.platform_actor_roles(actor_id,actor_role,is_active) VALUES
      ('${admin}','grid_owner',true),('${second}','grid_owner',true);
    INSERT INTO public.platform_actor_routes(actor_id,message_family,environment,communication_type,communication_address)
      VALUES ('${admin}','PRODAT','production','SMTP','old@example.invalid');
  `)
  return registryReviewSnapshot.parse(await snapshot())
}
async function calculate(source: string) {
  return buildRegistryFileReview(parseActorRegistryXml(source), registryReviewSnapshot.parse(await snapshot()))
}

it('round trips the original XML, review, complete decision and private receipt through real PostgreSQL functions', async () => {
  const before = await seedSnapshot()
  const xml = xmlBody()
  const id = await archiveReview(admin, Buffer.from(xml))
  const { item, drift } = await readReview(admin, id)
  expect(drift).toBe(false)
  expect(item.sourceSha256).toBe(sha(xml))
  expect(item.snapshotSha256).toBe(before.snapshotHash)
  expect(item.reviewPlan).toEqual(await calculate(xml))
  expect(item.reviewPlan.publication?.routes.map(r => [r.edielId, r.family, r.status, r.reason])).toEqual([
    ['70101', 'PRODAT', 'candidate', null], ['70101', 'UTILTS', 'candidate', null],
    ['70102', 'PRODAT', 'held', 'missing_actor'], ['70102', 'UTILTS', 'held', 'missing_actor'],
  ])
  expect(await readFileDecision(admin, item)).toBeNull()
  const approved = await approveReviewedFile(admin, item)
  expect(approved.published).toBe(false)
  expect(await readFileDecision(admin, item)).toEqual(approved)
  expect(await approveReviewedFile(admin, item)).toEqual(approved)
  const fresh = await calculate(xml)
  const receiptId = await record(approved, fresh.publication)
  expect(await record(approved, fresh.publication)).toBe(receiptId)
  expect(await count()).toBe(1)
  expect(await statement(`SELECT publication AS result FROM ${table} WHERE id=$1`, [receiptId], null)).toEqual(fresh.publication)
  expect(await snapshot()).toEqual(before)
  expect(await statement('SELECT count(*)::int AS result FROM gridex_registry_import.batches', [], null)).toBe(0)
  expect(await statement(`SELECT count(DISTINCT relation)::int AS result FROM pg_locks
    WHERE pid IS NOT DISTINCT FROM nullif(pg_backend_pid(),0) AND granted AND mode='ShareLock' AND relation IN
    ('public.platform_actor_routes'::regclass,'public.platform_actor_roles'::regclass,
     'public.platform_market_actors'::regclass,'public.platform_actor_identifiers'::regclass,'public.grid_owners'::regclass)`, [], null)).toBe(5)
  expect(await statement(`SELECT EXISTS(SELECT FROM pg_locks WHERE pid IS NOT DISTINCT FROM nullif(pg_backend_pid(),0) AND granted AND locktype='advisory') AS result`, [], null)).toBe(true)
})

it('rejects a changed XML route under the original decision and seals a newer reviewed revision separately', async () => {
  const before = await seedSnapshot()
  const old = xmlBody()
  const newer = xmlBody('new@example.invalid', '2026-12-27T16:52:56+01:00')
  const { item } = await readReview(admin, await archiveReview(admin, Buffer.from(old)))
  const changed = await calculate(newer)
  const originalRoutes = item.reviewPlan.publication!.routes
  expect(changed.publication!.routes[0].routeSha256).not.toEqual(originalRoutes[0].routeSha256)
  expect(changed.publication!.routes.slice(1)).toEqual(originalRoutes.slice(1))
  await expect(statement('SELECT public.ediel_approve_registry_preview_v1($1,$2,$3,$4,$5,$6) AS result',
    [admin, item.previewId, item.sourceSha256, item.snapshotSha256, item.planSha256, JSON.stringify(changed)]))
    .rejects.toThrow('ediel_registry_review_changed')
  expect(await readFileDecision(admin, item)).toBeNull()
  const decision = await approveReviewedFile(admin, item)
  await expect(record(decision, changed.publication)).rejects.toThrow('ediel_registry_publication_changed')
  expect(await count()).toBe(0)
  const { item: later } = await readReview(admin, await archiveReview(admin, Buffer.from(newer)))
  await expect(record(decision, item.reviewPlan.publication)).rejects.toThrow('ediel_registry_review_superseded')
  const next = await approveReviewedFile(admin, later)
  expect(next.decisionId).not.toEqual(decision.decisionId)
  expect(later.reviewPlan).toEqual(changed)
  await record(next, changed.publication)
  expect(await count()).toBe(1)
  expect(await snapshot()).toEqual(before)
})

it('detects an intervening route edit in the live SQL snapshot before the receipt', async () => {
  await seedSnapshot()
  const { item } = await readReview(admin, await archiveReview(admin, Buffer.from(xmlBody())))
  const decision = await approveReviewedFile(admin, item)
  await db.exec("UPDATE public.platform_actor_routes SET communication_address='drift@example.invalid'")
  expect((await snapshot()).snapshotHash).not.toEqual(item.snapshotSha256)
  expect((await readReview(admin, item.previewId)).drift).toBe(true)
  await expect(approveReviewedFile(admin, item)).rejects.toThrow('registry_review_snapshot_changed')
  await expect(record(decision, item.reviewPlan.publication)).rejects.toThrow('ediel_registry_review_changed')
  expect(await count()).toBe(0)
})

it('keeps a legacy reviewed XML and decision readable but rejects any implicit publication plan', async () => {
  const before = await seedSnapshot()
  const xml = xmlBody()
  const oldReview = await calculate(xml)
  const subplan = oldReview.publication
  delete oldReview.publication
  const p = await archive(xml, admin, oldReview)
  const { item } = await readReview(admin, p.previewId)
  expect(item.reviewPlan.publication).toBeUndefined()
  await expect(approveReviewedFile(admin, p)).rejects.toThrow('ediel_registry_review_changed')
  const historic = await statement<Decision>('SELECT public.ediel_approve_registry_preview_v1($1,$2,$3,$4,$5,$6) AS result',
    [admin, p.previewId, p.sourceSha256, p.snapshotSha256, p.planSha256, JSON.stringify(oldReview)])
  expect(await readFileDecision(admin, item)).toEqual(historic)
  await expect(record(historic, subplan)).rejects.toThrow('ediel_registry_publication_changed')
  expect(await count()).toBe(0)
  expect(await snapshot()).toEqual(before)
})

const install = (decisionId:string, projection:unknown, actor=admin) =>
  statement<string>('SELECT fixture.install($1,$2,$3) AS result',[actor,decisionId,JSON.stringify(projection)])
const hold = (id:string|null, receiver:string, family:string|null, hash:string|null, role='grid_owner') =>
  statement<string|null>('SELECT gridex_registry_import.electricity_source_hold_v1($1,$2,$3,$4,$5) AS result',
    [id,receiver,role,family,hash],null)
async function prepare(xml:string) {
  const {item}=await readReview(admin,await archiveReview(admin,Buffer.from(xml)))
  const approval=await approveReviewedFile(admin,item)
  const projection=(await calculate(xml)).publication!
  return {decisionId:approval.decisionId,projection}
}

it('keeps test actors, removed parties and altered routes held across replacements and retries',async()=>{
  const before=await seedSnapshot()
  const xml=xmlBody().replace('</Market>', '<Company><Name>Test</Name><Identifiers><Key Type="EdielId">91999</Key></Identifiers><Roles><Role>Netowner</Role></Roles></Company></Market>')
  const {decisionId,projection}=await prepare(xml)
  const fingerprint=projection.routes[0].routeSha256!
  expect(await hold(null,'70101','PRODAT',fingerprint)).toBe('source_unavailable')
  await expect(install(decisionId,projection,second)).rejects.toThrow('ediel_registry_decision_unavailable')
  const id=await install(decisionId,projection)
  expect(await install(decisionId,projection)).toBe(id)
  expect(await hold(id,'70101','PRODAT',fingerprint)).toBeNull()
  expect(await hold(id,'70101','PRODAT',null)).toBe('route_required')
  expect(await hold(id,'70101','UTILTS',fingerprint)).toBe('route_changed')
  expect(await hold(id,'70102','PRODAT',fingerprint)).toBe('missing_actor')
  expect(await hold(id,'91999','PRODAT',fingerprint)).toBe('invalid_party')
  expect(await hold(id,'70101',null,null,'balance_responsible')).toBe('entry_missing')
  const next=await prepare(xmlBody('updated@example.invalid','2026-12-27T16:52:56+01:00').replaceAll('70101','70103'))
  expect(await hold(id,'70101','PRODAT',fingerprint)).toBeNull()
  const later=await install(next.decisionId,next.projection)
  expect(await hold(id,'70101','PRODAT',fingerprint)).toBe('source_changed')
  expect(await hold(later,'70101','PRODAT',fingerprint)).toBe('missing_actor')
  expect(await hold(later,'70103','PRODAT',fingerprint)).toBe('route_changed')
  await expect(install(decisionId,projection)).rejects.toThrow('ediel_registry_review_superseded')
  expect(await statement('SELECT count(*)::int AS result FROM gridex_registry_import.electricity_sources',[],null)).toBe(2)
  expect(await snapshot()).toEqual(before)
})
it('rolls back both plan and version on error without moving the active pointer',async()=>{
  await seedSnapshot()
  const {decisionId,projection}=await prepare(xmlBody())
  await db.exec('SAVEPOINT installing')
  await install(decisionId,projection)
  await db.exec('ROLLBACK TO SAVEPOINT installing')
  expect(await count()).toBe(0)
  expect(await hold(null,'70101','PRODAT',null)).toBe('source_unavailable')
  await db.exec("UPDATE public.platform_actor_routes SET communication_address='drift@example.invalid'")
  await expect(install(decisionId,projection)).rejects.toThrow('ediel_registry_review_changed')
  expect(await count()).toBe(0)
})
it('prevents direct installation and reading, including service_role, and retains history',async()=>{
  await seedSnapshot()
  const {decisionId,projection}=await prepare(xmlBody())
  await install(decisionId,projection)
  for(const role of ['anon','authenticated','service_role'] as const) {
    for(const sql of ['SELECT * FROM gridex_registry_import.electricity_sources',
      'SELECT gridex_registry_import.electricity_source_hold_v1(null,null,null,null,null)',
      'SELECT gridex_registry_import.install_electricity_source_v1(null,null,null)']) {
      await expect(statement(sql,[],role)).rejects.toThrow(/permission denied/)
    }
  }
  for(const op of ['UPDATE gridex_registry_import.electricity_sources SET installed_at=now()',
    'DELETE FROM gridex_registry_import.electricity_sources','TRUNCATE gridex_registry_import.electricity_sources']) {
    await expect(statement(op,[],null)).rejects.toThrow(/immutable/)
  }
})
