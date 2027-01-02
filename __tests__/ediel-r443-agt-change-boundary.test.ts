// r4456: TR.14 (utgånget certifikat på rutten)
import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'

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

const ended = readFileSync('supabase/migrations/20270102205000_ediel_ended_route_certificate_uses_other_valid.sql', 'utf8')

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
   ${ddl('public.ediel_certificates', 'TABLE')}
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
    ALTER TABLE public.ediel_messages ADD COLUMN application_reference text default '23-DDQ-PRODAT', ADD COLUMN receiver_ediel_id text default '91101';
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
    ${ddl('gridex_ediel_readiness.ai_list_trials', 'TABLE')}
    insert into tenant_counterparty_relations(id,company_id,environment,counterparty_actor_id,relation_type,is_enabled,
      valid_from,mandate_roles,edi_agreement_reference,edi_agreement_signed_on,svk_approved_on)
      select '${uid(78)}',company_id,'test',counterparty_actor_id,relation_type,false,valid_from,mandate_roles,
        edi_agreement_reference,edi_agreement_signed_on,svk_approved_on from tenant_counterparty_relations;`)
  // The company is not live here, so the approved actor test (20261231882000) never stands in for the evidence per code.
  // Only a superadmin activates an agent, and only for a company that is being set up or is active (20270120543100).
  await db.exec(`create schema if not exists auth;create table auth.users(id uuid,deleted_at timestamptz,banned_until timestamptz);
    create table public.user_profiles(id uuid,user_status text);create table public.admin_users(user_id uuid,is_active boolean,role text);
    create table public.roles(id uuid,key text,name text);create table public.user_roles(user_id uuid,company_id uuid,role_id uuid,role text,is_active boolean,status text);
    insert into auth.users values('${uid(33)}');insert into public.user_profiles values('${uid(33)}','active');insert into public.admin_users values('${uid(33)}',true,'super_admin');
    alter table public.companies add column is_active boolean default true,add column is_paused boolean default false,add column suspended_at timestamptz,
      add column archived_at timestamptz,add column closed_at timestamptz,add column lifecycle_status text default 'onboarding';
    ${ddl('gridex_ediel_readiness.agent_activation_intents', 'TABLE')}`)
  await db.exec(`alter table public.companies add column status text default 'onboarding';
    ${ddl('public.ediel_production_state', 'TABLE')}
    ${ddl('public.ediel_mailboxes', 'TABLE')}
    ${ddl('public.ediel_send_locks', 'TABLE')}`)
  const source = readFileSync('supabase/migrations/20260930161907_ediel_readiness_current_source_scope.sql', 'utf8')
  await db.exec(source.slice(source.indexOf('-- BEGIN CANONICAL SOURCE PROJECTION'), source.indexOf('-- END CANONICAL SOURCE PROJECTION')))
  const helper = 'gridex_ediel_readiness.agt_current_for_agent_change'
  const captured = schema.includes('CREATE FUNCTION ' + helper + '(')
  for (const name of [
    'gridex_utilts_binding.wire_tokens_by_split_v1',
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
    'public.gridex_normalize_platform_role',
    'public.canonical_actor_is_platform_admin',
    'gridex_ediel_readiness.actor_is_super_admin_v1',
    'public.gridex_admin_set_ediel_transport_agent_status_v1',
  ]) {
    let sql = ddl(name)
    // The captured schema may already hold this function as 20270102205000 leaves it. Undo that single edit;
    // the migration below checks the fingerprint of the earlier function before it makes the edit again.
    if (name === 'gridex_ediel_readiness.capture_before_route_dependencies_v1') sql = sql.replace(/\$new\$([\s\S]*?)\$new\$/.exec(ended)![1], () => /\$old\$([\s\S]*?)\$old\$/.exec(ended)![1])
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
  const certificates = readFileSync('supabase/migrations/20270102201000_ediel_recipient_certificate_expired_and_directory_searches.sql', 'utf8')
  const start = certificates.indexOf('CREATE TABLE gridex_certificate_trust.recipient_revocations'), selection = certificates.indexOf('CREATE FUNCTION gridex_certificate_trust.recipient_certificates_v1(')
  // The stored lists that the revocation check reads, empty here.
  const captureSql = readFileSync('supabase/schema.sql', 'utf8'), trustPart = (pattern: string) => new RegExp(pattern).exec(captureSql)![0]
  await db.exec('create schema gridex_certificate_trust;' + ['der_header_v1', 'crl_issuer_v1'].map(name => trustPart(`CREATE FUNCTION gridex_certificate_trust\\.${name}\\([\\s\\S]*?\\nEND \\$\\$;`)).join('')
    + ['authority_versions', 'crl_sources', 'crl_snapshots'].map(name => trustPart(`CREATE TABLE gridex_certificate_trust\\.${name} \\([\\s\\S]*?\\n\\);`).replace(/,\n {4}CONSTRAINT [\s\S]*$/, ');')).join('') + 'revoke all on all functions in schema gridex_certificate_trust from public;')
  await db.exec(certificates.slice(start, certificates.indexOf('$$;', selection) + 3))
  await db.exec(ended)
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

// TR.14: certifikatet på rutten gällde när produktionen godkändes och har sedan gått ut.
describe('an ended certificate on the route', () => {
  const past = '2001-01-01T00:00:00Z', future = '2099-01-01T00:00:00Z'
  async function certificate(id: number, change: Record<string, unknown> = {}) {
    const row: Record<string, unknown> = { id: uid(id), company_id: uid(1), scope: 'tenant_owned', environment: 'production', usage: 'outbound_recipient', purpose: 'encryption', owner_ediel_id: '91101',
      status: 'active', certificate_fingerprint: 'f' + id, secret_reference: 'public://synthetic', valid_from: '2000-01-01T00:00:00Z', certificate_valid_from: '2000-01-01T00:00:00Z', valid_to: future, certificate_valid_to: future, ...change }
    const keys = Object.keys(row)
    await db.query(`insert into ediel_certificates(${keys.join(',')}) values(${keys.map((_, i) => '$' + (i + 1)).join(',')})`, Object.values(row).map(value => value && typeof value === 'object' ? JSON.stringify(value) : value))
  }
  const endedOne = (change: Record<string, unknown> = {}) => certificate(301, { valid_to: past, certificate_valid_to: past, ...change })
  async function routeCertificateEnded() {
    await certificate(301)
    await db.query('update ediel_route_profiles set receiver_certificate_id=$1', [uid(301)])
    await db.query('update ediel_certificates set valid_to=$1,certificate_valid_to=$1', [past])
  }
  const passes = async (family = 'PRODAT') => (await db.query<{ r: boolean }>("select gridex_certificate_trust.ended_route_certificate_may_pass_v1($1,$2,$3,'91101') r", [uid(1), uid(301), family])).rows[0].r

  it('another valid certificate for the same receiver keeps the gate open through the whole approval', async () => {
    await routeCertificateEnded()
    await certificate(302)
    for (const [index, kind] of kinds.entries()) await certify(kind, 120 + index, true)
    const { dependencyHash } = await readiness()
    await db.query(`select public.ediel_record_scoped_capability_evidence_v1(${placeholders},$11,$12::uuid[],clock_timestamp()+interval '1 day')`, [...args, dependencyHash, kinds.map((_, index) => uid(120 + index))])
    await gate()
    await db.query('update ediel_certificates set status=$1 where id=$2', ['revoked', uid(302)])
    await expect(gate()).rejects.toThrow(held)
  })
  it.each<[string, Record<string, unknown>]>([
    ['revoked', { status: 'revoked' }], ['revoked in the note', { metadata: { crlStatus: 'Revoked' } }], ['switched off', { status: 'inactive' }], ['suspended for encryption', { encryption_status: 'suspended' }],
    ['of another company', { company_id: uid(201) }], ['without an owner company', { company_id: null }], ['of another receiver', { owner_ediel_id: '99999' }], ['for the test environment', { environment: 'test' }],
    ['for signing', { purpose: 'signing' }], ['not started', { valid_from: '2098-01-01T00:00:00Z' }], ['ended by one of its dates', { certificate_valid_to: past }],
  ])('another certificate that is %s does not help UTILTS', async (_name, change) => {
    await endedOne(); await certificate(302, change)
    expect(await passes('UTILTS')).toBe(false)
  })
  it('another certificate that has been seen revoked in the CRL helps only the other company', async () => {
    await endedOne(); await certificate(302, { certificate_fingerprint: 'AB:'.repeat(31) + 'AB' })
    await db.query('insert into gridex_certificate_trust.recipient_revocations values($1,$2)', [uid(1), 'ab'.repeat(32)])
    expect([await passes('PRODAT'), await passes('UTILTS')]).toEqual([false, false])
    await db.exec('delete from gridex_certificate_trust.recipient_revocations'); await db.query("insert into companies values($1) on conflict do nothing", [uid(201)])
    await db.query('insert into gridex_certificate_trust.recipient_revocations values($1,$2)', [uid(201), 'ab'.repeat(32)])
    expect(await passes('UTILTS')).toBe(true)
  })
  it('a certificate shared by the platform helps, also for UTILTS', async () => {
    await endedOne(); await certificate(302, { company_id: null, scope: 'platform_shared' })
    expect([await passes('PRODAT'), await passes('UTILTS')]).toEqual([true, true])
  })
  it('only ended certificates: PRODAT continues to the plaintext rule, UTILTS is held', async () => {
    await endedOne()
    expect([await passes('PRODAT'), await passes('UTILTS')]).toEqual([true, false])
    await certificate(302, { status: 'revoked' })
    expect(await passes('PRODAT')).toBe(false)
  })
  it.each<[string, Record<string, unknown>]>([['switched off by hand', { status: 'inactive' }], ['for another receiver', { owner_ediel_id: '99999' }], ['our own private one', { usage: 'inbound_private' }]])(
    'an ended route certificate that is %s still holds although another is valid', async (_name, change) => {
      await endedOne(change); await certificate(302)
      expect(await passes()).toBe(false)
    })
  it('refuses another predecessor and gives nobody the right to run the functions', async () => {
    await db.exec('SAVEPOINT again')
    await expect(db.exec(ended.slice(ended.indexOf('DO $migration$'), ended.lastIndexOf('COMMIT;')))).rejects.toThrow('ediel_capture_route_dependencies_prerequisite_changed')
    await db.exec('ROLLBACK TO SAVEPOINT again')
    const { rows } = await db.query(`select r,p.proname from pg_proc p cross join unnest(array['anon','authenticated','service_role']) r
      where p.pronamespace='gridex_certificate_trust'::regnamespace and has_function_privilege(r,p.oid,'EXECUTE') and p.proname<>'recipient_certificates_v1'`)
    expect(rows).toEqual([])
  })
})
