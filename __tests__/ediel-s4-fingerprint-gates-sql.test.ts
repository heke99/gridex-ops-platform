// Rättningsplanen steg 4 spår A: grindar som tål deploy (PGlite, beteendetest).
// Den verkliga grindkedjan 20260930145202 -> 20260930154424 -> 20260930161907 ->
// 20260930165148 laddas, därefter den nya migreringen 20261208800000.
// Tabellerna utanför grinden är smala stubbar med de kolumner funktionerna läser.
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { PGlite } from '@electric-sql/pglite'
import { btree_gist } from '@electric-sql/pglite/contrib/btree_gist'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { computeEdielCapabilityFingerprint } from '@/lib/ediel/capabilityFingerprint'
import { TENANT_INVARIANT_BREACHES_SQL } from './helpers/tenantIsolationInvariantSql'
import { readEdifactInterchangeReference, reissueEdifactInterchangeReference, renewEdifactWireReferences } from '@/lib/ediel/outbox/interchangeReissue'

const migration = (name: string) => readFileSync(`supabase/migrations/${name}`, 'utf8')
const uid = (n: number) => `00000000-0000-0000-0000-${String(n).padStart(12, '0')}`
const company = uid(1), message = uid(2), actor = uid(3), otherCompany = uid(500), automation = uid(700)
const components = { editionHash: 'e'.repeat(64), migrationHead: '20261208800000', bundleHash: 'b'.repeat(64) }
const fingerprint = computeEdielCapabilityFingerprint(components)
const changedComponents = { ...components, bundleHash: 'c'.repeat(64) }
const changedFingerprint = computeEdielCapabilityFingerprint(changedComponents)
const sha = (c: string) => c.repeat(40)
let db: PGlite

const scopeArgs = (fp: string) => [company, message, actor, 'electricity_supplier', 'PRODAT', 'Z01', 'L', null, fp, 'a'.repeat(64)]
const placeholders = Array.from({ length: 10 }, (_, n) => `$${n + 1}`).join(',')
const readiness = async (fp = fingerprint) => (await db.query<{ result: { ready: boolean; dependencyHash: string; dependencies: Record<string, unknown> } }>(
  `select public.ediel_scoped_capability_readiness_v1(${placeholders}) result`, scopeArgs(fp))).rows[0].result
const receipt = (releaseSha: string, ci: string, deployment: string, comps = components, fp = fingerprint) => db.query(
  'select public.ediel_record_capability_release_receipt_v1($1,$2,$3,$4,$5,$6::jsonb) r', [releaseSha, ci, deployment, 'production', fp, JSON.stringify(comps)])
const requireSend = (msg = message) => db.query('select public.ediel_require_scoped_capability_for_message_v1($1,$2)', [company, msg])

