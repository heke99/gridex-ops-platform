// r4456: GR.08, GR.20, TR.12, TR.14 (E73 med DGI-fullmakt när ruttens certifikat har gått ut)
import { segmentComposite, segmentUntrimmedRaw, tokenizeEdifact } from '@/lib/ediel/core/edifactTokenizer'
import * as versions from '@/lib/ediel/rulebook/versionSelector'
import { EdifactEnvelopeCodec } from '@/lib/ediel/core/edifactEnvelopeCodec'
import { renderProdat } from '@/lib/ediel/prodatEngine'
import { buildUtiltsOutboundDraft } from '@/lib/ediel/utilts'
import { z02ReadingSql } from './helpers/z02ReadingSql'

const received='2026-10-25T01:00:00Z'
type Environment = 'test' | 'production'
async function wires(variant: 'V' | 'VH' = 'V', environment: Environment = 'test'): Promise<{ e73: string; z14: string; messageVersion: string }> {
  const requestId = id(1), suffix = requestId.replaceAll('-', '')
  const meterPointId = '735999260731000007', gridAreaId = 'TES', product = '8716867000030'
  const periodStart = '2026-11-01T00:00:00+01:00', periodEnd = '2026-11-02T00:00:00+01:00'
  const draft = await buildUtiltsOutboundDraft({
    code: 'E73', environment, routeDefaultMessageVersion: 'E2SE6A', applicationReference: '23-DGI-E66-T',
    senderEdielId: '12345', receiverEdielId: '54321', gridOwnerDataRequestId: requestId,
    externalReference: 'E73' + suffix, transactionReference: 'T73' + suffix,
    payload: {
      requestedMessageCode: 'E66', legalSenderEdielId: '12345', legalReceiverEdielId: '54321',
      meterPointId, gridAreaId, periodStart, periodEnd, siteType: 'consumption',
      productId: product, measurementMethod: 'Z04', resolution: '15', readingFrequency: 'D',
    },
  })
  if (!draft.rawPayload) throw new Error('Empty E73 test draft')
  if (!draft.messageVersion) throw new Error('Missing E73 draft version')

  const applicationReference = '23-DGI-PRODAT'
  // Match the fixed Z14 receipt instant in seed(), independent of the test runner's date.
  const {selectedVersion,messageTypeToken} = versions.selectRulebookVersion({
    family:'PRODAT',code:'Z14',asOf:new Date(received),
  })
  const rendered = renderProdat({
    code: 'Z14', variant, mode: 'test', actor: { senderEdielId: '54321', receiverEdielId: '12345' },
    route: { applicationReference }, version: { selectedVersion, messageTypeToken },
    context: {
      code: 'Z14', bgmReference: 'TEST74', transactionReference: 'REQ74',
      senderEdielId: '54321', receiverEdielId: '12345', legalSenderId: '54321', legalReceiverId: '12345',
      customerName: 'Synthetic Customer', customerId: '199001011234', customerIdCodeListQualifier: 'SE2',
      customerIdAgency: '260', customerCountry: 'SE', meterPointId, gridAreaId,
      reasonForTransaction: variant === 'V' ? 'S17' : 'S18', permissionStatus: 'A74',
      permissionPurpose: 'B72', permissionId: 'TEST-74', permissionTimestamp: '2026-10-25T00:00:00Z',
      reportStartDate: periodStart, reportEndDate: periodEnd, reportingFrequency: 'D',
      energyProductId: product, observationLength: '15', observationLengthFormat: '806',
      meteringMethod: 'Z04', installationDirection: 'E17', siteAddress: 'Synthetic Street 1',
      siteCity: 'Teststad', sitePostalCode: '12345', siteCountry: 'SE', siteIdAgency: '9',
    },
  })
  const errors = rendered.issues.filter(issue => issue.severity === 'error' && !/_UNDETERMINED$/.test(issue.code))
  if (errors.length) throw new Error('Z14 test draft rejected by ' + errors.map(issue => issue.code).join(', '))
  const z14 = EdifactEnvelopeCodec.encode({
    sender: '54321', receiver: '12345', applicationReference, interchangeReference: 'SYN74',
    environment, acknowledgementRequest: true,
    messages: [{ messageReference: '1', messageTypeToken, businessSegments: rendered.segments }],
  })
  return { e73: draft.rawPayload, z14, messageVersion: draft.messageVersion }
}
async function installWire(db: PGlite) {
  const schema = readFileSync('supabase/schema.sql', 'utf8')
  const parties = readFileSync('supabase/migrations/20261216000714_ediel_e73_e66_role_proof.sql', 'utf8')
  const range = readFileSync('supabase/migrations/20261216000719_ediel_e73_interval_profile.sql', 'utf8')
  // Load each decoder and its ACL only. The period RPC in 714 requires
  // separate owner and message stores and does not participate here.
  function decoder(source: string, name: string, delimiter: string, replace = false) {
    const header = (replace ? 'CREATE OR REPLACE FUNCTION ' : 'CREATE FUNCTION ') + name + '('
    const start = source.indexOf(header)
    const open = source.indexOf('AS ' + delimiter, start)
    const end = source.indexOf(delimiter + ';', open + 3 + delimiter.length)
    const revoke = source.indexOf('REVOKE ALL ON FUNCTION ' + name + '(', end)
    const stop = source.indexOf(';', revoke)
    if (start < 0 || open < 0 || end < 0 || revoke < 0 || stop < 0 || source.lastIndexOf(header) !== start) {
      throw new Error('Missing or ambiguous wire decoder ' + name)
    }
    return source.slice(start, end + delimiter.length + 1) + '\n' + source.slice(revoke, stop + 1)
  }
  await db.exec([
    'CREATE SCHEMA IF NOT EXISTS gridex_received_sources;',
    'CREATE SCHEMA IF NOT EXISTS gridex_utilts_binding;',
    'CREATE SCHEMA IF NOT EXISTS gridex_ack_authority;',
    decoder(schema, 'gridex_utilts_binding.wire_tokens_by_split_v1', '$$'),
    decoder(schema, 'gridex_received_sources.wire_tokens_bounded_v1', '$_$'),
    decoder(schema, 'gridex_received_sources.closure_wire_tokens_v2', '$$'),
    decoder(schema, 'gridex_received_sources.permission_partition_wire_v1', '$$'),
    decoder(schema, 'gridex_received_sources.permission_date_v1', '$_$'),
    decoder(schema, 'gridex_received_sources.permission_time_v1', '$_$'),
    decoder(schema, 'gridex_utilts_binding.wire_tokens_v1', '$_$'),
    decoder(schema, 'gridex_utilts_binding.supported_point_v1', '$$'),
    z02ReadingSql(schema),
    decoder(schema, 'gridex_ack_authority.wire_v1', '$_$'),
    decoder(parties, 'gridex_utilts_binding.e73_reply_parties_v1', '$parties$'),
    decoder(range, 'gridex_utilts_binding.e73_request_wire_range_v1', '$request$', true),
  ].join('\n'))
}
import { PGlite } from '@electric-sql/pglite'
import { readFileSync } from 'node:fs'
import { afterAll, beforeAll, describe, it, expect, vi } from 'vitest'
import { createHash } from 'node:crypto'

const db=new PGlite()
const id=(n:number)=>'10000000-0000-4000-8000-'+String(n).padStart(12,'0')
const schema=readFileSync('supabase/schema.sql','utf8')
const sql=(name:string)=>readFileSync('supabase/migrations/'+name+'.sql','utf8')
const tableNames=['ediel_certificates','communication_routes','ediel_route_profiles','ediel_messages','tenant_message_capabilities','tenant_bilateral_agreements','grid_owner_data_requests',
  'customer_sites','metering_points','grid_owners','ediel_service_assignments','ediel_data_access_grants',
  'ediel_service_evidence','tenant_counterparty_relations','platform_actor_identifiers','ediel_assignment_permission_links','metering_permissions','metering_permission_sites']
function table(name:string){
  const block=schema.split('CREATE TABLE public.'+name+' (\n')[1].split('\n);')[0]
  const cols=block.replaceAll('public.ediel_environment_type','text').split('\n').map(line=>line.trim().match(/^([a-z_0-9]+) (timestamp with time zone|text\[\]|text|date|uuid|bigint|integer|boolean|jsonb)\b(\[\])?/))
    .filter(x=>x).map(m=>m![1]+' '+m![2]+(m![3]??''))
  return 'CREATE TABLE public.'+name+' ('+cols.join(',')+');'
}
const common={company_id:id(2)},tenant={...common,environment:'test'},customer={...common,customer_id:id(3)}
const subject={...customer,site_id:id(4),metering_point_id:id(5),grid_owner_id:id(6)}
const active={...tenant,is_enabled:true,valid_from:'2020-01-01T00:00:00Z'}
const msg={...tenant,...subject,id:id(7),grid_owner_data_request_id:id(1),direction:'outbound',message_family:'UTILTS',
 message_code:'E73',message_standard:'edifact',status:'draft',process_type:'meter_values_request',
 receiver_email:'grid@example.invalid',sender_ediel_id:'12345',receiver_ediel_id:'54321',created_by:id(8),updated_by:id(8),transaction_reference:'T73'+id(1).replaceAll('-',''),
 application_reference:'23-DGI-E66-T',communication_route_id:id(26),route_profile_id:id(27)}
