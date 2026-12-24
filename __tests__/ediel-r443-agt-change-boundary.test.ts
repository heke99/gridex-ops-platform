import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { afterAll, afterEach, beforeAll, beforeEach, expect, it } from 'vitest'

// Synthetic PRODAT Z01 L fixture based on scripts/ediel-scoped-readiness-sql-regression.mjs.
// The wire, role, dependency hash, evidence, status change and send checks run as installed SQL.
const db = new PGlite()
const uid = (n: number) => '00000000-0000-0000-0000-' + String(n).padStart(12, '0')
const args = [uid(1), uid(2), uid(3), 'electricity_supplier', 'PRODAT', 'Z01', 'L', null, 'f'.repeat(64), 'a'.repeat(64)]
const placeholders = args.map((_, n) => '$' + (n + 1)).join(',')
const held = 'ediel_scoped_capability_evidence_required'
const gate = () => db.query('select public.ediel_require_scoped_capability_for_message_v1($1,$2)', [uid(1), uid(2)])
const toggle = (enabled: boolean, relation = 77) => db.query(
  "select public.gridex_admin_set_ediel_transport_agent_status_v1($1,$2,$3,'synthetic',$4)",
  [uid(1), uid(relation), enabled, uid(33)],
)
const readiness = async () => (await db.query<{ result: {
  ready: boolean, dependencyHash: string, scope: object, evidenceId: string | null,
} }>(`select public.ediel_scoped_capability_readiness_v1(${placeholders}) result`, args)).rows[0].result

const kinds = ['TGT', 'AGT', 'SHADOW_PRODUCTION', 'LIVE_TENANT_INTEGRITY', 'RESTORE_REPLAY']
const record = async (agt = 21) => {
  const { dependencyHash } = await readiness()
  const ids = kinds.map((kind, index) => uid(kind === 'AGT' ? agt : 20 + index))
  return db.query(`select public.ediel_record_scoped_capability_evidence_v1(
    ${placeholders},$11,$12::uuid[],clock_timestamp()+interval '1 day')`, [...args, dependencyHash, ids])
}

async function certify(kind: string, id: number, fresh = false) {
  const { scope, dependencyHash } = await readiness()
  const tests = [{ testId: 'local', sourceRevision: 'fixture', evidenceReference: 'fixture',
    capabilityFingerprint: args[8], result: 'passed', payloadSha256: 'b'.repeat(64) }]
  await db.query(`insert into ediel_certification_evidence
    select $1,$2,'production','passed','synthetic','synthetic',$3,clock_timestamp(),
      case when $4 then statement_timestamp() else '2000-01-01'::timestamptz end,null,$5,$6`,
  [uid(id), uid(1), uid(3), fresh, JSON.stringify({ edielScopedReadiness: { scope, dependencyHash, tests } }), kind])
}