beforeAll(async () => {
  db = new PGlite({ extensions: { btree_gist } })
  await db.exec(`create role anon;create role authenticated;create role service_role;create schema extensions;create schema gridex_utilts_binding;create schema auth;
   create function auth.uid() returns uuid language sql stable as 'select null::uuid';
   create function extensions.digest(bytea,text) returns bytea language sql immutable as 'select sha256($1)';
   create table public.companies(id uuid primary key);
   create table public.platform_table_classification (table_name text primary key, kind text not null, rationale text not null, null_company_meaning text, classified_by text);
   create function public.gridex_can_read_company(c uuid) returns boolean language sql stable as 'select true';
   create table public.user_profiles(id uuid primary key,user_status text);
   create table public.company_memberships(company_id uuid,user_id uuid,status text,is_active boolean);
   create table public.company_permissions_fixture(company_id uuid,user_id uuid,permission text);
   create function public.gridex_actor_has_company_permission(a uuid,c uuid,p text) returns boolean language sql stable as
     'select exists(select 1 from public.company_permissions_fixture f where f.user_id=a and f.company_id=c and f.permission=p)';
   create function public.canonical_current_ediel_engine_schema_version() returns text language sql stable as $$select '20260713100000-ediel-completion-and-platform-contract'$$;
   create table public.ediel_configuration_snapshots(id uuid);
   create table public.platform_release_receipts(id uuid primary key default gen_random_uuid(),release_sha text,ci_run_id text,deployment_id text,environment text,status text,evidence jsonb not null default '{}',verified_at timestamptz,recorded_at timestamptz,schema_migration_version text,unique(environment,release_sha,schema_migration_version));
   create table public.ediel_messages(id uuid,company_id uuid,environment text,direction text,message_family text,message_code text,rule_pack_checksum text,raw_payload text,route_profile_id uuid,communication_route_id uuid,canonical_rule_pack_id uuid,rule_profile_version_id uuid,customer_id uuid,status text,parsed_payload jsonb);
   create table public.ediel_route_profiles(id uuid,company_id uuid,environment text,is_enabled boolean,is_active boolean,communication_route_id uuid,certificate_id uuid,receiver_certificate_id uuid,sender_ediel_id text,receiver_ediel_id text,sender_sub_address text,sender_subaddress text,receiver_sub_address text,receiver_subaddress text,mailbox_id uuid,transport_profile_id uuid,metadata jsonb default '{}',route_version integer default 1,created_by uuid,updated_by uuid,updated_at timestamptz default now());
   create table public.ediel_route_history(route_profile_id uuid,company_id uuid,route_version integer,snapshot jsonb,change_reason text,created_by uuid,unique(route_profile_id,route_version));
   create table public.communication_routes(id uuid,company_id uuid,is_active boolean,environment_type text,target_email text,endpoint text,counterparty_ediel_id text);
   create table public.platform_actor_routes(id uuid,actor_id uuid,environment text,message_family text,application_reference text,subaddress text,communication_type text,communication_address text,party_id text,interchange_party_id text,is_verified boolean,status text,source text,metadata jsonb);
   create table public.ediel_certificates(id uuid,company_id uuid,certificate_fingerprint text,certificate_valid_from timestamptz,certificate_valid_to timestamptz,status text,encryption_status text);
   create table public.tenant_ediel_profiles(id uuid,company_id uuid,environment text,market text,is_enabled boolean,valid_from timestamptz,valid_to timestamptz);
   create table public.tenant_actor_identifiers(id uuid primary key default gen_random_uuid(),company_id uuid,environment text,actor_id uuid,identifier_type text,identifier_value text,qualifier text,subaddress text,valid_from timestamptz,valid_to timestamptz);
   create table public.tenant_actor_roles(id uuid,company_id uuid,environment text,actor_id uuid,role_code text,valid_from timestamptz,valid_to timestamptz);
   create table public.tenant_counterparty_relations(id uuid,company_id uuid,environment text,counterparty_actor_id uuid,relation_type text,is_enabled boolean,valid_from timestamptz,valid_to timestamptz);
   create table public.platform_actor_identifiers(id uuid,actor_id uuid,identifier_type text,identifier_value text,valid_from date,valid_to date);
   create table public.tenant_message_capabilities(id uuid primary key default gen_random_uuid(),company_id uuid,environment text,message_family text,message_code text,transaction_subtype text,direction text,is_enabled boolean,valid_from timestamptz,valid_to timestamptz,metadata jsonb not null default '{}');
   create table public.ediel_service_assignments(id uuid,company_id uuid,environment text,provider_actor_id uuid,customer_id uuid);
   create table public.ediel_assignment_permission_links(id uuid,company_id uuid,permission_id uuid,assignment_id uuid);
   create table public.metering_permissions(id uuid,company_id uuid);
   create table public.ediel_data_access_grants(id uuid,company_id uuid,permission_link_id uuid);
   create function public.ediel_service_assignment_assessment_v1(uuid,uuid) returns jsonb language sql as $$select '{"status":"held"}'::jsonb$$;
   create table public.ediel_rule_packs(id uuid,family text,market text,status text,source_hash text,guide_version text,guide_revision text,valid_from date,valid_to date);
   create table public.ediel_message_profiles(id uuid,rule_pack_id uuid,profile_key text,transaction_subtype text,profile jsonb,is_enabled boolean,message_code text,direction text);
   create table public.ediel_rule_profile_versions(id uuid,company_id uuid,version text,status text,checksum text,source_revision text);
   create table public.platform_runtime_readiness(id boolean,is_ready boolean);
   create table public.ediel_certification_evidence(id uuid primary key default gen_random_uuid(),company_id uuid,environment text,status text,external_reference text,evidence_document_reference text,approved_by uuid,approved_at timestamptz,tested_at timestamptz,valid_until timestamptz,metadata jsonb not null default '{}',evidence_type text,engine_schema_version text not null default '20260713100000-ediel-completion-and-platform-contract',created_at timestamptz not null default now(),updated_at timestamptz not null default now(),unique(company_id,environment,evidence_type,engine_schema_version));`)
  const inherited = migration('20260923135706_ediel_utilts_consumption_binding_v1.sql')
  await db.exec(inherited.slice(inherited.indexOf('CREATE FUNCTION gridex_utilts_binding.wire_tokens_v1'), inherited.indexOf('REVOKE ALL ON FUNCTION gridex_utilts_binding.wire_tokens_v1')))
  for (const name of ['20260930145202_ediel_scoped_capability_readiness.sql', '20260930154424_ediel_readiness_current_rule_dependencies.sql', '20260930161907_ediel_readiness_current_source_scope.sql']) await db.exec(migration(name))
  const routeHistory = migration('20260601184500_ediel_runtime_hardening_rls_route_history.sql')
  await db.exec(routeHistory.slice(routeHistory.indexOf('create or replace function public.gridex_capture_ediel_route_profile_history'), routeHistory.lastIndexOf('commit;')))
  await db.exec(migration('20260930165148_ediel_monotonic_route_security_dependencies.sql'))
  await db.exec(migration('20261208800000_ediel_capability_fingerprint_gates.sql'))
  await db.exec(`alter table ediel_messages add column interchange_reference text, add column related_message_id uuid, add column created_at timestamptz not null default now();
   create table public.ediel_outbox(id uuid primary key default gen_random_uuid(),company_id uuid,ediel_message_id uuid not null,status text not null,lock_key text not null unique,payload jsonb not null default '{}',attempts integer not null default 0,last_error text,queued_at timestamptz,created_by uuid,updated_by uuid,created_at timestamptz not null default now());
   alter table tenant_counterparty_relations add column mandate_roles text[] not null default array[]::text[]`)
  // Verkliga insert-objekt på ediel_messages: namnrymdstriggern och de unika
  // indexen/uteslutningsvillkoret för affärskälla och kvittens, ur sina migreringar.
  await db.exec(`alter table ediel_messages add column outbound_request_id uuid, add column receiver_ediel_id text, add column message_version text,
   add column transaction_reference text, add column message_reference text, add primary key (id);create extension if not exists btree_gist schema extensions`)
  for (const name of ['20260930171116_ediel_wire_reference_namespace.sql', '20261002233500_ediel_wire_namespace_aperak_message_level_bgm.sql']) await db.exec(migration(name))
  const scope = migration('20261009121545_ediel_source_bound_ack_origination_index.sql')
  const constant = (tag: string) => scope.slice(scope.indexOf(`$${tag}$`) + tag.length + 2, scope.indexOf(`$${tag}$`, scope.indexOf(`$${tag}$`) + 1))
  await db.exec(`${constant('post')};${constant('ack')};${constant('ddl')}`)
  await db.exec(migration('20261208801000_ediel_requeue_new_interchange.sql'))
  // The legacy ledger (20261208530000) is outside this harness; its rebuild entry is a declared stub.
  await db.exec(`create function gridex_ediel_wire_namespace.inspect_legacy_v1() returns integer language sql as 'select 0'`)
  await db.exec(migration('20261208802000_ediel_requeue_wire_references.sql'))
  await db.exec(`insert into companies values('${company}'),('${otherCompany}');insert into platform_runtime_readiness values(true,true);
   insert into ediel_messages values('${message}','${company}','production','outbound','PRODAT','Z01',repeat('a',64),'UNB+UNOC:3+54321:14+91101:14+260930:1200+I++23-DDQ-PRODAT''UNH+1+PRODAT:D:97A:UN:E2SE6A''BGM+Z01+DOC+9''CCI++Z13''CAV+Z22''','${uid(4)}','${uid(5)}','${uid(100)}','${uid(101)}',null,'queued','{}');
   insert into ediel_rule_packs values('${uid(100)}','PRODAT','electricity','active',repeat('a',64),'26.A','3','2000-01-01',null);
   insert into ediel_message_profiles values('${uid(101)}','${uid(100)}','scoped-z01','L','{"reasonForTransaction":"Z22"}',true,'Z01','outbound');
   insert into ediel_route_profiles(id,company_id,environment,is_enabled,is_active,communication_route_id,sender_ediel_id,receiver_ediel_id) values('${uid(4)}','${company}','production',true,true,'${uid(5)}','54321','91101');
   insert into communication_routes values('${uid(5)}','${company}',true,'production','original@example.invalid','original@example.invalid','91101');
   insert into tenant_ediel_profiles values('${uid(6)}','${company}','production','electricity',true,'2000-01-01',null),('${uid(506)}','${otherCompany}','production','electricity',true,'2000-01-01',null);
   insert into tenant_actor_identifiers(id,company_id,environment,actor_id,identifier_type,identifier_value,valid_from) values('${uid(7)}','${company}','production','${actor}','EdielId','54321','2000-01-01');
   insert into tenant_actor_roles values('${uid(8)}','${company}','production','${actor}','electricity_supplier','2000-01-01',null);
   insert into tenant_message_capabilities(id,company_id,environment,message_family,message_code,transaction_subtype,direction,is_enabled,valid_from) values('${uid(10)}','${company}','production','PRODAT','Z01','L','outbound',true,'2000-01-01');`)
})
afterAll(async () => { await db?.close() })

