// No Ediel masterplan ID: F-RET-01 re-base and HELD 20261125100139 retirement, owner decision 2026-12-02
// Owner decision 2026-12-02: 20261125100139 and 20261202060000 stay HELD (staging only).
// The actual forward 20261203050000 (staging realignment) and 20261203050100 (F-RET-01
// re-based) run in isolated PGlite on three catalog shapes:
//   production  finance f18961af…, invoice-file eb000f52…/fdfa963e…, no held reader
//   staging     finance 431f3574…, invoice-file c2c766d1…/f7d05711…, held reader present
//   held-only   finance 400795bb… (100139 without 060000), invoice-file pre-images, held reader
// Every predecessor is rebuilt independently of the realignment literal: from the captured
// schema.sql body (current capture 431f3574…, or 171f0560… after the GEN recapture) by
// reversing the F-RET-01 CASE swap and the 100139 $new$ block taken from the 100139 file, and is
// hash-checked against the pinned value before installation. The authorization chain is the
// actual schema.sql SQL (hash-pinned); registry rows, the graph-lock port, the auth.uid seam and
// the two basis builders are SYNTHETIC ports, as in the 20261202060000 suite.
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

const root = process.cwd()
const mig = (f: string) => readFileSync(join(root, 'supabase/migrations', f), 'utf8')
const realign = mig('20261203050000_retire_held_price_series_inspection_reader.sql')
const rebased = mig('20261203050100_ediel_retention_read_scope_rebased.sql')
const held060000 = mig('20261202060000_ediel_retention_read_scope_basis_and_source.sql')
const held100139 = mig('20261125100139_inspect_price_series_invoice_retention_basis.sql')
const schema = readFileSync(join(root, 'supabase/schema.sql'), 'utf8')
const sha = (s: string) => createHash('sha256').update(s).digest('hex')

function extract(name: string) {
  const tail = schema.slice(schema.indexOf('CREATE FUNCTION ' + name + '('))
  const m = /\bAS\s+(\$[A-Za-z0-9_]*\$)/i.exec(tail)
  if (!m || !tail.startsWith('CREATE FUNCTION ' + name + '(')) throw Error('missing function ' + name)
  const start = m.index + m[0].length
  const end = tail.indexOf(m[1] + ';', start)
  return { name, definition: tail.slice(0, end + m[1].length + 1), body: tail.slice(start, end) }
}

const pinned: Record<string, string> = {
  'gridex_ediel_retention.permission_v1': 'b4027dcae1ce6e709fd37afb329589649197104c801aeb4110454a60045cc0fa',
  'gridex_ediel_retention.record_permission_v1': '90609c2ea24dbd62637fd83a5f654820dc2f235afae774019dc4cc61ac0dbcf3',
  'gridex_ediel_retention.record_read_actor_v1': '0e63edfb65c0fa9d81fd7f4c67c049244364867b3b017e8f8268835f8ad24bc4',
  'gridex_ediel_retention.actor_v1': '88a02a898d5d0b97e5da84cf71c763e81c2d7d409cf2229b45c0998db07ff785',
  'gridex_ediel_retention.invoice_file_actor_v1': 'd9ea2bfa9ecb070db90b93851763ea92991db48085fbdba9db71867b1b9de7b0',
  'gridex_ediel_retention.finance_actor_v1': '40026c9407b8a44457c6406289d598520d4ffd39f280e475ca991ac2cd6c3cea',
}
const H = {
  sourcePre: 'eb000f52fff8bfbcdcd044fadae79c160f0cea7e39bbb17d0176be2138039975',
  sourcePost: 'c2c766d1676b2c1e4152ee2148085def038c11c767a0946524dbc7cfa8d5348a',
  invoicePre: 'fdfa963e43abb682de06b46e0b1d42578a4de450aebbcf7643b4623d6275284e',
  invoicePost: 'f7d0571189f5fe797e76454b5b293b6d07eb3ae4b2ea3e655659b877d37efc5e',
  financeProd: 'f18961afa6ffdb1bc42462ee33caa04e9f820e33d8f793b87172f6b940042b1f',
  financeHeldOnly: '400795bb64d765c3abbc1057c3ee14625eb575525376e43d4cb4d62bfd533e85',
  financeStaging: '431f3574d4cc42942f797890699333db0cfcf29af4976f84f3c71983ab38268b',
  financeTarget: '171f056055cacb7d37a1c29be711d0d81fb474dae4ffe1ddca07560a3703c495',
  heldReader: '947d71db5229bdf1ce4f913facf11dbd79a85309a695ffd020257964faba27d1',
}
const sig = {
  source: 'public.ediel_read_invoice_file_source_v1(uuid,uuid,text,uuid)',
  invoiceBasis: 'public.ediel_invoice_file_retention_basis_v1(uuid,uuid,text,uuid)',
  financeBasis: 'public.ediel_finance_copy_retention_basis_v1(uuid,uuid,text,text)',
}
const heldSig = 'gridex_billing_source.price_series_invoice_inspection_basis_v1(uuid,uuid,uuid,text[])'
const oldCase = "CASE WHEN gridex_ediel_retention.permission_v1(p_company_id,p_actor_user_id,'ediel.retention.read') THEN 'ediel.retention.read' ELSE 'ediel.retention.review' END"
const newCase = "CASE WHEN gridex_ediel_retention.record_permission_v1(p_company_id,p_actor_user_id,'__read_scope__') THEN 'ediel.retention.read' ELSE 'ediel.retention.review' END"
const anchor100139 = 'RETURN gridex_ediel_retention.finance_basis_v1(p_company_id,p_retention_class,p_target_id);'
const new100139 = (() => {
  const a = held100139.indexOf('$new$') + '$new$'.length
  return held100139.slice(a, held100139.indexOf('$new$', a))
})()
const heldReaderDef = (() => {
  const a = held100139.indexOf('$ddl$') + '$ddl$'.length
  return held100139.slice(a, held100139.indexOf('$ddl$', a))
})()
const swap = (body: string, from: string, to: string) => {
  if (body.split(from).length !== 2) throw Error('anchor not unique')
  return body.split(from).join(to)
}

