// Privat fristående SQL-prov. Syntetiska tillstånd, inga nätanrop eller CA-beslut.
// PKIX, spärrlistornas signaturer och 79247 ersätts här av kontrollerade
// provförutsättningar. De måste även provas tillsammans före inkoppling.
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { afterAll, afterEach, beforeAll, beforeEach, expect, it } from 'vitest'

const db = new PGlite()
const migration = readFileSync(new URL('../supabase/migrations/20270120679260_registry_ca_guard.sql', import.meta.url), 'utf8')
const id = (n: number) => '00000000-0000-4000-8000-' + String(n).padStart(12, '0')
const [company, owner, actor, route, plan, primary, second, root] = Array.from({length: 8}, (_, n) => id(n + 1))
const address = 'shared@example.invalid'
const wire = 'a'.repeat(64)
const rootSha256 = createHash('sha256').update('synthetic-root').digest('hex')
const leaves = [primary, second].map((key,i) => ({
  id: key, fingerprintSha256: String(i + 1).repeat(64), decisionId: root, version: 'v3', rootSha256,
}))
const binding = {
  ownerId: owner, actorId: actor, recipientCertificateIds: [primary, second],
  routes: [{registryId:route, family:'PRODAT', address, subaddress:'SCH'}],
  recipients: leaves.map(({ id, fingerprintSha256 }) => ({ id, fingerprintSha256, registryIds:[route], addresses:[address] })),
}
const expected = {
  companyId:company, ownerId:owner, planId:plan, routeId:route, receiverEdielId:'70101',
  environment:'production', routeSha256:wire, leaves, binding,
}
const held = { previewOnly:true, approved:false, sendAuthorized:false, comparison:'held' }
async function check(evidence:unknown = expected, receiver='70101', sub:string|null='SCH', to=address) {
  const values = [company, owner, plan, route, receiver, 'PRODAT', to, sub, JSON.stringify(evidence)]
  const { rows } = await db.query<{r:unknown}>(
    'select gridex_certificate_trust.registry_ca_review_v1($1,$2,$3,$4,$5,$6,$7,$8,$9) r', values)
  return rows[0].r
}
beforeAll(async () => {
  await db.exec(`
    create role anon; create role authenticated; create role service_role;
    create schema gridex_certificate_trust; create schema gridex_registry_import;
    create table public.companies(id uuid, status text, is_active boolean, is_paused boolean,
      lifecycle_status text, archived_at timestamptz, closed_at timestamptz, suspended_at timestamptz);
    create table public.platform_actor_routes(id uuid,actor_id uuid,party_id text,interchange_party_id text,wire text);
    create table public.ediel_certificates(id uuid,fp text,owner_ediel_id text,company_id uuid,
      scope text default 'platform_shared',environment text default 'production',usage text default 'outbound_recipient',
      purpose text default 'encryption',status text default 'valid',encryption_status text,metadata jsonb default '{}',
      valid_from timestamptz default now()-interval '1 hour',valid_to timestamptz default now()+interval '1 hour',
      certificate_valid_from timestamptz,certificate_valid_to timestamptz,revoked boolean default false);
    create table gridex_certificate_trust.ca_root_decisions(id uuid,version text,environment text,
      approved_at timestamptz,valid_from timestamptz,valid_to timestamptz,root_der bytea,root_sha256 text);
    create table gridex_certificate_trust.ca_root_revocations(decision_id uuid);
    create table public.proof(b jsonb, hold text);
    create function gridex_registry_import.published_route_hold_v1(uuid,uuid,uuid,uuid)
      returns text language sql as $$ select hold from public.proof $$;
    create function gridex_certificate_trust.platform_recipient_routes_v1(text,uuid)
      returns table(owner_id uuid,actor_id uuid,route_id uuid,family text,address text,subaddress text)
      language sql as $$ select '${owner}'::uuid,'${actor}'::uuid,'${route}'::uuid,'PRODAT'::text,'${address}'::text,'SCH'::text $$;
    create function gridex_certificate_trust.ca_route_digest_v1(text,public.platform_actor_routes)
      returns text language sql as $$ select ($2).wire $$;
    create function gridex_certificate_trust.certificate_fingerprint_v1(public.ediel_certificates)
      returns text language sql as $$ select ($1).fp $$;
    create function gridex_certificate_trust.recipient_revocation_known_v1(uuid,public.ediel_certificates)
      returns boolean language sql as $$ select ($2).revoked $$;
    create function gridex_certificate_trust.platform_recipient_binding_v1(text,jsonb,boolean)
      returns jsonb language sql as $$ select b from public.proof where $3 is false $$;
    create function gridex_certificate_trust.ca_root_fields_v1(bytea,timestamptz,timestamptz,text)
      returns boolean language sql as $$ select $4='v3' and $1=convert_to('synthetic-root','UTF8') $$;
    ${migration}
  `)
},30_000)
beforeEach(async () => {
  await db.exec(`begin;
    insert into public.companies values ('${company}','active',true,false,'active',null,null,null);
    insert into public.platform_actor_routes values ('${route}','${actor}','70101','70101','${wire}');
    insert into public.ediel_certificates(id,fp,owner_ediel_id) values
      ('${primary}',repeat('1',64),'70101'),('${second}',repeat('2',64),'70101');
    insert into gridex_certificate_trust.ca_root_decisions values ('${root}','v3','production',
      now()-interval '1 hour',now()-interval '1 day',now()+interval '1 day',convert_to('synthetic-root','UTF8'),'${rootSha256}');
  `)
  await db.query('insert into public.proof values ($1,null)', [JSON.stringify(binding)])
})
afterEach(async () => { await db.exec('rollback') })
afterAll(async () => { await db.close() })

