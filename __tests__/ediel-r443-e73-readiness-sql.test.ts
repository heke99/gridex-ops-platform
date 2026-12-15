import { PGlite } from '@electric-sql/pglite'
import { readFileSync } from 'node:fs'
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest'

// Only the source-scope decision runs here. Permission, grant and Z14 origin
// checks have their own integration tests. This is not a native replay.
const db = new PGlite()
const company = '10000000-0000-4000-8000-000000000001'
const legal = '20000000-0000-4000-8000-000000000002'
const mandate = '30000000-0000-4000-8000-000000000003'
const service = 'energy_service_company'
const supplier = 'electricity_supplier'
const held = 'ediel_scoped_capability_evidence_required'
const sql = (name: string) => readFileSync('supabase/migrations/' + name + '.sql', 'utf8')
function part(name: string, start: string, end: string) {
  const script = sql(name)
  const a = script.indexOf(start), b = script.indexOf(end, a)
  if (a < 0 || b < 0) throw new Error('Missing source definition ' + name)
  return script.slice(a, b + end.length)
}
beforeAll(async () => {
  await db.exec(`
    SET TIME ZONE 'Europe/Stockholm';
    CREATE ROLE service_role;
    CREATE ROLE authenticated;
    CREATE ROLE anon;
    CREATE SCHEMA gridex_ediel_readiness;
    CREATE SCHEMA gridex_utilts_binding;
    CREATE SCHEMA extensions;
    CREATE FUNCTION extensions.digest(bytea,text) RETURNS bytea LANGUAGE sql AS
      $$ SELECT CASE WHEN $2='sha256' THEN sha256($1) END $$;
    CREATE TABLE gridex_ediel_readiness.source_editions(source_version text,input_manifest jsonb,catalog jsonb,recorded_at timestamptz DEFAULT now());
    CREATE TABLE ediel_messages(id uuid,company_id uuid,direction text,environment text,message_standard text,message_family text,
      message_code text,application_reference text,sender_ediel_id text,receiver_ediel_id text,raw_payload text,parsed_payload jsonb);
    CREATE TABLE tenant_actor_identifiers(company_id uuid,environment text,actor_id uuid,identifier_type text,
      identifier_value text,valid_from timestamptz,valid_to timestamptz,is_verified boolean DEFAULT true);
    CREATE TABLE tenant_actor_roles(company_id uuid,environment text,actor_id uuid,role_code text,valid_from timestamptz,valid_to timestamptz);
    CREATE TABLE tenant_counterparty_relations(id uuid,company_id uuid,environment text,counterparty_actor_id uuid,
      relation_type text,is_enabled boolean,valid_from timestamptz,valid_to timestamptz,mandate_roles text[],
      edi_agreement_reference text,edi_agreement_signed_on date,svk_approved_on date);
    CREATE TABLE platform_actor_identifiers(id uuid,actor_id uuid,identifier_type text,identifier_value text,
      valid_from date,valid_to date,is_verified boolean);
    INSERT INTO tenant_actor_identifiers VALUES ('${company}','production','${legal}','EdielId','12345',now(),null,true);
    CREATE FUNCTION gridex_utilts_binding.dgi_e73_binding_v1(m public.ediel_messages) RETURNS jsonb LANGUAGE sql AS
      $$ SELECT jsonb_build_object('mandateId','${mandate}','sender','12345','receiver','91101') $$;
  `)
  await db.exec(part('20261123204302_e66_accumulate_wire_segments_once',
    'CREATE OR REPLACE FUNCTION gridex_utilts_binding.wire_tokens_v1', 'END $_$;'))
  const predecessor = '20260930161907_ediel_readiness_current_source_scope'
  await db.exec(part(predecessor, '-- BEGIN CANONICAL SOURCE PROJECTION', '-- END CANONICAL SOURCE PROJECTION'))
  await db.exec(readFileSync('scripts/fixtures/ediel-ai-current-readiness-source-scope.sql', 'utf8'))
  await db.exec('REVOKE ALL ON FUNCTION gridex_ediel_readiness.source_scope(public.ediel_messages) FROM PUBLIC,anon,authenticated,service_role')
  await db.exec(part('20261001092522_ediel_ai_legal_technical_party_composition', 'DO $readiness$', 'END$readiness$;'))
  await db.exec(sql('20261216000721_ediel_e73_readiness_scope'))
}, 30000)
afterAll(async () => { await db.close() })
beforeEach(async () => {
  await db.exec(`DELETE FROM tenant_counterparty_relations; DELETE FROM platform_actor_identifiers; DELETE FROM tenant_actor_roles;
    INSERT INTO tenant_actor_roles VALUES ('${company}','production','${legal}','${supplier}',now(),null),
      ('${company}','production','${legal}','${service}',now(),null);`)
})

