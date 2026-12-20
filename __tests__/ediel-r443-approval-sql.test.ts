import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { afterAll, afterEach, beforeAll, beforeEach, expect, it } from 'vitest'

const db = new PGlite()
const migration = (name: string) => readFileSync('supabase/migrations/' + name + '.sql', 'utf8')
const company = '00000000-0000-0000-0000-000000000001'
const actor = '00000000-0000-0000-0000-000000000002'
const agent = '00000000-0000-0000-0000-000000000003'
const args = `'${company}',null,'${actor}','electricity_supplier','PRODAT','Z01','L',null,'release','pack'`
const record = () => db.query(`select public.ediel_record_scoped_capability_evidence_v1(
  ${args},repeat('a',64),array(select id from ediel_certification_evidence),now()+interval '1 hour')`)
const scope = () => db.query(`select gridex_ediel_readiness.source_scope(m)->>'actorRole' as role from ediel_messages m`)
const ready = async (call: string) => (await db.query(`select (${call}->>'ready')::boolean as ok`)).rows
const held = 'ediel_scoped_capability_evidence_required'

// Isolate scope derivation and the real approval RPCs. Only dependency capture is synthetic.
beforeAll(async () => {
  await db.exec(`create role anon; create role authenticated; create role service_role;
    create schema gridex_utilts_binding; create schema extensions; create schema gridex_ediel_readiness;
    create function extensions.digest(bytea,text) returns bytea language sql as $$select sha256($1)$$;
    create function public.canonical_current_ediel_engine_schema_version() returns text language sql as $$select 'v1'::text$$;
    create table companies(id uuid primary key);
    insert into companies values ('${company}');
    create table ediel_messages(company_id uuid,environment text,direction text,message_family text,message_code text,
      status text,raw_payload text,parsed_payload jsonb);
    insert into ediel_messages values ('${company}','production','outbound','PRODAT','Z01','queued',
      'UNB+UNOC:3+54321:14+91101:14+260930:1200+I++23-DDQ-PRODAT''UNH+1+PRODAT:D:97A:UN:E2SE6A''BGM+Z01+DOC+9''CCI++Z13''CAV+Z22''','{}');
    create table tenant_actor_identifiers(company_id uuid,environment text,actor_id uuid,identifier_type text,
      identifier_value text,valid_from timestamptz,valid_to timestamptz);
    insert into tenant_actor_identifiers values ('${company}','production','${actor}','EdielId','65432','2000-01-01',null);
    create table tenant_actor_roles(company_id uuid,environment text,actor_id uuid,role_code text,valid_from timestamptz,valid_to timestamptz);
    insert into tenant_actor_roles select '${company}','production','${actor}',r,'2000-01-01',null
      from unnest(array['electricity_supplier','energy_service_company']) r;
    create table tenant_counterparty_relations(id uuid,company_id uuid,environment text,counterparty_actor_id uuid,
      relation_type text,is_enabled boolean,valid_from timestamptz,valid_to timestamptz,mandate_roles text[],
      edi_agreement_reference text,edi_agreement_signed_on date,svk_approved_on date);
    insert into tenant_counterparty_relations values(gen_random_uuid(),'${company}','production','${agent}',
      'ediel_transport_agent',true,'2000-01-01',null,array['ELECTRICITY_SUPPLIER'],'agreement','2000-01-01','2000-01-02');
    create table platform_actor_identifiers(id uuid, actor_id uuid,identifier_type text,identifier_value text,
      valid_from date,valid_to date,is_verified boolean);
    insert into platform_actor_identifiers values(gen_random_uuid(),'${agent}','EdielId','54321','2000-01-01',null,true);
    create table gridex_ediel_readiness.source_editions(source_version text, input_manifest jsonb,catalog jsonb,recorded_at timestamptz default now());
    create table ediel_certification_evidence(id uuid,company_id uuid,environment text,status text,external_reference text,
      evidence_document_reference text,approved_by uuid,approved_at timestamptz,tested_at timestamptz,
      valid_until timestamptz,metadata jsonb,evidence_type text,engine_schema_version text);
    insert into ediel_certification_evidence select gen_random_uuid(),'${company}','production','passed','test','doc',
      gen_random_uuid(),now()+interval '1 day',now(),null,
      jsonb_build_object('edielScopedReadiness',jsonb_build_object('scope','{}'::jsonb,'dependencyHash',repeat('a',64),
        'tests',jsonb_build_array(jsonb_build_object('testId','t','sourceRevision','r','evidenceReference','doc',
        'capabilityFingerprint','release','result','passed','payloadSha256',repeat('b',64))))),kind,'v1'
      from unnest(array['TGT','AGT','SHADOW_PRODUCTION','LIVE_TENANT_INTEGRITY','RESTORE_REPLAY']) kind;
    create function gridex_ediel_readiness.capture(uuid,uuid,uuid,text,text,text,text,uuid,text,text)
      returns jsonb language sql as $$select jsonb_build_object('scope','{}'::jsonb,'dependencyHash',repeat('a',64),'dependencies','{}'::jsonb)$$;`)
  const wire = migration('20260923135706_ediel_utilts_consumption_binding_v1')
  await db.exec(wire.slice(wire.indexOf('CREATE FUNCTION gridex_utilts_binding.wire_tokens_v1'), wire.indexOf('REVOKE ALL ON FUNCTION gridex_utilts_binding.wire_tokens_v1')))
  const previous = migration('20260930145202_ediel_scoped_capability_readiness')
  await db.exec(previous.slice(previous.indexOf('CREATE TABLE gridex_ediel_readiness.evidence'), previous.indexOf('CREATE INDEX')))
  await db.exec(previous.slice(previous.indexOf('CREATE FUNCTION public.ediel_scoped_capability_readiness_v1'), previous.indexOf('CREATE FUNCTION public.ediel_require_scoped_capability_for_message_v1')))
  const source = migration('20260930161907_ediel_readiness_current_source_scope')
  await db.exec(source.slice(source.indexOf('-- BEGIN CANONICAL SOURCE PROJECTION'), source.indexOf('-- END CANONICAL SOURCE PROJECTION')))
  await db.exec(readFileSync('scripts/fixtures/ediel-ai-current-readiness-source-scope.sql','utf8'))
  const ai = migration('20261001092522_ediel_ai_legal_technical_party_composition')
  await db.exec(ai.slice(ai.indexOf('DO $readiness$'), ai.indexOf('END$readiness$;') + 'END$readiness$;'.length))
  await db.exec(migration('20261216000721_ediel_e73_readiness_scope'))
  await db.exec(migration('20260815003554_conditional_limited_pilot_evidence_gate'))
  const fingerprint = migration('20261208800000_ediel_capability_fingerprint_gates')
  await db.exec(fingerprint.slice(fingerprint.indexOf('CREATE OR REPLACE FUNCTION public.ediel_record_scoped_capability_evidence_v1'), fingerprint.lastIndexOf('COMMIT;')))
  await record() // persisted before upgrading, with a future approval
  await db.exec(migration('20261219000500_ediel_production_evidence_scope'))
}, 30000)
beforeEach(async () => { await db.exec('BEGIN') })
afterEach(async () => { await db.exec('ROLLBACK') })
afterAll(() => db.close())