// Rebuild every body from the captured schema.sql capture, never from the realignment literal.
const captured = { source: extract('public.ediel_read_invoice_file_source_v1'), invoiceBasis: extract('public.ediel_invoice_file_retention_basis_v1'), financeBasis: extract('public.ediel_finance_copy_retention_basis_v1') }
const financeProd = (() => {
  const b = captured.financeBasis.body
  if (sha(b) === H.financeTarget) return swap(b, newCase, oldCase)
  if (sha(b) !== H.financeStaging) throw Error('captured finance body is neither staging nor target post-image')
  return swap(swap(b, newCase, oldCase), new100139, anchor100139)
})()
const bodies = {
  sourcePre: swap(captured.source.body, newCase, oldCase),
  sourcePost: captured.source.body,
  invoicePre: swap(captured.invoiceBasis.body, newCase, oldCase),
  invoicePost: captured.invoiceBasis.body,
  financeProd,
  financeHeldOnly: swap(financeProd, anchor100139, new100139),
  financeStaging: swap(swap(financeProd, anchor100139, new100139), oldCase, newCase),
}
type Shape = 'production' | 'staging' | 'heldOnly'
const shapes: Record<Shape, { source: string; invoiceBasis: string; financeBasis: string; heldReader: boolean }> = {
  production: { source: bodies.sourcePre, invoiceBasis: bodies.invoicePre, financeBasis: bodies.financeProd, heldReader: false },
  staging: { source: bodies.sourcePost, invoiceBasis: bodies.invoicePost, financeBasis: bodies.financeStaging, heldReader: true },
  heldOnly: { source: bodies.sourcePre, invoiceBasis: bodies.invoicePre, financeBasis: bodies.financeHeldOnly, heldReader: true },
}
const def = (k: keyof typeof captured, body: string) => captured[k].definition.replace(captured[k].body, () => body)

const publicDeps = ['public.gridex_normalize_platform_role', 'public.gridex_get_user_permissions_in_company', 'public.gridex_actor_has_company_permission',
  'public.ediel_retention_lock_auth_actor_v1', 'gridex_requested_changes.scoped_permission_v1', 'public.ediel_retention_session_actor_v1'].map(extract)
const retentionDeps = Object.keys(pinned).map(extract)