const candidate={...msg,parsed_payload:{requestedMessageCode:'E66',bilateralCapabilityId:id(9),bilateralCapabilityVerified:true,resolution:'15'}}
const insert=async(name:string,row:unknown)=>db.query('INSERT INTO public.'+name+' SELECT * FROM jsonb_populate_record(null::public.'+name+',$1::jsonb)',[JSON.stringify(row)])
function part(name: string, start: string, end: string) {
  const script = sql(name)
  const a = script.indexOf(start), b = script.indexOf(end, a)
  if (a < 0 || b < 0) throw new Error('Missing source definition ' + name)
  return script.slice(a, b + end.length)
}
async function installReadiness() {
  await db.exec(`CREATE SCHEMA gridex_ediel_readiness;
    CREATE SCHEMA extensions;
    CREATE FUNCTION extensions.digest(bytea,text) RETURNS bytea LANGUAGE sql AS
      $$ SELECT CASE WHEN $2='sha256' THEN sha256($1) END $$;
    CREATE TABLE gridex_ediel_readiness.source_editions(source_version text,input_manifest jsonb,catalog jsonb,recorded_at timestamptz DEFAULT now());
    CREATE TABLE tenant_actor_identifiers(company_id uuid,environment text,actor_id uuid,identifier_type text,
      identifier_value text,valid_from timestamptz,valid_to timestamptz,is_verified boolean DEFAULT true);
    CREATE TABLE tenant_actor_roles(company_id uuid,environment text,actor_id uuid,role_code text,valid_from timestamptz,valid_to timestamptz);`)
  const predecessor = '20260930161907_ediel_readiness_current_source_scope'
  await db.exec(part(predecessor, '-- BEGIN CANONICAL SOURCE PROJECTION', '-- END CANONICAL SOURCE PROJECTION'))
  await db.exec(readFileSync('scripts/fixtures/ediel-ai-current-readiness-source-scope.sql', 'utf8'))
  await db.exec('REVOKE ALL ON FUNCTION gridex_ediel_readiness.source_scope(public.ediel_messages) FROM PUBLIC,anon,authenticated,service_role')
  await db.exec(part('20261001092522_ediel_ai_legal_technical_party_composition', 'DO $readiness$', 'END$readiness$;'))
  await db.exec(sql('20261216000721_ediel_e73_readiness_scope'))
}
// The dependency capture is synthetic. The send gate, source_scope and
// certification re-read run from migrations against the persisted message.
async function installSendGate(){
  await db.exec(`
    CREATE TABLE platform_release_receipts(id uuid,environment text,status text,capability_fingerprint text,
      verified_at timestamptz,recorded_at timestamptz);
    CREATE TABLE ediel_certification_evidence(id uuid,company_id uuid,status text,valid_until timestamptz);
    CREATE TABLE gridex_ediel_readiness.evidence(id uuid,company_id uuid,scope jsonb,dependencies jsonb,
      dependency_hash text,certification_records jsonb,expires_at timestamptz,verified_at timestamptz);
    CREATE FUNCTION gridex_ediel_readiness.capture(uuid,uuid,uuid,text,text,text,text,uuid,text,text)
    RETURNS jsonb LANGUAGE sql AS $$
      SELECT jsonb_build_object('scope',jsonb_build_object(
        'actorId',$3,'actorRole',$4,'family',$5,'code',$6,'subtype',$7,'assignmentId',$8),
        'dependencyHash',$9 || $10)
      WHERE $1='${id(2)}' AND $2='${id(7)}'
    $$;
  `)
  await db.exec(part('20260930145202_ediel_scoped_capability_readiness',
    'CREATE FUNCTION public.ediel_scoped_capability_readiness_v1(',
    'GRANT EXECUTE ON FUNCTION public.ediel_scoped_capability_readiness_v1(uuid,uuid,uuid,text,text,text,text,uuid,text,text) TO service_role;'))
  await db.exec(part('20261208800000_ediel_capability_fingerprint_gates',
    'CREATE OR REPLACE FUNCTION public.ediel_require_scoped_capability_for_message_v1(',
    'GRANT EXECUTE ON FUNCTION public.ediel_require_scoped_capability_for_message_v1(uuid,uuid) TO service_role;'))
}

async function assertQueuedGate(role:'DDQ'|'DGI'){
  const supplier = role==='DDQ'
  const actor = supplier ? 'electricity_supplier' : 'energy_service_company'
  const wrongRole = supplier ? 'energy_service_company' : 'electricity_supplier'
  const gate = (company=id(2)) => db.query('SELECT public.ediel_require_scoped_capability_for_message_v1($1,$2)',[company,id(7)])
  const blocked = async (change:string,company=id(2)) => {
    await db.exec('RESET ROLE; SAVEPOINT mutation')
    if(change) await db.exec(change)
    await db.exec('SET LOCAL ROLE service_role')
    await expect(gate(company)).rejects.toThrow('ediel_scoped_capability_evidence_required')
    await db.exec('ROLLBACK TO SAVEPOINT mutation; RELEASE SAVEPOINT mutation; SET LOCAL ROLE service_role')
  }
  await blocked('')
  await db.exec(`
    RESET ROLE;
    INSERT INTO platform_release_receipts VALUES ('${id(41)}','production','verified','release',now(),now());
    INSERT INTO ediel_certification_evidence VALUES ('${id(42)}','${id(2)}','passed',now()+interval '1 hour');
    INSERT INTO gridex_ediel_readiness.evidence
      SELECT '${id(43)}','${id(2)}',jsonb_build_object('actorId','${id(10)}','actorRole','${actor}',
        'family','UTILTS','code','E73','subtype',null,'assignmentId',${supplier?'NULL':`'${id(16)}'`}),'{}','releasepack',
        jsonb_build_array(to_jsonb(c)),now()+interval '1 hour',now() FROM ediel_certification_evidence c;
    SET LOCAL ROLE service_role;
  `)
  await gate()
  await blocked('',id(44))
  await blocked(`UPDATE tenant_counterparty_relations SET mandate_roles=ARRAY['${wrongRole}']`)
  await blocked(`UPDATE gridex_ediel_readiness.evidence SET scope=scope || jsonb_build_object('assignmentId','${id(44)}')`)
  if (!supplier) await blocked('UPDATE tenant_bilateral_agreements SET valid_to=now()')
  await blocked('UPDATE tenant_counterparty_relations SET svk_approved_on=null')
  await blocked('UPDATE platform_actor_identifiers SET is_verified=false')
  await blocked("UPDATE ediel_certification_evidence SET status='revoked'")
  await blocked('UPDATE gridex_ediel_readiness.evidence SET expires_at=now()')
  await blocked("UPDATE platform_release_receipts SET capability_fingerprint='different'")
  await gate()
}