describe('grindbeviset binds till förmågefingeravtrycket', () => {
  it('avvisar ett releasekvitto vars fingeravtryck inte motsvarar komponenterna', async () => {
    await expect(receipt(sha('1'), 'ci-1', 'dpl-1', components, changedFingerprint)).rejects.toThrow(/ediel_release_receipt_fingerprint_mismatch/)
    await expect(receipt('not-a-sha', 'ci-1', 'dpl-1')).rejects.toThrow(/ediel_release_receipt_invalid/)
    await expect(receipt(sha('1'), 'ci-1', 'dpl-1', { ...components, extra: 'x' } as typeof components)).rejects.toThrow(/ediel_release_receipt_invalid/)
  })

  it('en deploy med oförändrat fingeravtryck behåller beroendehash och beviset, en ändrad förmåga håller sändning', async () => {
    await receipt(sha('1'), 'ci-1', 'dpl-1')
    const first = await readiness()
    expect(first.ready).toBe(false)
    expect(first.dependencies).not.toHaveProperty('releaseSha')
    expect(first.dependencies).not.toHaveProperty('releaseReceipt')
    expect(first.dependencies.deploymentCapabilityFingerprint).toBe(fingerprint)
    const ids = ['TGT', 'AGT', 'SHADOW_PRODUCTION', 'LIVE_TENANT_INTEGRITY', 'RESTORE_REPLAY'].map((type, i) => ({ type, id: uid(20 + i) }))
    for (const evidence of ids) {
      const metadata = { edielScopedReadiness: { scope: (first as unknown as { scope: unknown }).scope, dependencyHash: first.dependencyHash,
        tests: [{ testId: 'S4-FIXTURE', sourceRevision: 'fixture', evidenceReference: 'fixture', capabilityFingerprint: fingerprint, result: 'passed', payloadSha256: 'b'.repeat(64) }] } }
      await db.query(`insert into ediel_certification_evidence(id,company_id,environment,status,external_reference,evidence_document_reference,approved_by,approved_at,tested_at,valid_until,metadata,evidence_type)
        values($1,$2,'production','passed','SYNTHETIC','SYNTHETIC',$3,'2000-01-01','2000-01-01','2099-12-31',$4,$5)`, [evidence.id, company, actor, JSON.stringify(metadata), evidence.type])
    }
    const proof = await db.query<{ id: string }>(`select public.ediel_record_scoped_capability_evidence_v1(${placeholders},$11,$12::uuid[],$13::timestamptz) id`,
      [...scopeArgs(fingerprint), first.dependencyHash, ids.map(e => e.id), '2099-01-01'])
    expect(proof.rows[0].id).toBeTruthy()
    await requireSend()

    // Ny deploy: ny release-SHA, ny CI-körning och nytt deploy-id, samma förmåga.
    await receipt(sha('2'), 'ci-2', 'dpl-2')
    const afterDeploy = await readiness()
    expect(afterDeploy.dependencyHash).toBe(first.dependencyHash)
    expect(afterDeploy.ready).toBe(true)
    // Ett annat bolag får inget svar om samma meddelande och aktör, trots att det egna bolaget är klart.
    await expect(db.query(`select public.ediel_scoped_capability_readiness_v1(${placeholders})`, [otherCompany, ...scopeArgs(fingerprint).slice(1)]))
      .rejects.toThrow(/ediel_scoped_capability_evidence_required/)
    await requireSend()

    // En verkligt ändrad förmåga (ny Ediel-bundle) håller sändning tills nytt bevis finns.
    await receipt(sha('3'), 'ci-3', 'dpl-3', changedComponents, changedFingerprint)
    await expect(readiness()).rejects.toThrow(/ediel_scoped_capability_evidence_required/)
    expect((await readiness(changedFingerprint)).ready).toBe(false)
    await expect(requireSend()).rejects.toThrow(/ediel_scoped_capability_evidence_required/)
  })

  it('föreskrivna kvittenser spärras aldrig av grinden', async () => {
    for (const [family, code, n] of [['CONTRL', 'CONTRL', 30], ['APERAK', 'APERAK', 31], ['UTILTS', 'ERR', 32]] as const) {
      await db.query(`insert into ediel_messages(id,company_id,environment,direction,message_family,message_code,status) values($1,$2,'production','outbound',$3,$4,'queued')`, [uid(n), company, family, code])
      await requireSend(uid(n))
    }
  })
})