it('checks the company approval clock', async () => {
  expect(await ready(`canonical_ediel_production_evidence_readiness('${company}')`)).toEqual([{ ok: false }])
})
it('does not reuse an older proof containing a future approval', async () => {
  expect(await ready(`ediel_scoped_capability_readiness_v1(${args})`)).toEqual([{ ok: false }])
})
it('refuses to issue a new proof before approval', async () => {
  await expect(record()).rejects.toThrow(held)
})
it('accepts a fresh proof after approval', async () => {
  await db.exec('update ediel_certification_evidence set approved_at=now()')
  await record()
  expect(await ready(`ediel_scoped_capability_readiness_v1(${args})`)).toEqual([{ ok: true }])
  expect(await ready(`canonical_ediel_production_evidence_readiness('${company}')`)).toEqual([{ ok: true }])
})
it('requires a supplier mandate for PRODAT Z01 even when the company holds both roles', async () => {
  expect((await scope()).rows).toEqual([{ role: 'electricity_supplier' }])
  await db.exec("update tenant_counterparty_relations set mandate_roles=array['ENERGY_SERVICE_COMPANY']")
  await expect(scope()).rejects.toThrow(held)
})
it.each([
  "edi_agreement_reference=' '",
  'edi_agreement_signed_on=current_date+2',
  "edi_agreement_signed_on='-infinity'",
  "svk_approved_on='-infinity'",
  'svk_approved_on=null',
  "mandate_roles=array['ELECTRICITY_SUPPLIER','GRID_OWNER']",
])('holds incomplete or unheld agent authority for %s', async change => {
  await db.exec('update tenant_counterparty_relations set ' + change)
  await expect(scope()).rejects.toThrow(held)
})
it('preserves direct dispatch with a matching legal identity', async () => {
  await db.exec("update tenant_counterparty_relations set is_enabled=false; update tenant_actor_identifiers set identifier_value='54321'")
  expect((await scope()).rows).toEqual([{ role: 'electricity_supplier' }])
})
it.each(["tested_at='-infinity'", "valid_until='infinity'"])('rejects non-finite evidence with %s', async change => {
  await db.exec('update ediel_certification_evidence set approved_at=now(), ' + change)
  expect(await ready(`canonical_ediel_production_evidence_readiness('${company}')`)).toEqual([{ ok: false }])
  await expect(record()).rejects.toThrow(held)
})
it('holds Z13 S17 with only a supplier mandate even with an assignment', async () => {
  await db.exec(`update ediel_messages set message_code='Z13',
    raw_payload=replace(replace(replace(raw_payload,'Z01','Z13'),'Z22','S17'),'DDQ','DGI'),
    parsed_payload=jsonb_build_object('serviceAssignmentId',gen_random_uuid())`)
  await expect(scope()).rejects.toThrow(held)
})
it('accepts the ESCO role for Z13 S17', async () => {
  await db.exec(`update ediel_messages set message_code='Z13',
    raw_payload=replace(replace(replace(raw_payload,'Z01','Z13'),'Z22','S17'),'DDQ','DGI'),
    parsed_payload=jsonb_build_object('serviceAssignmentId',gen_random_uuid());
    update tenant_counterparty_relations set mandate_roles=array['ENERGY_SERVICE_COMPANY']`)
  expect((await scope()).rows).toEqual([{ role: 'energy_service_company' }])
  await db.exec("update ediel_messages set parsed_payload='{}'")
  await expect(scope()).rejects.toThrow(held)
})