beforeAll(async()=>{
  await db.exec('CREATE ROLE service_role;CREATE ROLE anon;CREATE ROLE authenticated;'+tableNames.map(table).join('\n'))
  const MIGRATIONS = [
  '20261208610000_ediel_rule_editions.sql',
  '20261208610100_ediel_rule_edition_publish.sql',
  '20261208710100_ediel_rule_edition_brp_bortfall.sql',
  '20261208729000_ediel_rule_edition_s3_kundinfo.sql',
  '20261210610000_ediel_rule_edition_s6_regelregister.sql',
  '20261212590000_ediel_rule_edition_s7_s13_faltkatalog.sql',
  '20261213290000_ediel_rule_edition_s8_s10_rest.sql',
  '20261213700000_ediel_rule_edition_regelmatris_v57.sql',
  '20261216000710_ediel_aggregate_sign.sql',
]
  const wireSchema = readFileSync('supabase/schema.sql', 'utf8')
  await db.exec('CREATE SCHEMA gridex_ediel_wire_namespace;')
  const coverageStart = wireSchema.indexOf('CREATE TABLE gridex_ediel_wire_namespace.coverage (')
  await db.exec(wireSchema.slice(coverageStart,wireSchema.indexOf(');',coverageStart)+2))
  const ledgerStart = wireSchema.indexOf('CREATE TABLE gridex_ediel_wire_namespace.legacy_ledger (')
  await db.exec(wireSchema.slice(ledgerStart,wireSchema.indexOf(');',ledgerStart)+2))
  await db.exec('ALTER TABLE gridex_ediel_wire_namespace.legacy_ledger ADD PRIMARY KEY (singleton)')
  for (const fnName of ['keys_fingerprint_v1','inspect_legacy_v1']) {
    const start = wireSchema.indexOf('CREATE FUNCTION gridex_ediel_wire_namespace.'+fnName+'()')
    await db.exec(wireSchema.slice(start,wireSchema.indexOf('$$;',start)+3))
  }

  for (const name of MIGRATIONS) await db.exec(readFileSync("supabase/migrations/"+name,"utf8"))
  await db.exec("CREATE FUNCTION public.ediel_is_qualified_retention_transition_v1(ediel_messages,ediel_messages) RETURNS boolean LANGUAGE sql AS 'SELECT false';")
  // Frozen pre-720 trigger from supabase/schema.sql at 3795251318a090c65e364a3c0396bb150680e759.
  // Migration 720 checks the predecessor before installing the new definition.
  const prior = String.raw`CREATE FUNCTION public.gridex_enforce_supplier_utilts_outbound_v1() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'public'
    AS $$
declare
  v_code text;
  v_requested text;
  v_resolution text;
  v_expected_appref text;
  v_capability_count integer;
  v_operational boolean;
BEGIN IF TG_OP='UPDATE' AND OLD.raw_payload IS NOT NULL AND NEW.raw_payload IS NULL AND public.ediel_is_qualified_retention_transition_v1(OLD,NEW) THEN RETURN NEW;END IF;
  if new.direction <> 'outbound' or upper(coalesce(new.message_family,'')) <> 'UTILTS' then
    return new;
  end if;

  -- Never reinterpret/mutate already-sent historical market payloads.
  if tg_op = 'UPDATE' and old.status in ('sent','acknowledged','received','validated') then
    return new;
  end if;

  v_code := upper(coalesce(new.message_code,''));
  v_operational := new.grid_owner_data_request_id is not null
    or lower(coalesce(new.process_type,'')) = 'meter_values_request';

  if not v_operational then
    return new;
  end if;

  if v_code = 'E66' then
    raise exception 'utilts_e66_supplier_outbound_not_allowed';
  end if;

  if v_code <> 'E73' then
    raise exception 'utilts_supplier_operational_outbound_not_allowed:%', v_code;
  end if;

  v_requested := upper(coalesce(
    new.parsed_payload->>'requestedMessageCode',
    new.parsed_payload->>'requested_message_code',
    ''
  ));
  if v_requested not in ('S02','E66') then
    raise exception 'utilts_e73_requested_message_required';
  end if;

  if coalesce((new.parsed_payload->>'bilateralCapabilityVerified')::boolean,false) is not true then
    raise exception 'utilts_e73_bilateral_capability_required';
  end if;
  if new.company_id is null then
    raise exception 'utilts_e73_company_required';
  end if;

  select count(*) into v_capability_count
  from public.tenant_message_capabilities c
  where c.company_id = new.company_id
    and c.environment = new.environment
    and upper(c.message_family) = 'UTILTS'
    and upper(c.message_code) = 'E73'
    and lower(c.direction) = 'outbound'
    and c.is_enabled = true
    and c.bilateral = true
    and (c.valid_from is null or c.valid_from <= now())
    and (c.valid_to is null or c.valid_to > now());

  if v_capability_count <> 1 then
    raise exception 'utilts_e73_bilateral_capability_invalid:%', v_capability_count;
  end if;

  v_resolution := upper(coalesce(
    new.parsed_payload->>'resolution',
    new.parsed_payload->>'readingFrequency',
    ''
  ));
  if v_requested = 'S02' then
    v_expected_appref := '23-DDQ-S02-S';
  elsif v_resolution in ('15','PT15M','QUARTER_HOUR','QUARTER-HOURLY','QUARTER_HOURLY','KVART') then
    v_expected_appref := '23-DDQ-E66-T';
  else
    v_expected_appref := '23-DDQ-E66-S';
  end if;

  if upper(coalesce(new.application_reference,'')) = '23-DDQ-UTILTS' then
    raise exception 'utilts_generic_application_reference_forbidden';
  end if;
  if upper(coalesce(new.application_reference,'')) <> v_expected_appref then
    raise exception 'utilts_e73_application_reference_mismatch:expected=% actual=%', v_expected_appref, coalesce(new.application_reference,'');
  end if;

  return new;
end;
$$;`
  await db.exec(prior+schema.match(/CREATE TRIGGER trg_gridex_enforce_supplier_utilts_outbound_v1[^;]*;/)![0])
  await insert('tenant_message_capabilities',{...active,id:id(9),message_family:'UTILTS',message_code:'E73',direction:'outbound',bilateral:true})
  await installWire(db)
  // Simulate the external authority decisions, not the actual grant/permission joins or wire checks.
  await db.exec(`
    CREATE SCHEMA gridex_service_administration;
    CREATE TABLE decisions(authorized boolean, current_source boolean, allowed boolean, proof jsonb, accepted boolean);
    CREATE SCHEMA gridex_ediel_services;
    CREATE SCHEMA gridex_ediel_transport;
    CREATE FUNCTION gridex_ediel_transport.accepted_source_basis_v1(ediel_messages) RETURNS jsonb LANGUAGE sql AS
      $$SELECT CASE WHEN accepted THEN jsonb_build_object('status','accepted_projection','observedAt',now()) END FROM public.decisions$$;
    CREATE FUNCTION gridex_ediel_services.review_current_v1(ediel_service_evidence) RETURNS boolean LANGUAGE sql AS 'SELECT $1.status=''verified''';

    INSERT INTO decisions VALUES(true,true,true,null,false);
    CREATE FUNCTION public.gridex_actor_has_company_permission(uuid,uuid,text) RETURNS boolean LANGUAGE sql AS
      $$SELECT allowed AND $1='${id(8)}' AND $2='${id(2)}' AND $3='communication.write' FROM public.decisions$$;
    CREATE FUNCTION public.ediel_service_assignment_assessment_v1(uuid,uuid) RETURNS jsonb LANGUAGE sql AS
      $$SELECT jsonb_build_object('status',CASE WHEN authorized THEN 'authorized' ELSE 'held' END,
      'assignmentId',$2,'assignmentVersion',2,'providerCompanyId',$1,'customerId','${id(3)}',
      'providerActorId','${id(10)}','beneficiaryCompanyId','${id(11)}','dsoActorId','${id(12)}',
      'mode',a.mode,'purpose','metering','environment',a.environment) FROM public.decisions,public.ediel_service_assignments a WHERE a.id=$2$$;
    CREATE FUNCTION gridex_service_administration.permission_matches_assignment_v1(ediel_service_assignments,metering_permissions)
      RETURNS boolean LANGUAGE sql AS $$SELECT current_source FROM public.decisions$$;
    CREATE FUNCTION public.gridex_ediel_received_z14_reporting_source_basis_v1(uuid,uuid) RETURNS jsonb LANGUAGE sql AS
      $$SELECT proof FROM public.decisions WHERE $1='${id(14)}' AND $2='${id(8)}'$$;
    GRANT SELECT, INSERT, UPDATE ON ALL TABLES IN SCHEMA public TO service_role;
  `)
  await db.exec(sql('20261216000720_ediel_e73_dgi_authority'))
  await installReadiness()
  await installSendGate()
  await db.exec(sql('20261216000722_ediel_e73_transport_expiry'))
  await db.exec(sql('20270102204000_ediel_e73_dgi_any_valid_recipient_certificate'))
},60000)
afterAll(async()=>{await db.close()})