describe('självtest och hälsocron skriver bevis och beredskap', () => {
  it('självtestet godkänns bara för ett CI-kvitterat fingeravtryck', async () => {
    const unknown = computeEdielCapabilityFingerprint({ ...components, editionHash: 'd'.repeat(64) })
    const failed = await db.query<{ r: { result: string } }>('select public.ediel_record_capability_self_test_v1($1,$2,$3::jsonb) r', ['production', unknown, JSON.stringify([{ id: 'rule_edition', ok: true }])])
    expect(failed.rows[0].r.result).toBe('failed')
    const passed = await db.query<{ r: { result: string } }>('select public.ediel_record_capability_self_test_v1($1,$2,$3::jsonb) r', ['production', changedFingerprint, JSON.stringify([{ id: 'rule_edition', ok: true }])])
    expect(passed.rows[0].r.result).toBe('passed')
    await expect(db.exec('delete from gridex_ediel_readiness.capability_self_tests')).rejects.toThrow(/ediel_scoped_evidence_immutable/)
  })

  it('automationsaktören prövas per bolag: medlemskap i ett annat bolag räcker inte', async () => {
    await db.exec(`insert into user_profiles values('${automation}','active');
      insert into company_memberships values('${otherCompany}','${automation}','active',true);
      insert into company_permissions_fixture values('${otherCompany}','${automation}','ediel.send')`)
    const record = (c: string) => db.query<{ r: { ready: boolean; checks: Array<{ id: string; ok: boolean; action: string }> } }>(
      'select public.ediel_record_company_gate_readiness_v1($1,$2,$3,$4) r', [c, 'production', changedFingerprint, automation])
    const own = (await record(company)).rows[0].r
    expect(own.checks.find(c => c.id === 'automation_actor')).toMatchObject({ ok: false, action: 'grant_automation_actor_membership' })
    expect(own.ready).toBe(false)
    const other = (await record(otherCompany)).rows[0].r
    expect(other.checks.find(c => c.id === 'automation_actor')?.ok).toBe(true)
    expect(other.ready).toBe(true)
    await db.exec(`insert into company_memberships values('${company}','${automation}','active',true);insert into company_permissions_fixture values('${company}','${automation}','ediel.send')`)
    expect((await record(company)).rows[0].r.ready).toBe(true)
    const rows = await db.query<{ company_id: string }>('select company_id from ediel_company_gate_readiness order by company_id')
    expect(rows.rows.map(r => r.company_id)).toEqual([company, otherCompany])
  })

  it('beredskapen kräver pilotbevis från pilotskrivaren när bolaget har sänt i produktion', async () => {
    await db.query(`insert into ediel_messages(id,company_id,environment,direction,message_family,message_code,status) values($1,$2,'production','outbound','PRODAT','Z01','sent')`, [uid(40), company])
    const gate = async () => (await db.query<{ r: { ready: boolean; checks: Array<{ id: string; ok: boolean }> } }>(
      'select public.ediel_record_company_gate_readiness_v1($1,$2,$3,$4) r', [company, 'production', changedFingerprint, automation])).rows[0].r
    expect((await gate()).checks.find(c => c.id === 'limited_pilot')?.ok).toBe(false)
    await db.query(`select public.ediel_record_limited_pilot_evidence_v1($1,$2,$3,'PILOT-REF','DOC-REF',null)`, [company, uid(40), automation])
    expect((await gate()).ready).toBe(true)
  })
})