beforeAll(async () => {
  const schema = readFileSync('supabase/schema.sql', 'utf8')
  function ddl(name: string, kind = 'FUNCTION') {
    const start = schema.indexOf('CREATE ' + kind + ' ' + name + (kind === 'FUNCTION' ? '(' : ' '))
    const end = schema.indexOf('\n\n--', start)
    if (start < 0 || end < start) throw new Error('Missing schema object ' + name)
    return schema.slice(start, end)
  }
  await db.exec(`create role anon;create role authenticated;create role service_role;create schema extensions;create schema gridex_utilts_binding;
   create function extensions.digest(bytea,text) returns bytea language sql immutable as 'select sha256($1)';
   create table public.companies(id uuid primary key);
   create table public.platform_release_receipts(id uuid, release_sha text, ci_run_id text, deployment_id text, environment text,
      status text, verified_at timestamptz, recorded_at timestamptz, schema_migration_version text);
   create table public.ediel_messages(id uuid, company_id uuid, environment text, direction text, message_family text,
      message_code text, rule_pack_checksum text, raw_payload text, route_profile_id uuid, communication_route_id uuid,
      canonical_rule_pack_id uuid, rule_profile_version_id uuid, customer_id uuid, status text, parsed_payload jsonb);
   create table public.ediel_route_profiles(id uuid, company_id uuid, environment text, is_enabled boolean, is_active boolean,
      communication_route_id uuid, certificate_id uuid, receiver_certificate_id uuid, sender_ediel_id text,
      receiver_ediel_id text, sender_sub_address text, sender_subaddress text, receiver_sub_address text,
      receiver_subaddress text, mailbox_id uuid, transport_profile_id uuid, metadata jsonb default '{}',
      route_version integer default 1, created_by uuid, updated_by uuid, updated_at timestamptz default now());
   create table public.communication_routes(id uuid, company_id uuid, is_active boolean, environment_type text,
      target_email text, endpoint text, counterparty_ediel_id text);
   create table public.platform_actor_routes(id uuid, actor_id uuid, environment text, message_family text,
      application_reference text, subaddress text, communication_type text, communication_address text, party_id text,
      interchange_party_id text, is_verified boolean, status text, source text, metadata jsonb);
   create table public.ediel_certificates(id uuid, company_id uuid, certificate_fingerprint text,
      certificate_valid_from timestamptz, certificate_valid_to timestamptz, status text, encryption_status text);
   create table public.tenant_ediel_profiles(id uuid, company_id uuid, environment text, market text, is_enabled boolean,
      valid_from timestamptz, valid_to timestamptz);
   create table public.tenant_actor_identifiers(id uuid, company_id uuid, environment text, actor_id uuid, identifier_type text,
      identifier_value text, valid_from timestamptz, valid_to timestamptz);
   create table public.tenant_actor_roles(id uuid, company_id uuid, environment text, actor_id uuid, role_code text,
      valid_from timestamptz, valid_to timestamptz);
   create table public.tenant_counterparty_relations(id uuid, company_id uuid, environment text, counterparty_actor_id uuid,
      relation_type text, is_enabled boolean, valid_from timestamptz, valid_to timestamptz);
   create table public.platform_actor_identifiers(id uuid,actor_id uuid,identifier_type text,identifier_value text,valid_from date,valid_to date);
   create table public.tenant_message_capabilities(id uuid, company_id uuid, environment text, message_family text,
      message_code text, transaction_subtype text, direction text, is_enabled boolean, valid_from timestamptz,
      valid_to timestamptz);
   create table public.ediel_service_assignments(id uuid,company_id uuid,environment text,provider_actor_id uuid,customer_id uuid);
   create table public.ediel_assignment_permission_links(id uuid,company_id uuid,permission_id uuid,assignment_id uuid);
   create table public.metering_permissions(id uuid,company_id uuid);
   create table public.ediel_data_access_grants(id uuid,company_id uuid,permission_link_id uuid);
   create table public.ediel_rule_packs(id uuid, family text, market text, status text, source_hash text, guide_version text,
      guide_revision text, valid_from date, valid_to date);
   create table public.ediel_message_profiles(id uuid, rule_pack_id uuid, profile_key text, transaction_subtype text,
      profile jsonb, is_enabled boolean, message_code text, direction text);
   create table public.ediel_rule_profile_versions(id uuid,company_id uuid,version text,status text,checksum text,source_revision text);
   create table public.platform_runtime_readiness(id boolean,is_ready boolean);
   create table public.ediel_certification_evidence(id uuid, company_id uuid, environment text, status text,
      external_reference text, evidence_document_reference text, approved_by uuid, approved_at timestamptz,
      tested_at timestamptz, valid_until timestamptz, metadata jsonb, evidence_type text);`)
  await db.exec(`insert into companies values('${uid(1)}');insert into platform_release_receipts values('${uid(99)}',repeat('f',40),'synthetic-CI','synthetic-deployment','production','verified','2000-01-01','2000-01-01','synthetic-schema');insert into platform_runtime_readiness values(true,true);
   insert into ediel_messages values('${uid(2)}','${uid(1)}','production','outbound','PRODAT','Z01',repeat('a',64),'UNB+UNOC:3+54321:14+91101:14+260930:1200+I++23-DDQ-PRODAT''UNH+1+PRODAT:D:97A:UN:E2SE6A''BGM+Z01+DOC+9''CCI++Z13''CAV+Z22''','${uid(4)}','${uid(5)}','${uid(100)}','${uid(101)}',null,'queued','{}');
   insert into ediel_rule_packs values('${uid(100)}','PRODAT','electricity','active',repeat('a',64),'26.A','3','2000-01-01',null);
   insert into ediel_message_profiles values('${uid(101)}','${uid(100)}','scoped-z01','L','{"reasonForTransaction":"Z22"}',true,'Z01','outbound');
   insert into ediel_route_profiles(id,company_id,environment,is_enabled,is_active,communication_route_id,sender_ediel_id,receiver_ediel_id) values('${uid(4)}','${uid(1)}','production',true,true,'${uid(5)}','54321','91101');
   insert into communication_routes values('${uid(5)}','${uid(1)}',true,'production','original@example.invalid','original@example.invalid','91101');
   insert into tenant_ediel_profiles values('${uid(6)}','${uid(1)}','production','electricity',true,'2000-01-01',null);
   insert into tenant_actor_identifiers values('${uid(7)}','${uid(1)}','production','${uid(3)}','EdielId','54321','2000-01-01',null);
   insert into tenant_actor_roles values('${uid(8)}','${uid(1)}','production','${uid(3)}','electricity_supplier','2000-01-01',null);
   insert into tenant_message_capabilities values('${uid(10)}','${uid(1)}','production','PRODAT','Z01','L','outbound',true,'2000-01-01',null);`)
  await db.exec(`create schema gridex_ediel_readiness;create schema auth;create schema gridex_registry_import;create schema gridex_service_administration;create schema gridex_received_sources;create schema gridex_ediel_ack_replay;
    ALTER TABLE public.platform_release_receipts ADD COLUMN capability_fingerprint text default repeat('f',64),ADD COLUMN capability_components jsonb default '{}';
    ALTER TABLE public.communication_routes ADD COLUMN auth_config jsonb default '{}';
    ALTER TABLE public.ediel_messages ADD COLUMN application_reference text default '23-DDQ-PRODAT';
    ALTER TABLE public.tenant_counterparty_relations ADD COLUMN mandate_roles text[], ADD COLUMN edi_agreement_reference text, ADD COLUMN edi_agreement_signed_on date, ADD COLUMN svk_approved_on date, ADD COLUMN agreement_updated_by uuid, ADD COLUMN agreement_updated_at timestamptz;
    ALTER TABLE public.platform_actor_identifiers ADD COLUMN is_verified boolean;
    ${ddl('public.ediel_agt_readiness', 'TABLE')}
    ${ddl('public.ediel_retest_invalidations', 'TABLE')}
    INSERT INTO ediel_agt_readiness(company_id,actor_role,message_family,readiness_status) VALUES('${uid(1)}','electricity_supplier','PRODAT','portal_ready');
    INSERT INTO tenant_counterparty_relations(id,company_id,environment,counterparty_actor_id,relation_type,is_enabled,valid_from,mandate_roles,edi_agreement_reference,edi_agreement_signed_on,svk_approved_on)
    VALUES('${uid(77)}','${uid(1)}','production','${uid(88)}','ediel_transport_agent',false,'2000-01-01',ARRAY['electricity_supplier'],'synthetic','2000-01-01','2000-01-02');
    INSERT INTO platform_actor_identifiers VALUES('${uid(89)}','${uid(88)}','EdielId','65432','2000-01-01',null,true);
    `)
  await db.exec(`${ddl('gridex_ediel_readiness.evidence', 'TABLE')}
    alter table gridex_ediel_readiness.evidence add unique(company_id,scope,dependency_hash,expires_at);
    ${ddl('gridex_ediel_readiness.source_editions', 'TABLE')}
    insert into tenant_counterparty_relations(id,company_id,environment,counterparty_actor_id,relation_type,is_enabled,
      valid_from,mandate_roles,edi_agreement_reference,edi_agreement_signed_on,svk_approved_on)
      select '${uid(78)}',company_id,'test',counterparty_actor_id,relation_type,false,valid_from,mandate_roles,
        edi_agreement_reference,edi_agreement_signed_on,svk_approved_on from tenant_counterparty_relations;`)
  // The company is not live here, so the approved actor test (20261231882000) never stands in for the evidence per code.
  await db.exec(`alter table public.companies add column status text;
    ${ddl('public.ediel_production_state', 'TABLE')}
    ${ddl('public.ediel_mailboxes', 'TABLE')}
    ${ddl('public.ediel_send_locks', 'TABLE')}`)
  const source = readFileSync('supabase/migrations/20260930161907_ediel_readiness_current_source_scope.sql', 'utf8')
  await db.exec(source.slice(source.indexOf('-- BEGIN CANONICAL SOURCE PROJECTION'), source.indexOf('-- END CANONICAL SOURCE PROJECTION')))
  const helper = 'gridex_ediel_readiness.agt_current_for_agent_change'
  const captured = schema.includes('CREATE FUNCTION ' + helper + '(')
  for (const name of [
    'gridex_utilts_binding.wire_tokens_v1',
    'gridex_ediel_ack_replay.lock_current_graph_v2',
    'gridex_registry_import.dispatch_source_v1',
    'gridex_registry_import.require_message_market_v1',
    'gridex_ediel_readiness.source_scope',
    'gridex_ediel_readiness.capture_before_route_dependencies_v1',
    'gridex_ediel_readiness.capture_before_registry_markets_v1',
    'gridex_ediel_readiness.capture',
    'gridex_ediel_readiness.new_business_role_v1',
    'gridex_ediel_readiness.requires_own_agreement_v1',
    'gridex_ediel_readiness.actor_test_send_proof_v1',
    'gridex_ediel_readiness.require_own_sender_v1',
    'public.ediel_record_scoped_capability_evidence_v1',
    'public.ediel_scoped_capability_readiness_v1',
    'public.ediel_require_scoped_capability_for_message_v1',
    'public.gridex_require_ediel_agt_for_ombud_change_v1',
    'public.gridex_admin_set_ediel_transport_agent_status_v1',
  ]) {
    const sql = ddl(name)
    // Provide empty tables for unrelated graph locks, never substitute the locking functions.
    for (const lock of sql.matchAll(/LOCK TABLE ([\w.,\s]+?) IN SHARE MODE/g)) {
      for (const table of lock[1].split(',')) await db.exec('create table if not exists ' + table.trim() + '(id uuid)')
    }
    await db.exec(sql)
  }
  if (captured) {
    await db.exec(ddl(helper))
    await db.exec(ddl('gridex_ediel_readiness.record_agent_change'))
    await db.exec(ddl('ediel_record_agent_change', 'TRIGGER'))
  } else {
    await db.exec(readFileSync('supabase/migrations/20261219000600_ediel_agt_change_boundary.sql', 'utf8'))
  }
  for (const [index, kind] of kinds.entries()) await certify(kind, 20 + index)
  await record()
  await gate()
}, 30000)