const point='735999260731000007',product='8716867000030'
const periodStart='2026-10-31T23:00:00Z',periodEnd='2026-11-01T23:00:00Z'
async function seed(variant:'V'|'VH'='V',environment:Environment='test'){
  const tenant={...common,environment}
  const active={...tenant,is_enabled:true,valid_from:'2020-01-01T00:00:00Z'}
  const {e73,z14,messageVersion}=await wires(variant,environment)
  const mode=variant==='V'?'S17':'S18'
  const sourceHash=createHash('sha256').update(z14).digest('hex')
  const originHash='a'.repeat(64)
  const series={objectId:point,objectKind:'point',agency:'9',area:'TES',areaIn:null,areaOut:null,installation:'E17',periodStart,periodEnd}
  await insert('grid_owner_data_requests',{...subject,id:id(1),status:'pending',request_scope:'meter_values',request_payload:{},
    requested_period_start:'2026-11-01',requested_period_end:'2026-11-02'})
  await insert('customer_sites',{...customer,id:id(4),site_type:'consumption',grid_area_code:'TES',grid_owner_id:id(6)})
  await insert('metering_points',{...subject,id:id(5),meter_point_id:point,normalized_metering_point_id:point,grid_area_code:'TES'})
  await insert('grid_owners',{...tenant,id:id(6),ediel_id:'54321',is_active:true,platform_market_actor_id:id(12)})
  await insert('ediel_certificates',{...tenant,id:id(28),status:'active',owner_ediel_id:'54321',valid_from:active.valid_from,valid_to:'2099-01-01T00:00:00Z'})
  await insert('communication_routes',{...common,id:id(26),grid_owner_id:id(6),is_active:true,environment_type:environment==='production'?'production':'tgt_test',target_email:msg.receiver_email})
  await insert('ediel_route_profiles',{...active,id:id(27),communication_route_id:id(26),is_active:true,sender_ediel_id:'12345',
    receiver_ediel_id:'54321',receiver_email:msg.receiver_email,receiver_certificate_id:id(28)})
  await insert('tenant_bilateral_agreements',{...active,id:id(15),source_reference:'signed',capability_code:'utilts_e73',
    counterparty_actor_id:id(12),terms:{agreementId:id(15),mandateId:id(16),seriesId:id(5),legalEdielId:'12345',
    networkEdielId:'54321',senderRole:'DGI',receiverRole:'MDR',requestedType:'E66',queryRight:true,receiveRight:true,series}})
  const basis={...common,beneficiary_company_id:id(11),valid_from:active.valid_from,purpose:'metering',status:'active',
    object_ids:[point],product_ids:[product],data_start:periodStart,data_end:periodEnd}
  await insert('ediel_service_assignments',{...basis,...tenant,id:id(16),provider_actor_id:id(10),dso_actor_id:id(12),
    customer_id:id(3),mode:variant,version:2,scope_basis_version:1,field_sets:['quantity']})
  await insert('ediel_data_access_grants',{...basis,id:id(17),assignment_id:id(16),permission_link_id:id(18),fields:['quantity']})
  await insert('ediel_assignment_permission_links',{...common,id:id(18),assignment_id:id(16),permission_id:id(19)})
  const approved={point,identityAgency:'9',permissionId:'TEST-74',gridArea:'TES',product,reason:mode,status:'A74',li:'REQ74'}
  await insert('metering_permissions',{...subject,id:id(19),status:'active',source_z13_message_id:id(13),source_z14_message_id:id(14),
    grid_owner_ediel_id:'54321',rff_li_reference:'REQ74',metadata:{marketPermission:{sourceZ14:id(14),legalActor:'12345',
    dsoActor:'54321',mode,objects:[approved]}}})
  await insert('metering_permission_sites',{...customer,id:id(20),metering_permission_id:id(19),facility_id:point,
    status:'active',start_at:periodStart,end_at:periodEnd,grid_area_code:'TES',
    metadata:{permissionId:'TEST-74',product,mode,source:'inbound_prodat_z14',edielMessageId:id(14)}})
  const prodat={...tenant,message_standard:'edifact',message_family:'PRODAT'}
  await insert('ediel_messages',{...prodat,id:id(13),direction:'outbound',message_code:'Z13',customer_id:id(3),
    status:'sent',immutable_payload_hash:originHash})
  await insert('ediel_messages',{...prodat,id:id(14),direction:'inbound',message_code:'Z14',message_received_at:received,raw_payload:z14})
  const original={messageId:id(13),payloadHash:originHash,assignmentId:id(16),scopeBasisVersion:1,permissionId:id(19),
    acceptedObservedAt:received,sealedAt:received,originCreatedAt:received,evidenceReviewedAt:received,evidenceArchivedAt:received}
  const scope={lineIndex:0,objectId:point,identityAgency:'9',lineItemReference:'REQ74',reason:mode,
    customer:{id:'199001011234',qualifier:'SE2',agency:'260'}}
  await db.query('UPDATE decisions SET proof=$1::jsonb',[JSON.stringify({status:'qualified',companyId:id(2),environment,
    sourceMessageId:id(14),sourcePayloadHash:sourceHash,sourceReceivedAt:received,actorUserId:id(8),heldObjects:[],
    objects:[{scope,original,purpose:{kind:'present',code:'B72'},classification:'private',term:{kind:'bounded',endMinute:'202611020000'}}]})])
  return {...msg,environment,message_version:messageVersion,raw_payload:e73,parsed_payload:{...candidate.parsed_payload,measurementMethod:'Z04',readingFrequency:'D',
    timeSeriesProduct:product,structuralSource:{kind:'z14',sourceMessageId:id(14),sourceHash,originMessageId:id(13),
    originHash,assignmentId:id(16),assignmentVersion:2,permissionId:id(19),grantId:id(17),scopeBasisVersion:1,lineIndex:0}}}
}
async function trial(run:(row:Awaited<ReturnType<typeof seed>>)=>Promise<void>,variant:'V'|'VH'='V'){
  await db.exec('BEGIN')
  try {
    const row=await seed(variant)
    await db.exec('SET LOCAL ROLE service_role')
    await run(row)
  } finally {await db.exec('ROLLBACK')}
}
it.each(['V','VH'] as const)('checks a rendered DGI against AV07 and Z14 %s at insert and queue',variant=>trial(async row=>{
  await insert('ediel_messages',row)
  await db.exec("UPDATE ediel_messages SET status='queued' WHERE message_code='E73'")
},variant))
const denied='utilts_e73_agreement_required'
// TR.12, TR.14: ruttens certifikat (28) har gått ut och mottagaren har ett till (29).
describe('E73 med DGI-fullmakt när ruttens certifikat har gått ut',()=>{
  const second=(change:Record<string,unknown>={})=>insert('ediel_certificates',{...tenant,id:id(29),status:'active',usage:'outbound_recipient',purpose:'encryption',owner_ediel_id:'54321',
    valid_from:active.valid_from,valid_to:'2099-01-01T00:00:00Z',encryption_status:'valid',metadata:{},...change})
  const ended="UPDATE ediel_certificates SET valid_to=now(),status='expired'"
  const attempt=(setup:()=>Promise<unknown>)=>trial(async row=>{
    await db.exec('RESET ROLE');await db.exec(ended);await setup();await db.exec('SET LOCAL ROLE service_role')
    await insert('ediel_messages',row);await db.exec("UPDATE ediel_messages SET status='queued' WHERE message_code='E73'")
  })
  it.each<[string,Record<string,unknown>]>([['bolagets eget',{}],['ett som snart går ut',{status:'expiring'}],['plattformens delade',{company_id:null,scope:'platform_shared'}]])(
    'går vidare med ett annat giltigt certifikat: %s',(_name,change)=>attempt(()=>second(change)))
  it.each<[string,Record<string,unknown>]>([
    ['spärrat',{status:'revoked'}],['spärrat i anteckningen',{metadata:{crlStatus:'REVOKED'}}],['spärrat i den äldre anteckningen',{metadata:{crl_status:'revoked'}}],['avstängt',{status:'inactive'}],['avstängt för kryptering',{encryption_status:'suspended'}],
    ['utgånget',{valid_to:'2021-01-01T00:00:00Z'}],['ännu inte giltigt',{valid_from:'2098-01-01T00:00:00Z'}],['ett annat bolags',{company_id:id(44)}],['utan ägare',{company_id:null}],
    ['en annan mottagares',{owner_ediel_id:'99999'}],['utan mottagare',{owner_ediel_id:null}],['en annan miljös',{environment:'production'}],['för signering',{purpose:'signing'}],['vårt eget privata',{usage:'inbound_private'}],
  ])('stoppas när det andra är %s',async(_name,change)=>{await expect(attempt(()=>second(change))).rejects.toThrow(denied)})
  it('stoppas utan något annat certifikat, och när rutten inte pekar ut något',async()=>{
    await expect(attempt(async()=>{})).rejects.toThrow(denied)
    await expect(attempt(async()=>{await second();await db.exec('UPDATE ediel_route_profiles SET receiver_certificate_id=NULL')})).rejects.toThrow(denied)
  })
  it('stoppas när ruttens eget är spärrat fast tiden gäller och inget annat finns',()=>trial(async row=>{
    await db.exec("RESET ROLE;UPDATE ediel_certificates SET encryption_status='revoked';SET LOCAL ROLE service_role")
    await expect(insert('ediel_messages',row)).rejects.toThrow(denied)
  }))
  it('fullmakt och nätområde prövas som förut också med ett annat certifikat',async()=>{
    for(const change of ['UPDATE decisions SET authorized=false',"UPDATE grid_owners SET ediel_id='99999'"])
      await expect(attempt(async()=>{await second();await db.exec(change)})).rejects.toThrow(denied)
  })
  it('migreringen vägrar en annan förbild och ger ingen rätt att köra funktionen',async()=>{
    await expect(db.exec(sql('20270102204000_ediel_e73_dgi_any_valid_recipient_certificate'))).rejects.toThrow('ediel_e73_dgi_prerequisite_changed')
    const {rows}=await db.query("SELECT r FROM unnest(ARRAY['anon','authenticated','service_role']) r WHERE has_function_privilege(r,'gridex_utilts_binding.dgi_e73_authorized_v1(public.ediel_messages,uuid)','EXECUTE')")
    expect(rows).toEqual([])
  })
})
for(const change of [
  "UPDATE ediel_certificates SET owner_ediel_id='99999'","UPDATE ediel_certificates SET valid_to=now()",
  "UPDATE ediel_certificates SET environment='production'","UPDATE ediel_certificates SET company_id=gen_random_uuid()",
  'UPDATE decisions SET authorized=false','UPDATE decisions SET current_source=false','UPDATE decisions SET allowed=false',
  "UPDATE decisions SET proof=jsonb_set(proof,'{objects,0,original,acceptedObservedAt}',to_jsonb('2026-10-25T01:00:00.000001Z'::text))",
  "UPDATE decisions SET proof=jsonb_set(proof,'{objects,0,purpose,code}',to_jsonb('B71'::text))",
  "UPDATE decisions SET proof=jsonb_set(proof,'{objects,0,term,endMinute}',to_jsonb('202611010000'::text))",
  "UPDATE decisions SET proof=jsonb_set(proof,'{heldObjects}',proof->'objects')",
  "UPDATE ediel_messages SET raw_payload=replace(raw_payload,'CAV+Z04','CAV+Z02') WHERE message_code='Z14'",
  "UPDATE ediel_messages SET immutable_payload_hash=repeat('b',64) WHERE message_code='Z13'",
  "UPDATE ediel_service_assignments SET version=3","UPDATE ediel_service_assignments SET environment='production'",
  "UPDATE ediel_data_access_grants SET revoked_at=now()","UPDATE ediel_data_access_grants SET data_end=data_end-interval '1 minute'",
  "UPDATE ediel_data_access_grants SET fields=ARRAY['resolution']","UPDATE ediel_data_access_grants SET purpose='other'",
  "UPDATE ediel_data_access_grants SET beneficiary_company_id=company_id",
  "INSERT INTO ediel_data_access_grants SELECT * FROM ediel_data_access_grants",
  "UPDATE ediel_assignment_permission_links SET company_id=gen_random_uuid()",
  "UPDATE metering_permissions SET status='revoked'","UPDATE metering_permissions SET site_id=gen_random_uuid()",
  "UPDATE metering_permission_sites SET grid_area_code='ALT'","UPDATE metering_permission_sites SET end_at=start_at",
  "UPDATE grid_owner_data_requests SET status='cancelled'","UPDATE grid_owner_data_requests SET requested_period_end=requested_period_start",
  "UPDATE grid_owners SET is_active=false","UPDATE customer_sites SET site_type='production'",
  "UPDATE metering_points SET customer_id=gen_random_uuid()",
  "UPDATE tenant_bilateral_agreements SET valid_to=now()","UPDATE tenant_bilateral_agreements SET source_reference=''",
  "UPDATE tenant_bilateral_agreements SET terms=jsonb_set(terms,'{queryRight}','false')",
  "UPDATE tenant_bilateral_agreements SET terms=jsonb_set(terms,'{receiveRight}','false')",
  "INSERT INTO tenant_bilateral_agreements SELECT * FROM tenant_bilateral_agreements",
  "UPDATE communication_routes SET target_email='wrong@example.invalid'",
  "UPDATE communication_routes SET environment_type='production'",
  "UPDATE ediel_route_profiles SET receiver_certificate_id=null",
  "UPDATE ediel_route_profiles SET company_id=gen_random_uuid()",
]) it('rechecks the queued request after '+change,()=>trial(async row=>{
  await insert('ediel_messages',row)
  await db.exec(change)
  await expect(db.exec("UPDATE ediel_messages SET status='queued' WHERE message_code='E73'")).rejects.toThrow(denied)
}))
it('rechecks the current queue actor even on retry',()=>trial(async row=>{
  await insert('ediel_messages',row)
  await db.exec("UPDATE ediel_messages SET status='queued' WHERE message_code='E73'")
  await expect(db.exec("UPDATE ediel_messages SET updated_by=gen_random_uuid() WHERE message_code='E73'")).rejects.toThrow(denied)
}))
it('preserves the supplier capability check',()=>trial(async row=>{
  await db.exec("UPDATE tenant_message_capabilities SET bilateral=false")
  await expect(insert('ediel_messages',row)).rejects.toThrow('utilts_e73_bilateral_capability_invalid')
}))
it('preserves the DDQ path',()=>trial(async row=>{
  await insert('ediel_messages',{...row,application_reference:'23-DDQ-E66-T',
    raw_payload:row.raw_payload.replace('DGI','DDQ').replace('NAD+DGI','NAD+DDQ').replace('E23::260','E88::260'),
    parsed_payload:candidate.parsed_payload})
}))
async function reviewedTransportMandate(environment:Environment='test'){
  await insert('tenant_counterparty_relations',{...active,environment,id:id(30),relation_type:'ediel_transport_agent',counterparty_actor_id:id(31),
    edi_agreement_reference:'signed',edi_agreement_signed_on:'2020-01-01',svk_approved_on:'2020-01-02',mandate_roles:['energy_service_company']})
  await insert('ediel_service_evidence',{...common,id:id(33),assignment_id:id(16),kind:'transport_mandate',
    transport_relation_id:id(30),transport_actor_id:id(31),status:'verified'})
}
it('accepts a verified replacement ID on the Stockholm expiry date of the former DGI transport ID',()=>trial(async row=>{
  await reviewedTransportMandate()
  await db.exec(`
    SET LOCAL TIME ZONE 'Europe/Stockholm';
    INSERT INTO platform_actor_identifiers(id,actor_id,identifier_type,identifier_value,is_verified,valid_from,valid_to)
      VALUES ('${id(32)}','${id(31)}','EdielId','11111',true,current_date-1,current_date),
             ('${id(34)}','${id(31)}','EdielId','22222',true,current_date,null);
    UPDATE ediel_route_profiles SET sender_ediel_id='22222';
  `)
  await insert('ediel_messages',{...row,sender_ediel_id:'22222',raw_payload:row.raw_payload.replace('12345:ZZ','22222:ZZ')})
  await db.exec("UPDATE ediel_messages SET status='queued' WHERE message_code='E73'")
}))
it('rejects the sole DGI transport ID on its Stockholm expiry date',()=>trial(async row=>{
  await reviewedTransportMandate()
  await db.exec(`
    SET LOCAL TIME ZONE 'Europe/Stockholm';
    INSERT INTO platform_actor_identifiers(id,actor_id,identifier_type,identifier_value,is_verified,valid_from,valid_to)
      VALUES ('${id(32)}','${id(31)}','EdielId','11111',true,current_date-1,current_date);
    UPDATE ediel_route_profiles SET sender_ediel_id='11111';
  `)
  await expect(insert('ediel_messages',{...row,sender_ediel_id:'11111',
    raw_payload:row.raw_payload.replace('12345:ZZ','11111:ZZ')})).rejects.toThrow(denied)
}))
it('binds a separate transport identity to the reviewed transport mandate and rechecks it on retry',()=>trial(async row=>{
  await reviewedTransportMandate()
  await insert('platform_actor_identifiers',{id:id(32),actor_id:id(31),identifier_type:'EdielId',identifier_value:'11111',is_verified:true})
  await db.exec("UPDATE ediel_route_profiles SET sender_ediel_id='11111'")
  await insert('ediel_messages',{...row,sender_ediel_id:'11111',raw_payload:row.raw_payload.replace('12345:ZZ','11111:ZZ')})
  await db.exec("UPDATE ediel_messages SET status='queued' WHERE message_code='E73'")
  await db.exec("UPDATE ediel_service_evidence SET status='revoked'")
  await expect(db.exec("UPDATE ediel_messages SET status='queued' WHERE message_code='E73'")).rejects.toThrow(denied)
}))
it('keeps recipient and proof immutable even if a different address is marked as sent',()=>trial(async row=>{
  await insert('ediel_messages',row)
  await expect(db.exec("UPDATE ediel_messages SET status='sent',receiver_email='other@example.invalid' WHERE message_code='E73'")).rejects.toThrow(denied)
}))
it('can record an already accepted message after a later revocation',()=>trial(async row=>{
  await insert('ediel_messages',row)
  await db.exec("UPDATE ediel_messages SET status='queued' WHERE message_code='E73'")
  await db.exec("UPDATE decisions SET authorized=false,accepted=true")
  await db.exec('UPDATE tenant_message_capabilities SET bilateral=false')
  await db.exec("UPDATE ediel_messages SET status='sent',message_sent_at=now() WHERE message_code='E73'")
}))
for(const [method,resolution,ok] of [['Z02','60',true],['Z04','60',false],['Z02','15',false]] as const){
  it('uses physical Z14 method '+method+' and interval '+resolution,()=>trial(async row=>{
    const z14=(await wires()).z14.replace('CAV+Z04','CAV+'+method).replace('354:15:806','354:'+resolution+':806')
    const hash=createHash('sha256').update(z14).digest('hex')
    await db.query("UPDATE ediel_messages SET raw_payload=$1 WHERE message_code='Z14'",[z14])
    await db.query("UPDATE decisions SET proof=jsonb_set(proof,'{sourcePayloadHash}',to_jsonb($1::text))",[hash])
    row.parsed_payload.structuralSource.sourceHash=hash
    const action=insert('ediel_messages',{...row,parsed_payload:{...row.parsed_payload,measurementMethod:method,resolution}})
    if(ok) await action
    else await expect(action).rejects.toThrow(denied)
  }))
}
it('refuses to project a sent status without an accepted receipt',()=>trial(async row=>{
  await insert('ediel_messages',row)
  await expect(db.exec("UPDATE ediel_messages SET status='sent',message_sent_at=now() WHERE message_code='E73'")).rejects.toThrow(denied)
}))
it('cannot send again after an accepted attempt',()=>trial(async row=>{
  await insert('ediel_messages',row)
  await db.exec("UPDATE decisions SET accepted=true")
  await expect(db.exec("UPDATE ediel_messages SET status='queued' WHERE message_code='E73'")).rejects.toThrow(denied)
}))
async function accepted(row:Awaited<ReturnType<typeof seed>>){
  await insert('ediel_messages',row)
  await db.exec("UPDATE decisions SET accepted=true; UPDATE ediel_messages SET status='sent',message_sent_at=now() WHERE message_code='E73'")
}
const markEncrypted=(n:number)=>db.query("UPDATE ediel_messages SET was_smime_encrypted=true,cms_expected_receiver_present=true,expected_receiver_certificate_id=$1 WHERE message_code='E73'",[id(n)])
it('records the matching S/MIME certificate once after journal repair',()=>trial(async row=>{
  await accepted(row)
  await markEncrypted(28)
  await expect(markEncrypted(29)).rejects.toThrow(denied)
}))
it('cannot attach an unrelated certificate to a sent message',()=>trial(async row=>{
  await accepted(row)
  await expect(markEncrypted(29)).rejects.toThrow(denied)
}))
// r4456: TR.14. Ett annat av mottagarens certifikat än ruttens kan ha använts.
it.each<[string,Record<string,unknown>,boolean]>([
  ['bolagets andra',{},true],['plattformens delade',{company_id:null,scope:'platform_shared'},true],['spärrat efter sändningen',{status:'revoked'},true],
  ['en annan mottagares',{owner_ediel_id:'99999'},false],['utan mottagare',{owner_ediel_id:null},false],['ett annat bolags',{company_id:id(44)},false],['en annan miljös',{environment:'production'},false],
  ['vårt eget privata',{usage:'inbound_private'},false],['för signering',{purpose:'signing'},false],
])('sparar använt certifikat efter sändning: %s',(_name,change,allowed)=>trial(async row=>{
  await accepted(row)
  await insert('ediel_certificates',{...tenant,id:id(29),status:'active',usage:'outbound_recipient',purpose:'encryption',owner_ediel_id:'54321',
    valid_from:active.valid_from,valid_to:'2099-01-01T00:00:00Z',encryption_status:'valid',metadata:{},...change})
  if(allowed)await markEncrypted(29);else await expect(markEncrypted(29)).rejects.toThrow(denied)
}))
it('cannot erase the accepted observation time',()=>trial(async row=>{
  await accepted(row)
  await expect(db.exec("UPDATE ediel_messages SET message_sent_at=null WHERE message_code='E73'")).rejects.toThrow(denied)
}))
it.each(["now()+interval '1 second'",'null'])('rejects a sent projection with observation time %s',time=>trial(async row=>{
  await insert('ediel_messages',row)
  await db.exec("UPDATE decisions SET accepted=true")
  await expect(db.exec("UPDATE ediel_messages SET status='sent',message_sent_at="+time+" WHERE message_code='E73'")).rejects.toThrow(denied)
}))
for(const [field,from,to] of [
  ['311','23-DGI-E66-T','23-DGI-E66-S'],['312',':UN:E5SE5A',':UN:OTHER'],['202','BGM+E73','BGM+E74'],
  ['203','+E73'+id(1).replaceAll('-',''),'+OTHER'],['204','+9+AB','+5+AB'],['313','+9+AB','+9+XX'],
  ['205','DTM+137:','DTM+137:0'],['206','?+0100:406','?+0200:406'],['501','MKS+23','MKS+22'],
  ['502','E02::260','E04::260'],['207','MS+12345','MS+11111'],['208','MR+54321','MR+11111'],
  ['509','NAD+DGI','NAD+DDQ'],['505','IDE+24+T73','IDE+24+T74'],['209','LOC+172+'+point,'LOC+172+735999260731000014'],
  ['260a','LOC+239+TES','LOC+239+ALT'],['506','LIN+++'+product,'LIN+++8716867000031'],
  ['245','324:202611010000','324:202611010001'],['223','E23::260','E88::260'],
  ['503','RFF+E66','RFF+S02'],['513','CAV+E17','CAV+E18'],
])it('holds mismatched E73 field '+field,()=>trial(async row=>{
  expect(row.raw_payload).toContain(from)
  await expect(insert('ediel_messages',{...row,raw_payload:row.raw_payload.replace(from,to)})).rejects.toThrow(denied)
}))