describe('LIMITED_PILOT har en skrivare', () => {
  it('direkt skrivning av LIMITED_PILOT avvisas, andra evidenstyper påverkas inte', async () => {
    await expect(db.query(`insert into ediel_certification_evidence(company_id,environment,status,evidence_type,metadata) values($1,'production','passed','LIMITED_PILOT','{}')`, [otherCompany]))
      .rejects.toThrow(/ediel_limited_pilot_single_writer/)
    await expect(db.query(`update ediel_certification_evidence set status='revoked' where evidence_type='LIMITED_PILOT'`)).rejects.toThrow(/ediel_limited_pilot_single_writer/)
    await db.query(`insert into ediel_certification_evidence(company_id,environment,status,evidence_type) values($1,'production','pending','TGT')`, [otherCompany])
  })

  it('pilotskrivaren kräver ett verkligt sänt produktionsmeddelande i samma bolag, aldrig en kvittens', async () => {
    await expect(db.query(`select public.ediel_record_limited_pilot_evidence_v1($1,$2,$3,'R','D',null)`, [otherCompany, uid(40), automation])).rejects.toThrow(/requires_real_production_send/)
    await db.query(`update ediel_messages set status='sent' where id=$1`, [uid(30)])
    await expect(db.query(`select public.ediel_record_limited_pilot_evidence_v1($1,$2,$3,'R','D',null)`, [company, uid(30), automation])).rejects.toThrow(/requires_real_production_send/)
    const setting = await db.query<{ s: string | null }>(`select current_setting('gridex.ediel_limited_pilot_writer', true) s`)
    expect(setting.rows[0].s ?? '').toBe('')
  })
})

describe('kapabiliteter och identitet skrivs via adminåtgärd med revisionslogg', () => {
  it('kapabilitet slås av och på med före- och efterläge i loggen', async () => {
    const set = (enabled: boolean) => db.query('select public.ediel_admin_set_message_capability_v1($1,$2,$3,$4,$5,$6,$7,$8,$9)',
      [company, automation, 'production', 'PRODAT', 'Z04', 'L', 'outbound', enabled, 'Pilot av Z04'])
    await set(true); await set(true)
    expect((await db.query(`select count(*)::int n from tenant_message_capabilities where company_id=$1 and message_code='Z04' and valid_to is null`, [company])).rows[0]).toEqual({ n: 1 })
    await set(false)
    expect((await db.query(`select count(*)::int n from tenant_message_capabilities where company_id=$1 and message_code='Z04' and valid_to is null`, [company])).rows[0]).toEqual({ n: 0 })
    const audit = await db.query<{ action: string; before_n: number; after_n: number }>(`select action,jsonb_array_length(before_state) before_n,jsonb_array_length(after_state) after_n from ediel_gate_admin_audit where company_id=$1 order by recorded_at`, [company])
    expect(audit.rows).toEqual([
      { action: 'message_capability.set', before_n: 0, after_n: 1 },
      { action: 'message_capability.set', before_n: 1, after_n: 1 },
      { action: 'message_capability.set', before_n: 1, after_n: 0 },
    ])
    await expect(db.query('select public.ediel_admin_set_message_capability_v1($1,$2,$3,$4,$5,$6,$7,$8,$9)', [company, automation, 'production', 'PRODAT', 'Z04', 'L', 'outbound', true, ''])).rejects.toThrow(/ediel_gate_admin_invalid/)
    await expect(db.exec('delete from ediel_gate_admin_audit')).rejects.toThrow(/ediel_scoped_evidence_immutable/)
  })

  it('identiteten byts så att bolaget har ett aktivt juridiskt Ediel-id, och bytet loggas', async () => {
    await db.query('select public.ediel_admin_set_actor_identifier_v1($1,$2,$3,$4,$5,$6)', [otherCompany, automation, 'production', uid(501), '11111', 'Nytt id'])
    await db.query('select public.ediel_admin_set_actor_identifier_v1($1,$2,$3,$4,$5,$6)', [otherCompany, automation, 'production', uid(501), '22222', 'Byte av id'])
    const active = await db.query<{ identifier_value: string }>(`select identifier_value from tenant_actor_identifiers where company_id=$1 and (valid_to is null or valid_to>clock_timestamp())`, [otherCompany])
    expect(active.rows).toEqual([{ identifier_value: '22222' }])
    expect((await db.query(`select count(*)::int n from ediel_gate_admin_audit where company_id=$1 and action='actor_identifier.set'`, [otherCompany])).rows[0]).toEqual({ n: 2 })
    // Bolag A:s identitet påverkas inte.
    expect((await db.query(`select identifier_value from tenant_actor_identifiers where company_id=$1 and valid_to is null`, [company])).rows).toEqual([{ identifier_value: '54321' }])
  })

  it('bara service_role kör skrivfunktionerna', async () => {
    const acl = await db.query<Record<string, boolean>>(`select
      has_function_privilege('authenticated','public.ediel_record_capability_release_receipt_v1(text,text,text,text,text,jsonb)','execute') receipt,
      has_function_privilege('authenticated','public.ediel_record_company_gate_readiness_v1(uuid,text,text,uuid)','execute') gate,
      has_function_privilege('authenticated','public.ediel_admin_set_message_capability_v1(uuid,uuid,text,text,text,text,text,boolean,text)','execute') capability,
      has_function_privilege('service_role','public.ediel_record_limited_pilot_evidence_v1(uuid,uuid,uuid,text,text,timestamptz)','execute') pilot,
      has_table_privilege('service_role','public.ediel_company_gate_readiness','insert') direct_gate_write`)
    expect(acl.rows[0]).toEqual({ receipt: false, gate: false, capability: false, pilot: true, direct_gate_write: false })
  })
})