beforeEach(async () => { await db.exec('BEGIN') })
afterEach(async () => { await db.exec('ROLLBACK') })
afterAll(() => db.close())

it('does not revive the direct approval after activating and withdrawing the agent', async () => {
  const original = await readiness()
  expect(original.ready).toBe(true)
  await toggle(true)
  await db.exec('SAVEPOINT agent_active')
  await expect(gate()).rejects.toThrow(held)
  await db.exec('ROLLBACK TO SAVEPOINT agent_active')
  await toggle(false)
  const invalidations = await db.query(`select actor_role from ediel_retest_invalidations
    where source_type='production_transport_agent_change' and source_id='${uid(77)}'`)
  expect(invalidations.rows).toEqual(Array(2).fill({ actor_role: 'electricity_supplier' }))
  expect((await readiness()).ready).toBe(false)
  await expect(gate()).rejects.toThrow(held)
})

it('keeps the SQL gate closed after an administrative portal reset', async () => {
  await toggle(true)
  await toggle(false)
  await db.exec("update ediel_agt_readiness set readiness_status='portal_ready',needs_retest=false")
  await expect(gate()).rejects.toThrow(held)
})

it('rejects republication of old AGT results', async () => {
  await toggle(true)
  await toggle(false)
  await expect(record()).rejects.toThrow(held)
})