async function delegatedDgi(variant:'V'|'VH') {
  const row = await seed(variant,'production')
  await reviewedTransportMandate('production')
  await db.exec(`
    SET LOCAL TIME ZONE 'Europe/Stockholm';
    UPDATE tenant_message_capabilities SET environment='production';
    INSERT INTO tenant_actor_identifiers VALUES ('${id(2)}','production','${id(10)}','EdielId','12345',now(),null,true);
    INSERT INTO tenant_actor_roles VALUES
      ('${id(2)}','production','${id(10)}','electricity_supplier',now(),null),
      ('${id(2)}','production','${id(10)}','energy_service_company',now(),null);
    INSERT INTO platform_actor_identifiers(id,actor_id,identifier_type,identifier_value,is_verified,valid_from,valid_to)
      VALUES ('${id(32)}','${id(31)}','EdielId','11111',true,current_date-1,current_date),
             ('${id(34)}','${id(31)}','EdielId','22222',true,current_date,null);
    UPDATE ediel_route_profiles SET sender_ediel_id='22222';
  `)
  return {...row,rule_pack_checksum:'pack',sender_ediel_id:'22222',raw_payload:row.raw_payload.replace('12345:ZZ','22222:ZZ')}
}

it.each(['V','VH'] as const)('binds production-format E73 to the same AV07 mandate at readiness and queue %s', async variant => {
  await db.exec('BEGIN')
  try {
    const delegated = await delegatedDgi(variant)
    const scope = await db.query('SELECT gridex_ediel_readiness.source_scope(jsonb_populate_record(null::ediel_messages,$1::jsonb)) AS proof',
      [JSON.stringify(delegated)])
    expect(scope.rows).toMatchObject([{proof:{actorId:id(10),actorRole:'energy_service_company',assignmentId:id(16),transportEdielId:'22222'}}])
    await db.exec('SET LOCAL ROLE service_role')
    await insert('ediel_messages',delegated)
    const result = await db.query("UPDATE ediel_messages SET status='queued' WHERE message_code='E73' RETURNING id, sender_ediel_id")
    expect(result.rows).toEqual([{id:id(7),sender_ediel_id:'22222'}])
    await assertQueuedGate('DGI')
    await db.exec("RESET ROLE; UPDATE tenant_bilateral_agreements SET valid_to=now()")
    await db.exec('SAVEPOINT expired')
    await expect(db.query('SELECT gridex_ediel_readiness.source_scope(jsonb_populate_record(null::ediel_messages,$1::jsonb))',
      [JSON.stringify(delegated)])).rejects.toThrow('ediel_scoped_capability_evidence_required')
    await db.exec('ROLLBACK TO SAVEPOINT expired; SET LOCAL ROLE service_role')
    await expect(db.exec("UPDATE ediel_messages SET status='queued' WHERE message_code='E73'")).rejects.toThrow(denied)
  } finally { await db.exec('ROLLBACK') }
})