it('fingeravtrycket i SQL är samma som i TypeScript', async () => {
  const sql = await db.query<{ fp: string }>('select gridex_ediel_readiness.capability_fingerprint_v1($1::jsonb) fp', [JSON.stringify(components)])
  expect(sql.rows[0].fp).toBe(fingerprint)
  expect(fingerprint).toBe(createHash('sha256').update(JSON.stringify({ bundleHash: components.bundleHash, editionHash: components.editionHash, migrationHead: components.migrationHead })).digest('hex'))
})

describe('köa om med nya trådreferenser genom de verkliga insert-triggrarna', () => {
  // Namnrymdstriggern (20260930171116 och följande), ux_ediel_outbound_source,
  // ux_ediel_ack_related och ediel_ack_business_legacy_scope_excl är de verkliga
  // objekten ur sina migreringar. Inga RPC:er är mockade.
  const original = uid(800), outbox = uid(801), operator = uid(802), request = uid(803)
  // Ägarvittnet förbereds av anroparen; i den verkliga databasen prövar och förbrukar triggern
  // ediel_consume_outbound_owner_witness det.
  const witness = uid(804)
  const raw = "UNB+UNOC:3+54321:14+91101:14+261208:1200+OLDREF++23-DDQ-PRODAT'UNH+OLDUNH+PRODAT:D:97A:UN:E2SE6A'BGM+Z01+DOC800+9'IDE+24+TX800'RFF+DM:OWN800'UNT+5+OLDUNH'UNZ+1+OLDREF'"
  let counter = 0
  const allocate = () => `R${String(++counter).padStart(6, '0')}N`
  const requeue = (newRaw: string, ref: string, actor = operator, box = outbox, c = company) => db.query<{ r: { messageId: string; outboxId: string; renewedReferences: Record<string, string> } }>(
    'select public.ediel_requeue_outbound_new_interchange_v1($1,$2,$3,$4,$5,$6,$7) r', [c, box, actor, newRaw, ref, 'Mottagaren svarade inte', witness])
  beforeAll(async () => {
    await db.exec(`alter table ediel_messages add column if not exists execution_context_snapshot jsonb not null default '{}'`)
    await db.query(`insert into ediel_messages(id,company_id,environment,direction,message_family,message_code,raw_payload,status,interchange_reference,message_reference,transaction_reference,outbound_request_id,receiver_ediel_id,message_version,parsed_payload)
      values($1,$2,'production','outbound','PRODAT','Z01',$3,'failed','OLDREF','OLDUNH','TX800',$4,'91101','E2SE6A','{"k":1}')`, [original, company, raw, request])
    await db.query(`update ediel_messages set execution_context_snapshot = '{"outboundOwnerWitnessId":"original-witness","executionContext":{"k":2}}' where id = $1`, [original])
    await db.query(`insert into ediel_outbox(id,company_id,ediel_message_id,status,lock_key,last_error,attempts) values($1,$2,$3,'failed','orig-lock','smtp 550',3)`, [outbox, company, original])
    await db.query(`insert into user_profiles values($1,'active')`, [operator])
  })

  it('namnrymdstriggern avvisar en kopia som bara byter UNB/0020', async () => {
    await expect(db.query(`insert into ediel_messages(id,company_id,environment,direction,message_family,message_code,raw_payload,status) values($1,$2,'production','outbound','PRODAT','Z01',$3,'queued')`,
      [uid(899), company, reissueEdifactInterchangeReference(raw, 'ONLYUNB')])).rejects.toThrow(/ediel_wire_reference/)
  })

  it('kräver operatör med medlemskap och sändbehörighet i just detta bolag', async () => {
    const renewed = renewEdifactWireReferences(raw, allocate).rawPayload
    await expect(requeue(renewed, readEdifactInterchangeReference(renewed))).rejects.toThrow(/ediel_requeue_actor_forbidden/)
    await db.query(`insert into company_memberships values($1,$2,'active',true)`, [otherCompany, operator])
    await db.query(`insert into company_permissions_fixture values($1,$2,'communication.send')`, [otherCompany, operator])
    await expect(requeue(renewed, readEdifactInterchangeReference(renewed))).rejects.toThrow(/ediel_requeue_actor_forbidden/)
    await expect(requeue(renewed, readEdifactInterchangeReference(renewed), operator, outbox, otherCompany)).rejects.toThrow(/ediel_requeue_outbox_not_found/)
    await db.query(`insert into company_memberships values($1,$2,'active',true)`, [company, operator])
    await db.query(`insert into company_permissions_fixture values($1,$2,'communication.send')`, [company, operator])
  })

  it('kräver ett eget ägarvittne för affärsmeddelanden och kvittenser som bär ett', async () => {
    const renewed = renewEdifactWireReferences(raw, allocate).rawPayload
    await expect(db.query('select public.ediel_requeue_outbound_new_interchange_v1($1,$2,$3,$4,$5,$6,$7)', [company, outbox, operator, renewed, readEdifactInterchangeReference(renewed), 'Utan vittne', null]))
      .rejects.toThrow(/ediel_requeue_owner_witness_required/)
    expect((await db.query('select count(*)::int n from ediel_outbound_requeues')).rows[0]).toEqual({ n: 0 })
  })

  it('vägrar återanvända referenser och ändrat affärsinnehåll', async () => {
    await expect(requeue(raw, 'OLDREF')).rejects.toThrow(/wire_references_not_new/)
    const onlyUnb = reissueEdifactInterchangeReference(raw, 'ONLYUNB2')
    await expect(requeue(onlyUnb, 'ONLYUNB2')).rejects.toThrow(/wire_references_not_new|business_content_changed/)
    const changed = renewEdifactWireReferences(raw.replace('BGM+Z01', 'BGM+Z03'), allocate).rawPayload
    await expect(requeue(changed, readEdifactInterchangeReference(changed))).rejects.toThrow(/business_content_changed/)
  })

  it('skapar nytt meddelande och ny outbox-post genom triggrar och unika index, originalet orört', async () => {
    const snapshot = async () => (await db.query('select to_jsonb(m)::text m from ediel_messages m where id=$1 union all select to_jsonb(o)::text from ediel_outbox o where id=$2', [original, outbox])).rows
    const before = await snapshot()
    const { rawPayload, renewed } = renewEdifactWireReferences(raw, allocate)
    const result = (await requeue(rawPayload, readEdifactInterchangeReference(rawPayload))).rows[0].r
    expect(await snapshot()).toEqual(before)
    expect(result.renewedReferences).toEqual(renewed)
    // Ersättaren bär sitt eget ägarvittne; originalets följer inte med.
    expect((await db.query<{ w: string; own: string | null }>(`select n.execution_context_snapshot->>'outboundOwnerWitnessId' w, o.execution_context_snapshot->>'outboundOwnerWitnessId' own from ediel_messages n, ediel_messages o where n.id=$1 and o.id=$2`, [result.messageId, original])).rows[0]).toEqual({ w: witness, own: 'original-witness' })
    const created = (await db.query<Record<string, unknown>>('select status,interchange_reference,message_reference,transaction_reference,related_message_id,requeue_of_message_id,outbound_request_id,raw_payload,parsed_payload from ediel_messages where id=$1', [result.messageId])).rows[0]
    expect(created).toMatchObject({ status: 'queued', interchange_reference: renewed.OLDREF, message_reference: renewed.OLDUNH, transaction_reference: renewed.TX800,
      related_message_id: null, requeue_of_message_id: original, outbound_request_id: request, parsed_payload: { k: 1 } })
    let restored = String(created.raw_payload)
    for (const [old, fresh] of Object.entries(renewed)) restored = restored.replaceAll(fresh, old)
    expect(restored).toBe(raw)
    const reservations = (await db.query<{ n: number }>('select count(*)::int n from gridex_ediel_wire_namespace.reservations where source_message_id=$1', [result.messageId])).rows[0].n
    expect(reservations).toBe(5)
    const box = (await db.query<Record<string, unknown>>('select status,ediel_message_id,attempts,last_error,payload from ediel_outbox where id=$1', [result.outboxId])).rows[0]
    expect(box).toMatchObject({ status: 'queued', ediel_message_id: result.messageId, attempts: 0, last_error: null, payload: { requeueOfOutboxId: outbox } })
    const journal = (await db.query<Record<string, unknown>>('select original_status,original_interchange_reference,new_interchange_reference,actor_user_id from ediel_outbound_requeues where original_message_id=$1', [original])).rows
    expect(journal).toEqual([{ original_status: 'failed', original_interchange_reference: 'OLDREF', new_interchange_reference: renewed.OLDREF, actor_user_id: operator }])
    const again = renewEdifactWireReferences(raw, allocate).rawPayload
    await expect(requeue(again, readEdifactInterchangeReference(again))).rejects.toThrow(/already_superseded/)
    await expect(db.exec('delete from ediel_outbound_requeues')).rejects.toThrow(/ediel_scoped_evidence_immutable/)
    // Utan ersättningsmarkering gäller affärskällans unika index fortfarande.
    await expect(db.query(`insert into ediel_messages(id,company_id,environment,direction,message_family,message_code,status,outbound_request_id,receiver_ediel_id,message_version) values($1,$2,'production','outbound','PRODAT','Z01','draft',$3,'91101','E2SE6A')`, [uid(898), company, request]))
      .rejects.toThrow(/ux_ediel_outbound_source|duplicate key/)
  })

  it('en kvittens behåller länken till det kvitterade meddelandet', async () => {
    const inbound = uid(810), ack = uid(811), ackBox = uid(812)
    const ackRaw = "UNB+UNOC:3+54321:14+91101:14+261208:1300+ACKREF++23-DDQ-PRODAT'UNH+ACKUNH+APERAK:D:96A:UN:E2SE6A'BGM+++27'RFF+ACE:IN810'UNT+4+ACKUNH'UNZ+1+ACKREF'"
    await db.query(`insert into ediel_messages(id,company_id,environment,direction,message_family,message_code,status) values($1,$2,'production','inbound','PRODAT','Z01','received')`, [inbound, company])
    await db.query(`insert into ediel_messages(id,company_id,environment,direction,message_family,message_code,raw_payload,status,interchange_reference,related_message_id,outbound_request_id,receiver_ediel_id,transaction_reference)
      values($1,$2,'production','outbound','APERAK','APERAK',$3,'failed','ACKREF',$4,$5,'91101','IN810')`, [ack, company, ackRaw, inbound, request])
    await db.query(`insert into ediel_outbox(id,company_id,ediel_message_id,status,lock_key) values($1,$2,$3,'blocked','ack-lock')`, [ackBox, company, ack])
    const renewed = renewEdifactWireReferences(ackRaw, allocate).rawPayload
    const result = (await requeue(renewed, readEdifactInterchangeReference(renewed), operator, ackBox)).rows[0].r
    const created = (await db.query<Record<string, unknown>>('select related_message_id,requeue_of_message_id,transaction_reference from ediel_messages where id=$1', [result.messageId])).rows[0]
    expect(created).toEqual({ related_message_id: inbound, requeue_of_message_id: ack, transaction_reference: 'IN810' })
  })

  it('en köad sändning kan inte köas om', async () => {
    const queued = (await db.query<{ id: string }>(`select id from ediel_outbox where status='queued' limit 1`)).rows[0].id
    await expect(requeue('x', 'NEWREF3', operator, queued)).rejects.toThrow(/status_not_requeueable/)
  })
})