it('accepts a fresh AGT on the restored route without repeating unchanged tests', async () => {
  await toggle(true)
  await toggle(false)
  const original = await readiness()
  expect(original.ready).toBe(false)
  await certify('AGT', 91, true)
  await record(91)
  const refreshed = await readiness()
  expect(refreshed.ready).toBe(true)
  expect(refreshed.evidenceId).toBeTruthy()
  await gate()
})

it('keeps a production proof valid after a test environment change', async () => {
  const original = await readiness()
  await toggle(true, 78)
  await toggle(false, 78)
  expect(await readiness()).toMatchObject({ ready: true, evidenceId: original.evidenceId })
  await gate()
})

it('cannot lose a change when the same role occurs twice with different casing', async () => {
  await db.exec("update tenant_counterparty_relations set mandate_roles=array['electricity_supplier','ELECTRICITY_SUPPLIER']")
  await toggle(true)
  await toggle(false)
  await expect(gate()).rejects.toThrow(held)
})

it('retains an elapsed mandate boundary when the expired relation is later disabled', async () => {
  // A pre-existing mandate covered the synthetic AGT in 2000 and ended without a status write.
  await db.exec(`update tenant_counterparty_relations set valid_from='1999-01-01',
    valid_to='2001-01-01',is_enabled=true where id='${uid(77)}'`)
  expect((await readiness()).ready).toBe(false)
  await toggle(false)
  await expect(gate()).rejects.toThrow(held)
})