const c = '10000000-0000-4000-8000-000000000001'
const foreign = '10000000-0000-4000-8000-000000000002'
const reader = '20000000-0000-4000-8000-000000000001'
const outsider = '20000000-0000-4000-8000-000000000003'
const foreigner = '20000000-0000-4000-8000-000000000004'
const target = '40000000-0000-4000-8000-000000000001'
const source = '50000000-0000-4000-8000-000000000001'
const invoiceClass = 'customer_invoice_document_pdf_bytes'
const financeClass = 'invoice_calculation_body'
const keys = ['ediel.retention.read', 'ediel.retention.review', 'ediel.retention.submit', 'ediel.retention.purge', 'ediel.retention.invoice_copy_evidence']
const procSQL = `SELECT p.oid::regprocedure::text sig,to_jsonb(p)-'prosrc' meta,encode(sha256(convert_to(p.prosrc,'UTF8')),'hex') h FROM pg_proc p WHERE p.oid IN('${sig.source}'::regprocedure,'${sig.invoiceBasis}'::regprocedure,'${sig.financeBasis}'::regprocedure) ORDER BY 1`
const othersSQL = `SELECT p.oid,p.prosrc,to_jsonb(p)-'prosrc' meta FROM pg_proc p WHERE p.pronamespace IN('public'::regnamespace,'gridex_ediel_retention'::regnamespace,'gridex_requested_changes'::regnamespace) AND p.oid NOT IN('${sig.source}'::regprocedure,'${sig.invoiceBasis}'::regprocedure,'${sig.financeBasis}'::regprocedure) ORDER BY p.oid`
const rolesSQL = `SELECT (SELECT jsonb_agg(to_jsonb(m) ORDER BY m.oid) FROM pg_auth_members m) m,(SELECT jsonb_agg(to_jsonb(r)-'rolpassword' ORDER BY r.oid) FROM pg_roles r) r,(SELECT jsonb_agg(nspacl ORDER BY oid) FROM pg_namespace WHERE nspname IN('public','gridex_ediel_retention')) n`

async function one<T>(d: PGlite, query: string, params: unknown[] = []): Promise<T> {
  return (await d.query<T>(query, params)).rows[0]
}
async function hashes(d: PGlite) {
  const rows = (await d.query<{ sig: string; h: string }>(procSQL)).rows
  return Object.fromEntries(rows.map((r) => [r.sig.replace(/^public\./, ''), r.h]))
}
async function heldPresent(d: PGlite) {
  return (await one<{ v: string | null }>(d, `SELECT to_regprocedure('${heldSig}')::text v`)).v !== null
}