describe('DGI över TLS till nätägare', () => {
  const migration = '20270120679096_utilts_e73_tls'
  async function install() {
    await db.exec('RESET ROLE; CREATE SCHEMA gridex_registry_import')
    await db.exec(part('20270102212000_ediel_release_quarantined_utilts_routes',
      'CREATE OR REPLACE FUNCTION gridex_registry_import.utilts_request_application_v1(', '$$;'))
    await db.exec(part('20270120679094_grid_owner_transport',
      'CREATE FUNCTION gridex_ediel_readiness.grid_owner_utilts_tls_v1(', '$$;'))
    await db.exec(`
      REVOKE ALL ON FUNCTION gridex_registry_import.utilts_request_application_v1(text) FROM PUBLIC,anon,authenticated,service_role;
      REVOKE ALL ON FUNCTION gridex_ediel_readiness.grid_owner_utilts_tls_v1(ediel_route_profiles,communication_routes)
        FROM PUBLIC,anon,authenticated,service_role;
    `)
    await db.exec(sql(migration))
  }
  async function production(variant:'V'|'VH') {
    const row = await delegatedDgi(variant)
    await install()
    await db.exec(`
      UPDATE communication_routes SET route_scope='meter_values',route_type='ediel_partner',target_system='production_ediel',
        market_party_role='grid_owner',counterparty_ediel_id='54321',target_email='grid@example.invalid';
      UPDATE ediel_route_profiles SET environment_type='production',sender_ediel_id='12345',default_test_flag=0,is_test_route=false,
        direction='outbound',message_standard='edifact',payload_format='edifact',message_family='UTILTS',transport_type='smtp',
        message_code='E73',business_code='E73',application_reference='${row.application_reference}',smtp_to=receiver_email,
        security_policy_status='approved',tls_required=true,transport_security_mode='unencrypted',encryption_mode='none',
        signing_mode='none',certificate_required=false,receiver_certificate_id=NULL,certificate_id=NULL,allow_unencrypted_production=false;
      SET LOCAL ROLE service_role;
    `)
    return { ...row, test_flag: 0 }
  }

  it.each(['V','VH'] as const)('kräver TLS, rätt motpart och aktuell E73-behörighet vid varje försök med %s', async variant => {
    await db.exec('BEGIN')
    try {
      const row = await production(variant)
      if (variant === 'VH') await db.exec('UPDATE ediel_route_profiles SET application_reference=NULL')
      await insert('ediel_messages',row)
      const queue = () => db.query("UPDATE ediel_messages SET status='queued' WHERE message_code='E73' RETURNING id")
      expect((await queue()).rows).toEqual([{id:id(7)}])
      await assertQueuedGate('DGI')
      for (const change of [
        'UPDATE ediel_route_profiles SET tls_required=false',
        'UPDATE ediel_route_profiles SET tls_required=NULL',
        "UPDATE ediel_route_profiles SET encryption_mode='smime'",
        "UPDATE ediel_route_profiles SET application_reference='23-DDQ-E66-S'",
        "UPDATE ediel_route_profiles SET sender_ediel_id='22222'",
        "UPDATE tenant_actor_identifiers SET identifier_value='22222'",
        "INSERT INTO tenant_actor_identifiers SELECT * FROM tenant_actor_identifiers",
        "UPDATE tenant_actor_roles SET valid_to=now() WHERE role_code='energy_service_company'",
        "UPDATE tenant_counterparty_relations SET is_enabled=false",
        "UPDATE tenant_counterparty_relations SET svk_approved_on=NULL",
        "UPDATE tenant_counterparty_relations SET edi_agreement_reference=NULL",
        "INSERT INTO tenant_counterparty_relations SELECT * FROM tenant_counterparty_relations",
        "UPDATE platform_actor_identifiers SET is_verified=false WHERE identifier_value='22222'",
        `INSERT INTO platform_actor_identifiers(id,actor_id,identifier_type,identifier_value,is_verified,valid_from)
          VALUES ('${id(51)}','${id(31)}','ediel_id','22222',true,current_date)`,
        `INSERT INTO platform_actor_identifiers(id,actor_id,identifier_type,identifier_value,is_verified,valid_from)
          VALUES ('${id(52)}','${id(31)}','ediel_id','33333',true,current_date)`,
        "UPDATE ediel_route_profiles SET receiver_email='other@example.invalid'",
        `UPDATE ediel_route_profiles SET receiver_certificate_id='${id(28)}'`,
        `UPDATE ediel_route_profiles SET company_id='${id(44)}'`,
        'UPDATE ediel_route_profiles SET valid_to=now()',
        "UPDATE communication_routes SET target_email='other@example.invalid'",
        `UPDATE communication_routes SET grid_owner_id='${id(44)}'`,
        "UPDATE communication_routes SET market_party_role='supplier'",
        "UPDATE tenant_counterparty_relations SET mandate_roles=ARRAY['electricity_supplier']",
        "UPDATE tenant_bilateral_agreements SET terms=jsonb_set(terms,'{queryRight}','false')",
        "UPDATE tenant_bilateral_agreements SET terms=jsonb_set(terms,'{receiveRight}','false')",
        "UPDATE tenant_bilateral_agreements SET terms=terms-'seriesId'",
        'UPDATE tenant_bilateral_agreements SET valid_to=now()',
        'UPDATE ediel_data_access_grants SET revoked_at=now()',
        'UPDATE decisions SET allowed=false',
        'UPDATE decisions SET authorized=false',
        "UPDATE ediel_messages SET immutable_payload_hash=repeat('b',64) WHERE message_code='Z13'",
        "UPDATE decisions SET proof=proof-'sourcePayloadHash'",
      ]) {
        await db.exec('RESET ROLE; SAVEPOINT mutation')
        await db.exec(change)
        await db.exec('SET LOCAL ROLE service_role')
        await expect(queue(), change).rejects.toThrow(denied)
        await db.exec('ROLLBACK TO SAVEPOINT mutation; RELEASE SAVEPOINT mutation; SET LOCAL ROLE service_role')
      }
      expect((await queue()).rows).toEqual([{id:id(7)}])
      await db.exec('UPDATE tenant_message_capabilities SET bilateral=false')
      await expect(queue()).rejects.toThrow(/utilts_e73_(agreement_required|bilateral_capability_invalid)/)
    } finally { await db.exec('ROLLBACK') }
  })

  it('nekar DGI-E66-S även med generisk produktionsprofil', async () => {
    await db.exec('BEGIN')
    try {
      const row = await production('V')
      await db.exec('UPDATE ediel_route_profiles SET application_reference=NULL')
      await expect(insert('ediel_messages',{ ...row, application_reference:'23-DGI-E66-S',
        raw_payload:row.raw_payload.replace('23-DGI-E66-T','23-DGI-E66-S') }))
        .rejects.toThrow('utilts_e73_application_reference_mismatch')
    } finally { await db.exec('ROLLBACK') }
  })
  it('binder egen sändning till bolagets eget id och stoppar vid nytt ombud', async () => {
    await db.exec('BEGIN')
    try {
      const row = await production('V')
      await db.exec('UPDATE tenant_counterparty_relations SET is_enabled=false')
      await insert('ediel_messages',{ ...row, sender_ediel_id:'12345', raw_payload:row.raw_payload.replace('22222:ZZ','12345:ZZ') })
      await db.exec("UPDATE ediel_messages SET status='queued' WHERE message_code='E73'")
      await db.exec('UPDATE tenant_counterparty_relations SET is_enabled=true')
      await expect(db.exec("UPDATE ediel_messages SET status='queued' WHERE message_code='E73'")).rejects.toThrow(denied)
    } finally { await db.exec('ROLLBACK') }
  })

  it('låter inte TLS ersätta ett saknat provcertifikat', () => trial(async row => {
    await install()
    await db.exec('SET LOCAL ROLE service_role')
    await insert('ediel_messages',row)
    await db.exec("UPDATE ediel_messages SET status='queued' WHERE message_code='E73'")
    await db.exec('UPDATE ediel_route_profiles SET receiver_certificate_id=NULL,tls_required=true')
    await expect(db.exec("UPDATE ediel_messages SET status='queued' WHERE message_code='E73'")).rejects.toThrow(denied)
  }))

  // Använd den verkliga kvittensfunktionen med en lokal, syntetisk attempts-rad.
  // Den tomma Z08-journalen finns bara för funktionens kontroll av dubbla kvittenser.
  async function record(row:Awaited<ReturnType<typeof delegatedDgi>>, mode:string) {
    await db.exec(`
      RESET ROLE;
      CREATE TABLE gridex_ediel_transport.attempts(id uuid,company_id uuid,environment text,message_id uuid,classification text,
        binding jsonb,provider_result jsonb,observed_at timestamptz,entered_at timestamptz);
      CREATE TABLE gridex_ediel_transport.same_file_requeues_v1(company_id uuid,message_id uuid,created_at timestamptz,
        may_have_left boolean,stopped_at timestamptz);
      CREATE SCHEMA gridex_outbound_dispatch;
      CREATE TABLE gridex_outbound_dispatch.attempts(id uuid,company_id uuid,environment text,message_id uuid,binding jsonb);
      CREATE TABLE gridex_outbound_dispatch.originals(company_id uuid,environment text,message_id uuid,payload_hash text,raw_payload text);
      CREATE TABLE gridex_outbound_dispatch.events(attempt_id uuid,company_id uuid,environment text,message_id uuid,kind text,
        facts jsonb,observed_at timestamptz);
    `)
    for (const name of ['confirmed_missing_at_v1','current_receipts_v1','accepted_source_projection_current_v1','accepted_source_basis_v1']) {
      const start = schema.indexOf('CREATE FUNCTION gridex_ediel_transport.' + name + '(')
      const end = schema.indexOf('$$;',start)
      if (start < 0 || end < 0) throw new Error('Missing receipt function ' + name)
      await db.exec(schema.slice(start,end+3).replace('CREATE FUNCTION','CREATE OR REPLACE FUNCTION'))
    }
    await db.exec('SET LOCAL ROLE service_role')
    await insert('ediel_messages',{ ...row, test_flag: 0, immutable_rendered_at: new Date().toISOString(),
      immutable_payload_hash: createHash('sha256').update(row.raw_payload).digest('hex') })
    await db.exec('RESET ROLE')
    await db.query(`INSERT INTO gridex_ediel_transport.attempts
      SELECT '${id(95)}',company_id,environment,id,'accepted',
        jsonb_build_object('originalHash',immutable_payload_hash,'to',receiver_email,'mimeMode',$1::text),
        jsonb_build_object('accepted',jsonb_build_array(receiver_email),'rejected','[]'::jsonb),now(),now()
      FROM ediel_messages WHERE message_code='E73'`,[mode])
    await db.exec(`SET LOCAL ROLE service_role;
      UPDATE ediel_messages SET status='sent',message_sent_at=now() WHERE message_code='E73';`)
  }
  it('tillåter inte att ett TLS-kvitto blir S/MIME efter byte av profil', async () => {
    await db.exec('BEGIN')
    try {
      await record(await production('V'),'ediel-singlepart-base64')
      await db.exec(`
        UPDATE ediel_messages SET was_smime_encrypted=false WHERE message_code='E73';
        UPDATE ediel_route_profiles SET receiver_certificate_id='${id(28)}',encryption_mode='smime';
      `)
      await expect(markEncrypted(28)).rejects.toThrow(denied)
    } finally { await db.exec('ROLLBACK') }
  })
  it('bevarar komplettering av ett äldre accepterat S/MIME-försök i rätt bolag', async () => {
    await db.exec('BEGIN')
    try {
      await record(await delegatedDgi('V'),'ediel-smime-enveloped')
      await install()
      await db.exec('SET LOCAL ROLE service_role')
      await markEncrypted(28)
      expect((await db.query("SELECT expected_receiver_certificate_id FROM ediel_messages WHERE message_code='E73'")).rows)
        .toEqual([{expected_receiver_certificate_id:id(28)}])
      await expect(markEncrypted(29)).rejects.toThrow(denied)
    } finally { await db.exec('ROLLBACK') }
  })
  // Ett direkt profilbyte utanför karantänsläppet ska inte kunna skriva om
  // ett redan observerat försök eller tillskriva det dagens certifikat.
  it.each([true,false])('bevarar tidigare S/MIME-kvitto efter profilbyte till TLS (sparat certifikat %s)', async saved => {
    await db.exec('BEGIN')
    try {
      const row = await delegatedDgi('V')
      await db.exec(`UPDATE ediel_route_profiles SET route_version=1,certificate_required=true,
        transport_security_mode='required_encrypted',encryption_mode='smime'`)
      await record(row,'ediel-smime-enveloped')
      if (saved) await markEncrypted(28)
      await install()
      await db.exec(`CREATE TABLE ediel_route_history(route_profile_id uuid,company_id uuid,route_version integer,
        snapshot jsonb,change_reason text,created_by uuid, UNIQUE(route_profile_id,route_version))`)
      await db.exec(part('20260930165148_ediel_monotonic_route_security_dependencies',
        'CREATE FUNCTION public.gridex_version_ediel_route_profile_v2()', 'EXECUTE FUNCTION public.gridex_version_ediel_route_profile_v2();'))
      await db.exec(`
        UPDATE ediel_route_profiles SET receiver_certificate_id=NULL,certificate_id=NULL,certificate_required=false,
          transport_security_mode='unencrypted',encryption_mode='none',tls_required=true;
        SET LOCAL ROLE service_role;
        UPDATE ediel_messages SET status='acknowledged' WHERE message_code='E73';
        SAVEPOINT held;
      `)
      await expect(markEncrypted(saved ? 29 : 28)).rejects.toThrow(denied)
      await db.exec('ROLLBACK TO SAVEPOINT held; RESET ROLE')
      const result = await db.query(`SELECT m.status, m.was_smime_encrypted, m.expected_receiver_certificate_id,
        p.receiver_certificate_id AS current_id, h.snapshot->>'receiver_certificate_id' AS historical_id,
        a.binding->>'mimeMode' AS original_mode, m.message_sent_at=a.observed_at AS same_time,
        gridex_ediel_transport.accepted_source_basis_v1(m)->>'attemptId' AS receipt
        FROM ediel_messages m JOIN ediel_route_profiles p ON p.company_id=m.company_id AND p.id=m.route_profile_id
        JOIN ediel_route_history h ON h.company_id=m.company_id AND h.route_profile_id=p.id AND h.route_version=1
        JOIN gridex_ediel_transport.attempts a ON a.message_id=m.id AND a.company_id=m.company_id AND a.environment=m.environment
        WHERE m.message_code='E73'`)
      expect(result.rows).toEqual([{ status:'acknowledged', was_smime_encrypted:saved ? true : null,
        expected_receiver_certificate_id:saved ? id(28) : null, current_id:null, historical_id:id(28),
        original_mode:'ediel-smime-enveloped', same_time:true, receipt:id(95) }])
    } finally { await db.exec('ROLLBACK') }
  })
  it('kräver rätt förbild och öppnar ingen ny rätt att anropa funktionerna', async () => {
    await db.exec('BEGIN')
    try {
      await install()
      const {rows} = await db.query(`SELECT role FROM unnest(ARRAY['anon','authenticated','service_role']) role
        WHERE has_function_privilege(role,'gridex_utilts_binding.dgi_e73_authorized_v1(public.ediel_messages,uuid)','EXECUTE')
           OR has_function_privilege(role,'gridex_utilts_binding.dgi_e73_guard_v1()','EXECUTE')`)
      expect(rows).toEqual([])
      await expect(db.exec(sql(migration))).rejects.toThrow('ediel_e73_tls_prerequisite_changed')
    } finally { await db.exec('ROLLBACK') }
  })
})