function request(role: 'DDQ' | 'DGI', target: 'E66' | 'S02' = 'E66') {
  const app = `23-${role}-${target}-${target === 'S02' ? 'S' : 'T'}`
  const phase = target === 'S02' ? 'E04' : 'E02'
  const reason = target === 'S02' ? 'Z01:SVK:260' : role === 'DGI' ? 'E23::260' : 'E88::260'
  return { message_family: 'UTILTS', message_code: 'E73', application_reference: app,
    parsed_payload: role === 'DGI' ? { structuralSource: { kind: 'z14', assignmentId: mandate } } : {},
    raw_payload: [
      `UNB+UNOC:3+12345:ZZ+91101:ZZ+261001:1200+I++${app}`,
      'UNH+1+UTILTS:D:02B:UN:E5SE5A', 'BGM+E73::260+DOC+9+AB', 'DTM+137:202610011200:203',
      'DTM+735:?+0100:406', `MKS+23+${phase}::260`, 'NAD+MS+12345:SVK:260', 'NAD+MR+91101:SVK:260',
      `NAD+${role}`, 'IDE+24+REQUEST', 'LOC+172+735999260731000007::9', 'LOC+239+TES:SVK:260',
      'LIN+++8716867000030:::9', 'DTM+324:202609010000202610010000:719',
      `STS+7++${reason}`, `FTX+AAO+++Request missing ${target}`, `RFF+${target}`,
      'CCI+++E12::260', 'CAV+E17::260', 'UNT+19+1', 'UNZ+1+I',
    ].join("'") + "'",
  }
}
async function scope(row: Record<string, unknown>) {
  const { rows } = await db.query<{ proof: Record<string, unknown> }>(
    'SELECT gridex_ediel_readiness.source_scope(jsonb_populate_record(null::ediel_messages,$1::jsonb)) AS proof',
    [JSON.stringify({ id: '40000000-0000-4000-8000-000000000004', company_id: company, direction: 'outbound',
      environment: 'production', message_standard: 'edifact', sender_ediel_id: '12345', receiver_ediel_id: '91101', ...row })])
  return rows[0].proof
}
it.each(['E66','S02'] as const)('E73 SQL DDQ requests %s under supplier authority only', async target => {
  await expect(scope(request('DDQ',target))).resolves.toMatchObject({ actorId: legal, actorRole: supplier, assignmentId: null })
})
it.each([true,false])('E73 SQL DGI retains its Z14 assignment, dual role %s', async dual => {
  if (!dual) await db.query('DELETE FROM tenant_actor_roles WHERE role_code=$1',[supplier])
  await expect(scope(request('DGI'))).resolves.toMatchObject({ actorId: legal, actorRole: service, assignmentId: mandate })
})
it.each([
  ['NAD+DGI','NAD+DDQ'],['NAD+MS+12345','NAD+MS+99999'],['NAD+MR+91101','NAD+MR+91102'],
  ['RFF+E66','RFF+S02'],['NAD+DGI',"NAD+DGI'NAD+DDQ"],
])('E73 SQL rejects conflicting %s to %s', async (from,to) => {
  const row = request('DGI')
  await expect(scope({ ...row, raw_payload: row.raw_payload.replace(from,to) })).rejects.toThrow(held)
})
it.each([
  {}, { structuralSource: { kind:'z14', assignmentId: legal } },
  { ...request('DGI').parsed_payload, serviceAssignmentId: legal },
])('E73 SQL rejects missing or conflicting assignment %j', async parsed_payload => {
  await expect(scope({ ...request('DGI'), parsed_payload })).rejects.toThrow(held)
})
it('E73 SQL never uses supplier authority for a DGI request', async () => {
  await db.query('DELETE FROM tenant_actor_roles WHERE role_code=$1',[service])
  await expect(scope(request('DGI'))).rejects.toThrow(held)
})
it('SQL retains the PRODAT Z01 reason and supplier scope', async () => {
  await expect(scope({ message_family:'PRODAT',message_code:'Z01',application_reference:'23-DDQ-PRODAT',
    raw_payload:"UNB+UNOC:3+12345:ZZ+91101:ZZ+260930:1200+I++23-DDQ-PRODAT'UNH+1+PRODAT:D:97A:UN:E2SE6A'BGM+Z01+OWN+9'CCI++Z13'CAV+Z22'UNT+5+1'UNZ+1+I'",
  })).resolves.toMatchObject({ family:'PRODAT',code:'Z01',subtype:'L',actorRole:supplier,assignmentId:null })
})
it('E73 SQL requires the verified transport actor and the specific role of its legal principal', async () => {
  const agent = '50000000-0000-4000-8000-000000000005'
  await db.exec(`
    INSERT INTO tenant_counterparty_relations VALUES (gen_random_uuid(),'${company}','production','${agent}',
      'ediel_transport_agent',true,now(),null,ARRAY['${service}'],'EDI',current_date-2,current_date-1);
    INSERT INTO platform_actor_identifiers VALUES (gen_random_uuid(),'${agent}','EdielId','54321',current_date-1,null,true);
  `)
  const delegated = (role: 'DDQ' | 'DGI') => {
    const row = request(role)
    return scope({ ...row, sender_ediel_id: '54321', raw_payload: row.raw_payload.replace('12345:ZZ','54321:ZZ') })
  }
  await expect(delegated('DGI')).resolves.toMatchObject({ actorRole:service, assignmentId:mandate, transportEdielId:'54321' })
  await expect(delegated('DDQ')).rejects.toThrow(held)
  await db.exec(`UPDATE tenant_counterparty_relations SET mandate_roles=ARRAY['${supplier}']`)
  await expect(delegated('DGI')).rejects.toThrow(held)
  await expect(delegated('DDQ')).resolves.toMatchObject({ actorRole:supplier, assignmentId:null, transportEdielId:'54321' })
  await db.exec('UPDATE tenant_counterparty_relations SET edi_agreement_signed_on=current_date+1')
  await expect(delegated('DDQ')).rejects.toThrow(held)
  await db.exec('UPDATE tenant_counterparty_relations SET edi_agreement_signed_on=current_date,svk_approved_on=current_date+1')
  await expect(delegated('DDQ')).rejects.toThrow(held)
  await db.exec('UPDATE tenant_counterparty_relations SET svk_approved_on=current_date')
  await expect(delegated('DDQ')).resolves.toMatchObject({ actorRole:supplier })
  await db.exec('UPDATE platform_actor_identifiers SET valid_to=current_date')
  await expect(delegated('DDQ')).rejects.toThrow(held)
  await db.exec('UPDATE platform_actor_identifiers SET valid_to=current_date-1')
  await expect(delegated('DDQ')).rejects.toThrow(held)
  await db.exec('UPDATE platform_actor_identifiers SET valid_to=current_date+1')
  await expect(delegated('DDQ')).resolves.toMatchObject({ actorRole:supplier })
  await db.exec('UPDATE platform_actor_identifiers SET is_verified=false')
  await expect(delegated('DDQ')).rejects.toThrow(held)
})