async function fresh(shape: Shape): Promise<PGlite> {
  const s = shapes[shape]
  const d = new PGlite()
  await d.exec(`CREATE ROLE fixture_setup_admin LOGIN SUPERUSER;SET SESSION AUTHORIZATION fixture_setup_admin;ALTER ROLE postgres RENAME TO supabase_admin;SET SESSION AUTHORIZATION supabase_admin;
 CREATE ROLE postgres LOGIN NOSUPERUSER INHERIT CREATEROLE BYPASSRLS;
 CREATE ROLE anon;CREATE ROLE authenticated;CREATE ROLE service_role;CREATE ROLE gridex_ediel_retention_owner NOLOGIN NOINHERIT BYPASSRLS;
 ALTER DATABASE postgres OWNER TO postgres;ALTER SCHEMA public OWNER TO postgres;
 CREATE SCHEMA auth AUTHORIZATION supabase_admin;CREATE SCHEMA gridex_ediel_ack_replay AUTHORIZATION postgres;CREATE SCHEMA gridex_requested_changes AUTHORIZATION postgres;CREATE SCHEMA gridex_ediel_retention AUTHORIZATION gridex_ediel_retention_owner;
 CREATE SCHEMA gridex_billing_source AUTHORIZATION postgres;
 CREATE TABLE auth.users(id uuid PRIMARY KEY,deleted_at timestamptz,banned_until timestamptz,email_confirmed_at timestamptz);
 CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$SELECT nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
 CREATE TABLE public.user_profiles(id uuid PRIMARY KEY,user_status text,disabled_at timestamptz);
 CREATE TABLE public.companies(id uuid PRIMARY KEY,status text,is_active boolean);
 CREATE TABLE public.company_memberships(company_id uuid,user_id uuid,status text,is_active boolean,accepted_at timestamptz);
 CREATE TABLE public.permissions(id uuid PRIMARY KEY,key text,name text,is_active boolean);
 CREATE TABLE public.user_permissions(id uuid DEFAULT gen_random_uuid(),user_id uuid,company_id uuid,permission_id uuid,permission_key text,is_active boolean,status text,effect text);
 CREATE TABLE public.roles(id uuid,key text,name text,is_active boolean);
 CREATE TABLE public.user_roles(id uuid DEFAULT gen_random_uuid(),user_id uuid,company_id uuid,role_id uuid,role text,status text,is_active boolean);
 CREATE TABLE public.role_permissions(id uuid DEFAULT gen_random_uuid(),role_id uuid,permission_id uuid,permission_key text,effect text);
 CREATE TABLE public.user_permission_overrides(user_id uuid,company_id uuid,permission_key text,is_active boolean,effect text,valid_from timestamptz,valid_to timestamptz);
 CREATE TABLE public.admin_users(user_id uuid,role text,is_active boolean);
 CREATE FUNCTION gridex_ediel_ack_replay.lock_current_graph_v2() RETURNS void LANGUAGE sql AS $$SELECT$$;
 CREATE TABLE gridex_ediel_retention.record_class_catalog(retention_class text PRIMARY KEY,permission_key text NOT NULL);
 CREATE TABLE gridex_ediel_retention.finance_class_catalog(retention_class text PRIMARY KEY,permission_key text NOT NULL);
 CREATE TABLE gridex_ediel_retention.invoice_file_sources(id uuid PRIMARY KEY,company_id uuid NOT NULL,retention_class text NOT NULL,target_id uuid NOT NULL,source_hash text NOT NULL,byte_length bigint NOT NULL,captured_at timestamptz NOT NULL DEFAULT clock_timestamp());
 CREATE TABLE gridex_ediel_retention.invoice_file_tombstones(source_id uuid PRIMARY KEY);
 CREATE TABLE public.customer_invoices(id uuid PRIMARY KEY,company_id uuid NOT NULL,source_system text);
 CREATE FUNCTION gridex_ediel_retention.invoice_file_basis_v1(c uuid,k text,target uuid) RETURNS jsonb LANGUAGE sql AS $$SELECT jsonb_build_object('port','invoice_file_basis','retentionClass',k)$$;
 CREATE FUNCTION gridex_ediel_retention.finance_basis_v1(c uuid,k text,target text) RETURNS jsonb LANGUAGE sql AS $$SELECT jsonb_build_object('port','finance_basis','retentionClass',k)$$;`)
  for (const x of [...publicDeps, ...retentionDeps]) await d.exec(x.definition)
  await d.exec(def('source', s.source) + def('invoiceBasis', s.invoiceBasis) + def('financeBasis', s.financeBasis))
  await d.exec(`DO $$DECLARE r record;BEGIN
 FOR r IN SELECT c.relname FROM pg_class c WHERE c.relnamespace='public'::regnamespace AND c.relkind='r' LOOP EXECUTE format('ALTER TABLE public.%I OWNER TO postgres',r.relname);END LOOP;
 FOR r IN SELECT p.oid::regprocedure target FROM pg_proc p WHERE p.pronamespace IN('public'::regnamespace,'gridex_requested_changes'::regnamespace,'gridex_ediel_ack_replay'::regnamespace) LOOP EXECUTE format('ALTER FUNCTION %s OWNER TO postgres',r.target);END LOOP;
 FOR r IN SELECT c.relname FROM pg_class c WHERE c.relnamespace='gridex_ediel_retention'::regnamespace AND c.relkind='r' LOOP EXECUTE format('ALTER TABLE gridex_ediel_retention.%I OWNER TO gridex_ediel_retention_owner',r.relname);END LOOP;
 FOR r IN SELECT p.oid::regprocedure target FROM pg_proc p WHERE p.pronamespace='gridex_ediel_retention'::regnamespace LOOP EXECUTE format('ALTER FUNCTION %s OWNER TO gridex_ediel_retention_owner',r.target);EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC',r.target);END LOOP;
 END$$;
 ${Object.values(sig).map((t) => `ALTER FUNCTION ${t} OWNER TO gridex_ediel_retention_owner;REVOKE ALL ON FUNCTION ${t} FROM PUBLIC;GRANT EXECUTE ON FUNCTION ${t} TO authenticated;`).join('\n ')}
 GRANT USAGE ON SCHEMA auth TO postgres,gridex_ediel_retention_owner;GRANT SELECT,UPDATE ON auth.users TO postgres;GRANT EXECUTE ON FUNCTION auth.uid() TO PUBLIC;
 GRANT USAGE ON SCHEMA public,gridex_requested_changes,gridex_ediel_ack_replay,gridex_ediel_retention,gridex_billing_source TO gridex_ediel_retention_owner;
 GRANT USAGE ON SCHEMA gridex_ediel_retention TO postgres;
 GRANT SELECT,UPDATE ON ALL TABLES IN SCHEMA public TO gridex_ediel_retention_owner;
 GRANT gridex_ediel_retention_owner TO postgres WITH ADMIN TRUE,INHERIT FALSE,SET FALSE GRANTED BY supabase_admin;
 SET SESSION AUTHORIZATION postgres;GRANT gridex_ediel_retention_owner TO postgres WITH ADMIN FALSE,INHERIT FALSE,SET TRUE GRANTED BY postgres;`)
  if (s.heldReader) {
    // The exact 100139 reader (owner postgres, ACL as 100139 leaves it); its row types are resolved lazily.
    await d.exec(`SET check_function_bodies=off;${heldReaderDef};RESET check_function_bodies;
 REVOKE ALL ON FUNCTION ${heldSig} FROM PUBLIC,anon,authenticated,service_role;GRANT EXECUTE ON FUNCTION ${heldSig} TO gridex_ediel_retention_owner;`)
  }
  return d
}