it('does not revoke supplier evidence when only the energy service mandate changed', async () => {
  await db.exec(`insert into tenant_actor_roles values ('${uid(9)}','${uid(1)}','production','${uid(3)}',
    'energy_service_company','2000-01-01',null);
    update tenant_counterparty_relations set mandate_roles=array['ENERGY_SERVICE_COMPANY']`)
  const original = await readiness()
  expect(original.ready).toBe(true)
  await toggle(true)
  await toggle(false)
  expect(await readiness()).toMatchObject({ ready: true, evidenceId: original.evidenceId })
  await gate()
})

it('retains a new approval made after expiry but before administrative cleanup', async () => {
  await db.exec(`update tenant_counterparty_relations set valid_from='1999-01-01',
    valid_to='2001-01-01',is_enabled=true where id='${uid(77)}'`)
  await certify('AGT', 91, true)
  await record(91)
  const renewed = await readiness()
  expect(renewed.ready).toBe(true)
  await toggle(false)
  expect(await readiness()).toMatchObject({ ready: true, evidenceId: renewed.evidenceId })
  await gate()
})

it('isolates the same supplier role and agent in another company', async () => {
  const original = await readiness()
  expect(original.ready).toBe(true)
  await db.exec(`insert into companies values ('${uid(201)}');
    insert into tenant_counterparty_relations(id,company_id,environment,counterparty_actor_id,relation_type,is_enabled,
      valid_from,mandate_roles,edi_agreement_reference,edi_agreement_signed_on,svk_approved_on)
      select '${uid(277)}','${uid(201)}',environment,counterparty_actor_id,relation_type,false,valid_from,mandate_roles,
        edi_agreement_reference,edi_agreement_signed_on,svk_approved_on from tenant_counterparty_relations where id='${uid(77)}'`)
  for (const enabled of [true, false]) {
    await db.query("select public.gridex_admin_set_ediel_transport_agent_status_v1($1,$2,$3,'synthetic',$4)",
      [uid(201), uid(277), enabled, uid(33)])
  }
  const events = await db.query(`select company_id from ediel_retest_invalidations
    where source_type='production_transport_agent_change'`)
  expect(events.rows).toEqual(Array(2).fill({ company_id: uid(201) }))
  expect(await readiness()).toMatchObject({ ready: true, evidenceId: original.evidenceId })
  await gate()
})