it.each([
  { serviceAssignmentId: mandate }, { structuralSource: { kind: 'z14', assignmentId: mandate } },
  { structuralSource: { assignmentId: mandate } },
])('E73 SQL rejects service assignments on DDQ %j', async parsed_payload => {
  await expect(scope({ ...request('DDQ'), parsed_payload })).rejects.toThrow(held)
})

it.each([
  ["STS+7++E88::260'FTX+AAO+++Request missing E66'RFF+E66", "RFF+E66'FTX+AAO+++Request missing E66'STS+7++E88::260"],
  ['91101:ZZ','99999:ZZ'], ['12345:ZZ','12345:14'],
])('E73 SQL rejects reversed markers or inconsistent UNB %s', async (from,to) => {
  const row = request('DDQ')
  expect(row.raw_payload).toContain(from)
  await expect(scope({ ...row, raw_payload:row.raw_payload.replace(from,to) })).rejects.toThrow(held)
})
it('E73 SQL accepts the verified replacement on the day the old agent identifier expires', async () => {
  const agent = '50000000-0000-4000-8000-000000000005'
  await db.exec(`
    INSERT INTO tenant_counterparty_relations VALUES (gen_random_uuid(),'${company}','production','${agent}',
      'ediel_transport_agent',true,now(),null,ARRAY['${supplier}'],'EDI',current_date-2,current_date-1);
    INSERT INTO platform_actor_identifiers VALUES
      (gen_random_uuid(),'${agent}','EdielId','54321',current_date-1,current_date,true),
      (gen_random_uuid(),'${agent}','EdielId','54322',current_date,null,true);
  `)
  const row = request('DDQ')
  const send = (id: string) => scope({ ...row, sender_ediel_id:id, raw_payload:row.raw_payload.replace('12345:ZZ',id + ':ZZ') })
  await expect(send('54321')).rejects.toThrow(held)
  await expect(send('54322')).resolves.toMatchObject({ actorRole:supplier, transportEdielId:'54322' })
})