it.each([
  ['2026-09-30T21:59:59Z','2026-09-30','25-A-3'],
  ['2026-09-30T22:00:00Z','2026-10-01','25-A-5'],
  ['2026-10-14T22:00:00Z','2026-10-15','25-A-5'],
])('selects the outbound E73 guide at Stockholm instant %s even with a conflicting route default', async (instant,day,revision) => {
  const selector = vi.spyOn(versions,'selectRulebookVersion')
  vi.useFakeTimers({toFake:['Date']})
  try {
    vi.setSystemTime(new Date(instant))
    const {e73} = await wires('V','production')
    expect(selector).toHaveBeenCalledWith(expect.objectContaining({family:'UTILTS',code:'E73',referenceDate:day}))
    const index = selector.mock.calls.findIndex(([input]) => input.family==='UTILTS' && input.code==='E73')
    expect(selector.mock.results[index].value).toMatchObject({guideRevision:revision,selectedVersion:'E5SE5A'})
    expect(e73).toMatch(/UNH\+[^+']+\+UTILTS:D:02B:UN:E5SE5A'/)
  } finally {
    vi.useRealTimers()
    selector.mockRestore()
  }
})

it.each([
  ['23-DDQ-E66-T','E66','15','E02','E88::260'],
  ['23-DDQ-E66-S','E66','60','E02','E88::260'],
  ['23-DDQ-S02-S','S02','60','E04','Z01:SVK:260'],
] as const)('checks supplier DDQ %s from production-format builder through scope and queue', async (app,target,resolution,phase,reason) => {
  const draft = await buildUtiltsOutboundDraft({
    code:'E73',environment:'production',applicationReference:app,routeDefaultMessageVersion:'E2SE6A',
    senderEdielId:'22222',receiverEdielId:'54321',gridOwnerDataRequestId:id(1),
    externalReference:'E73'+id(1).replaceAll('-',''),transactionReference:msg.transaction_reference,
    payload:{
      requestedMessageCode:target,legalSenderEdielId:'12345',legalReceiverEdielId:'54321',
      meterPointId:point,gridAreaId:'TES',periodStart,periodEnd,siteType:'consumption',
      resolution,bilateralCapabilityVerified:true,bilateralCapabilityId:id(9),
    },
  })
  expect(draft.messageVersion).toBe('E5SE5A')
  const {segments:tokens,una} = tokenizeEdifact(draft.rawPayload!)
  const segments = tokens.map(segment=>segmentUntrimmedRaw(segment))
  expect(segmentComposite(tokens[0],7,una)).toEqual([app])
  expect(segments[1]).toMatch(/^UNH\+[^+]+\+UTILTS:D:02B:UN:E5SE5A$/)
  expect(segments.filter(segment=>/^(MKS|NAD|IDE|STS|RFF)\+/.test(segment))).toEqual([
    'MKS+23+'+phase+'::260','NAD+MS+12345:SVK:260','NAD+MR+54321:SVK:260','NAD+DDQ',
    'IDE+24+'+msg.transaction_reference,'STS+7++'+reason,'RFF+'+target,
  ])
  const row = {...msg,rule_pack_checksum:'pack',environment:draft.environment,sender_ediel_id:draft.senderEdielId,
    application_reference:draft.applicationReference,message_version:draft.messageVersion,
    raw_payload:draft.rawPayload,parsed_payload:draft.parsedPayload}
  await db.exec('BEGIN')
  try {
    await db.exec(`
      UPDATE tenant_message_capabilities SET environment='production';
      INSERT INTO tenant_actor_identifiers VALUES ('${id(2)}','production','${id(10)}','EdielId','12345',now(),null,true);
      INSERT INTO tenant_actor_roles VALUES
        ('${id(2)}','production','${id(10)}','electricity_supplier',now(),null),
        ('${id(2)}','production','${id(10)}','energy_service_company',now(),null);
    `)
    await insert('tenant_counterparty_relations',{...active,environment:'production',id:id(30),relation_type:'ediel_transport_agent',
      counterparty_actor_id:id(31),edi_agreement_reference:'signed',edi_agreement_signed_on:'2020-01-01',
      svk_approved_on:'2020-01-02',mandate_roles:['electricity_supplier']})
    await insert('platform_actor_identifiers',{id:id(32),actor_id:id(31),identifier_type:'EdielId',identifier_value:'22222',is_verified:true})
    const scope = () => db.query('SELECT gridex_ediel_readiness.source_scope(jsonb_populate_record(null::ediel_messages,$1::jsonb)) AS proof',
      [JSON.stringify(row)])
    expect((await scope()).rows).toMatchObject([{proof:{actorId:id(10),actorRole:'electricity_supplier',assignmentId:null,transportEdielId:'22222'}}])
    await db.exec('SET LOCAL ROLE service_role')
    await insert('ediel_messages',row)
    const result = await db.query("UPDATE ediel_messages SET status='queued' WHERE message_code='E73' RETURNING id,application_reference")
    expect(result.rows).toEqual([{id:id(7),application_reference:app}])
    await assertQueuedGate('DDQ')
    await db.exec("RESET ROLE; SAVEPOINT changed; UPDATE tenant_counterparty_relations SET mandate_roles=ARRAY['energy_service_company']")
    await expect(scope()).rejects.toThrow('ediel_scoped_capability_evidence_required')
    await db.exec('ROLLBACK TO SAVEPOINT changed')
    expect((await scope()).rows).toMatchObject([{proof:{actorRole:'electricity_supplier',assignmentId:null}}])
    await db.exec('UPDATE tenant_message_capabilities SET is_enabled=false; SET LOCAL ROLE service_role')
    await expect(db.exec("UPDATE ediel_messages SET status='queued' WHERE message_code='E73'")).rejects.toThrow('utilts_e73_bilateral_capability_invalid')
  } finally { await db.exec('ROLLBACK') }
})