describe('tenantinvarianter för spår A:s tabeller (F-6, F-8/F-10, F-14)', () => {
  const tables = ['ediel_company_gate_readiness', 'ediel_gate_admin_audit', 'ediel_outbound_requeues']
  it('klassar tabellerna som tenant', async () => {
    expect((await db.query('select table_name, kind from public.platform_table_classification order by 1')).rows)
      .toEqual(tables.map(table_name => ({ table_name, kind: 'tenant' })))
  })
  it('har restriktivt bolagsskydd för alla kommandon, bolagsscopade unika nycklar och inga verkningslösa policyer', async () => {
    expect((await db.query(TENANT_INVARIANT_BREACHES_SQL, [tables])).rows).toEqual([])
  })
  it('klienter har bara SELECT, anon ingenting', async () => {
    const writable = await db.query(`select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace and n.nspname = 'public'
      where c.relname = any($1) and (has_table_privilege('authenticated', c.oid, 'INSERT, UPDATE, DELETE') or has_table_privilege('anon', c.oid, 'SELECT, INSERT, UPDATE, DELETE'))`, [tables])
    expect(writable.rows).toEqual([])
  })
})

describe('mandatroller prövas mot bolagets roller', () => {
  it('ett ombud kan inte få mandat för en roll som bolaget inte har', async () => {
    await expect(db.query(`insert into tenant_counterparty_relations(id,company_id,environment,relation_type,is_enabled,mandate_roles) values($1,$2,'production','ediel_transport_agent',true,array['grid_owner'])`, [uid(900), company]))
      .rejects.toThrow(/ediel_transport_agent_mandate_role_not_held/)
    await db.query(`insert into tenant_counterparty_relations(id,company_id,environment,relation_type,is_enabled,mandate_roles) values($1,$2,'production','ediel_transport_agent',true,array['electricity_supplier'])`, [uid(901), company])
  })
})