async function admin(d: PGlite, statements: string) {
  await d.exec('SET SESSION AUTHORIZATION supabase_admin')
  try { await d.exec(statements) } finally { await d.exec('SET SESSION AUTHORIZATION postgres') }
}
async function seed(d: PGlite) {
  const grant = (user: string, company: string, granted: string[]) => granted.map((k) =>
    `INSERT INTO public.user_permissions(user_id,company_id,permission_id,permission_key,is_active,status,effect) SELECT '${user}','${company}',id,key,true,'active','allow' FROM public.permissions WHERE key='${k}';`).join('')
  await admin(d, `TRUNCATE auth.users,public.user_profiles,public.companies,public.company_memberships,public.permissions,public.user_permissions,public.user_permission_overrides,gridex_ediel_retention.finance_class_catalog,gridex_ediel_retention.invoice_file_sources;
 INSERT INTO auth.users SELECT u,NULL,NULL,clock_timestamp() FROM unnest(ARRAY['${reader}','${outsider}','${foreigner}']::uuid[]) u;
 INSERT INTO public.user_profiles SELECT u,'active',NULL FROM unnest(ARRAY['${reader}','${outsider}','${foreigner}']::uuid[]) u;
 INSERT INTO public.companies VALUES('${c}','archived',true),('${foreign}','active',true);
 INSERT INTO public.company_memberships SELECT '${c}',u,'active',true,clock_timestamp() FROM unnest(ARRAY['${reader}','${outsider}']::uuid[]) u;
 INSERT INTO public.company_memberships VALUES('${foreign}','${foreigner}','active',true,clock_timestamp());
 INSERT INTO public.permissions SELECT gen_random_uuid(),k,k,true FROM unnest(ARRAY[${keys.map((k) => `'${k}'`).join(',')}]) k;
 ${grant(reader, c, ['ediel.retention.read', 'ediel.retention.invoice_copy_evidence'])}
 ${grant(outsider, c, ['ediel.retention.invoice_copy_evidence'])}
 ${grant(foreigner, foreign, ['ediel.retention.read', 'ediel.retention.invoice_copy_evidence'])}
 INSERT INTO gridex_ediel_retention.finance_class_catalog VALUES('${financeClass}','ediel.retention.invoice_copy_evidence');
 INSERT INTO gridex_ediel_retention.invoice_file_sources(id,company_id,retention_class,target_id,source_hash,byte_length) VALUES('${source}','${c}','${invoiceClass}','${target}','${'a'.repeat(64)}',42);`)
}
const calls = {
  source: `SELECT public.ediel_read_invoice_file_source_v1($1,$2,'${invoiceClass}','${target}') v`,
  invoiceBasis: `SELECT public.ediel_invoice_file_retention_basis_v1($1,$2,'${invoiceClass}','${target}') v`,
  financeBasis: `SELECT public.ediel_finance_copy_retention_basis_v1($1,$2,'${financeClass}','${target}') v`,
}
type Fn = keyof typeof calls
async function call(d: PGlite, fn: Fn, who: string, company = c): Promise<Record<string, unknown>> {
  await d.exec('SET SESSION AUTHORIZATION supabase_admin')
  try {
    await d.query("SELECT set_config('request.jwt.claim.sub',$1,false)", [who])
    await d.exec('SET ROLE authenticated')
    return (await one<{ v: Record<string, unknown> }>(d, calls[fn], [company, who])).v
  } finally {
    await d.exec('RESET ROLE;SET SESSION AUTHORIZATION postgres')
  }
}
const expected: Record<Fn, Record<string, unknown>> = {
  source: { sourceId: source, retentionClass: invoiceClass, targetId: target, byteLength: 42, bytesAvailable: true, authority: 'none' },
  invoiceBasis: { port: 'invoice_file_basis', retentionClass: invoiceClass },
  financeBasis: { port: 'finance_basis', retentionClass: financeClass },
}
const fns = Object.keys(calls) as Fn[]
const target3 = { ediel_read_invoice_file_source_v1: '', ediel_invoice_file_retention_basis_v1: '', ediel_finance_copy_retention_basis_v1: '' }
const finalHashes = { ...target3, ediel_read_invoice_file_source_v1: H.sourcePost, ediel_invoice_file_retention_basis_v1: H.invoicePost, ediel_finance_copy_retention_basis_v1: H.financeTarget }
const key = (s: string) => s.replace(/^public\./, '').replace(/\(.*$/, '')
const named = (h: Record<string, string>) => Object.fromEntries(Object.entries(h).map(([k, v]) => [key(k), v]))

describe('rebuilt predecessors are the exact pinned bodies', () => {
  it('schema.sql chain and every shape hash to the pinned production/staging values', () => {
    for (const x of retentionDeps) expect(sha(x.body), x.name).toBe(pinned[x.name])
    expect(sha(bodies.sourcePre)).toBe(H.sourcePre)
    expect(sha(bodies.sourcePost)).toBe(H.sourcePost)
    expect(sha(bodies.invoicePre)).toBe(H.invoicePre)
    expect(sha(bodies.invoicePost)).toBe(H.invoicePost)
    expect(sha(bodies.financeProd)).toBe(H.financeProd)
    expect(sha(bodies.financeHeldOnly)).toBe(H.financeHeldOnly)
    expect(sha(bodies.financeStaging)).toBe(H.financeStaging)
    expect(sha(swap(bodies.financeProd, oldCase, newCase))).toBe(H.financeTarget)
    const a = heldReaderDef.indexOf('$body$') + '$body$'.length
    expect(sha(heldReaderDef.slice(a, heldReaderDef.indexOf('$body$', a)))).toBe(H.heldReader)
  })
})

describe('without the re-base: HELD 20261202060000 cannot apply to production', () => {
  it('aborts on the production finance pre-image with nothing changed', async () => {
    const d = await fresh('production')
    try {
      const before = (await d.query(procSQL)).rows
      await expect(d.exec(held060000)).rejects.toThrow(/fret01_read_scope_exact_predecessor_required:.*ediel_finance_copy_retention_basis_v1/)
      await d.exec('ROLLBACK')
      expect((await d.query(procSQL)).rows).toEqual(before)
    } finally { await d.close() }
  }, 60_000)
})

describe('unexpected bodies abort with nothing changed', () => {
  const drift = (fn: string, args: string) => `CREATE OR REPLACE FUNCTION ${fn}(${args}) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$BEGIN RETURN NULL;END$$`
  async function expectAbort(shape: Shape, mutate: string, forward: string, error: RegExp) {
    const d = await fresh(shape)
    try {
      await admin(d, mutate)
      const rows = (await d.query(procSQL)).rows
      const held = await heldPresent(d)
      const roles = await one(d, rolesSQL)
      await expect(d.exec(forward)).rejects.toThrow(error)
      await d.exec('ROLLBACK')
      expect((await d.query(procSQL)).rows).toEqual(rows)
      expect(await heldPresent(d)).toBe(held)
      expect(await one(d, rolesSQL)).toEqual(roles)
    } finally { await d.close() }
  }
  it('realignment refuses a finance body that is no known predecessor', () => expectAbort('staging',
    drift('public.ediel_finance_copy_retention_basis_v1', 'p_company_id uuid,p_actor_user_id uuid,p_retention_class text,p_target_id text'),
    realign, /realign_held_inspection_unexpected_predecessor/), 60_000)
  it('realignment refuses to drop a held reader whose body drifted', () => expectAbort('staging',
    `SET check_function_bodies=off;CREATE OR REPLACE FUNCTION ${heldSig.replace('(uuid,uuid,uuid,text[])', '(c uuid,actor uuid,target uuid,body_columns text[])')} RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog SET "TimeZone" TO 'UTC' AS $$BEGIN RETURN NULL;END$$;RESET check_function_bodies;`,
    realign, /realign_held_inspection_reader_body_changed/), 60_000)
  it('re-base refuses an invoice-file body that is neither pre- nor post-image', () => expectAbort('production',
    drift('public.ediel_invoice_file_retention_basis_v1', 'p_company_id uuid,p_actor_user_id uuid,p_retention_class text,p_target_id uuid'),
    rebased, /fret01_read_scope_exact_predecessor_required:.*ediel_invoice_file_retention_basis_v1/), 60_000)
  it('re-base refuses the HELD staging finance body (realignment must run first)', () => expectAbort('staging', 'SELECT 1',
    rebased, /fret01_read_scope_exact_predecessor_required:.*ediel_finance_copy_retention_basis_v1/), 60_000)
})

describe.each(['production', 'staging', 'heldOnly'] as Shape[])('%s shape: 20261203050000 then 20261203050100', (shape) => {
  let d: PGlite
  let before: { sig: string; meta: unknown; h: string }[]
  let others: unknown[]
  let afterRealign: Record<string, string>
  let roles: unknown
  beforeAll(async () => {
    d = await fresh(shape)
    before = (await d.query<{ sig: string; meta: unknown; h: string }>(procSQL)).rows
    others = (await d.query(othersSQL)).rows
    roles = await one(d, rolesSQL)
    await d.exec(realign)
    afterRealign = named(await hashes(d))
    await d.exec(rebased)
    await seed(d)
  }, 120_000)
  afterAll(async () => { await d?.close() })

  it('realignment leaves the finance body at the exact pre-100139 image and the held reader absent', () => {
    expect(afterRealign.ediel_finance_copy_retention_basis_v1).toBe(H.financeProd)
    const inv = shapes[shape].source === bodies.sourcePost ? [H.sourcePost, H.invoicePost] : [H.sourcePre, H.invoicePre]
    expect([afterRealign.ediel_read_invoice_file_source_v1, afterRealign.ediel_invoice_file_retention_basis_v1]).toEqual(inv)
  })

  it('both forwards end in the identical target state and keep OID/owner/ACL/security/search_path', async () => {
    expect(named(await hashes(d))).toEqual(finalHashes)
    expect(await heldPresent(d)).toBe(false)
    expect((await d.query<{ meta: unknown }>(procSQL)).rows.map((r) => r.meta)).toEqual(before.map((r) => r.meta))
    expect((await d.query(othersSQL)).rows).toEqual(others)
    expect(await one(d, rolesSQL)).toEqual(roles)
    expect((await one<{ v: boolean }>(d, "SELECT pg_has_role('postgres','gridex_ediel_retention_owner','USAGE') v")).v).toBe(false)
  })

  it('re-running both forwards on the target state is an exact no-op (already at target)', async () => {
    const rows = (await d.query(procSQL)).rows
    const others2 = (await d.query(othersSQL)).rows
    await d.exec(realign)
    await d.exec(rebased)
    expect((await d.query(procSQL)).rows).toEqual(rows)
    expect((await d.query(othersSQL)).rows).toEqual(others2)
    expect(await one(d, rolesSQL)).toEqual(roles)
  }, 60_000)

  it.each(fns)('(F-RET-01) archived read-only member reads %s through the read scope', async (fn) => {
    expect(await call(d, fn, reader)).toMatchObject(expected[fn])
  }, 30_000)

  it.each(fns)('(F-RET-01) member without read scope and foreign-tenant reader are refused on %s', async (fn) => {
    await expect(call(d, fn, outsider)).rejects.toThrow(/ediel_retention_current_actor_forbidden/)
    await expect(call(d, fn, foreigner, c)).rejects.toThrow(/ediel_retention_current_actor_forbidden/)
  }, 30_000)
})