it('returns only metadata agreement and never approves or authorizes', async () => {
  expect(await check()).toEqual({...held,comparison:'matches'})
  const result = await db.query(`select rolname from pg_roles where rolname in ('anon','authenticated','service_role')
    and has_function_privilege(oid,'gridex_certificate_trust.registry_ca_review_v1(uuid,uuid,uuid,uuid,text,text,text,text,jsonb)','execute')`)
  expect(result.rows).toEqual([])
  expect(migration).not.toMatch(/\b(?:grant|insert|update|delete|truncate)\b|security\s+definer/i)
})
it('withdraws a previous match immediately when the decision is revoked', async () => {
  expect(await check()).toEqual({...held,comparison:'matches'})
  await db.query('insert into gridex_certificate_trust.ca_root_revocations values ($1)',[root])
  expect(await check()).toEqual(held)
})
it('never accepts another legal receiver at the same mailbox or a changed technical receiver', async () => {
  expect(await check({...expected,receiverEdielId:'70202'},'70202')).toEqual(held)
  await db.exec("update public.platform_actor_routes set interchange_party_id='70202'")
  expect(await check()).toEqual(held)
})
it('binds mailbox and registered subaddress', async () => {
  expect(await check(expected,'70101',null)).toEqual(held)
  expect(await check(expected,'70101','SCH','other@example.invalid')).toEqual(held)
})
it.each([
  { companyId:id(15) }, { ownerId:id(16) }, { routeId:id(17) }, { planId:id(18) },
  { environment:'test' }, { routeSha256:'c'.repeat(64) }, { binding:{...binding,actorId:id(19)} },
  { leaves:[leaves[0]] }, { leaves:[leaves[0],leaves[0]] },
  { leaves:[leaves[0],{...leaves[1],decisionId:id(20)}] },
  { leaves:[leaves[0],{...leaves[1],rootSha256:'0'.repeat(64)}] },
])('holds a mismatched scope, incomplete or changed set %#',async patch=>{
  expect(await check({...expected,...patch})).toEqual(held)
})
it.each([
  "update public.proof set hold='source_changed'",
  'update public.companies set is_paused=true',
  "update public.ediel_certificates set owner_ediel_id='70202' where fp=repeat('2',64)",
  "update public.ediel_certificates set revoked=true where fp=repeat('2',64)",
  "update public.ediel_certificates set certificate_valid_to=now() where fp=repeat('1',64)",
  `update public.ediel_certificates set company_id='${company}' where fp=repeat('1',64)`,
  "update gridex_certificate_trust.ca_root_decisions set environment='test'",
  "update gridex_certificate_trust.ca_root_decisions set valid_to=now()",
  "insert into gridex_certificate_trust.ca_root_decisions select gen_random_uuid(), version, environment, approved_at, valid_from, valid_to,root_der,root_sha256 from gridex_certificate_trust.ca_root_decisions",
])('rechecks all current inputs %#',async sql=>{
  await db.exec(sql)
  expect(await check()).toEqual(held)
})
