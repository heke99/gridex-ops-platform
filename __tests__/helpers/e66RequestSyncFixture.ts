import { readFileSync } from 'node:fs'
import type { PGlite } from '@electric-sql/pglite'

// The frozen schema includes the later historical-only amendment to the
// request writer. Exercise the real writer, history, matcher and retry logic.
// Storage locks, authority stores, receipt time and qualified coverage are
// finite local ports. In particular this is not a native concurrency proof.
const schema = readFileSync('supabase/schema.sql', 'utf8')
const predecessors = readFileSync('__tests__/helpers/e66EvidencePredecessors.sql', 'utf8')
export function routine(name: string) {
  const header = 'CREATE FUNCTION ' + name + '('
  const source = predecessors.includes(header) ? predecessors : schema
  const start = source.indexOf(header)
  const delimiter = source.slice(start).match(/AS (\$[_]?\$)/)?.[1]
  if (!delimiter) throw Error('Missing fixture delimiter ' + name)
  const end = source.indexOf(delimiter+';',start)
  if (start < 0 || end < 0) throw Error('Missing fixture routine ' + name)
  return source.slice(start, end + delimiter.length + 1)
}
export const incoming = '60000000-0000-4000-8000-000000000006'
export const otherSource = '60000000-0000-4000-8000-000000000099'
const customer = '70000000-0000-4000-8000-000000000007'
const value = '80000000-0000-4000-8000-000000000008'
const tx = 'GRIDEX2607E66001'
export const syncWriter = 'public.gridex_sync_current_e66_request_v1'
export const requestPatch = { edielMessageId: incoming, ingestedMeterValueId:value, ingestedMeterValueIds:[value] }

export async function installSync(db: PGlite, actor: string, company: string) {
  await db.exec(`
    CREATE SCHEMA gridex_e66_intake;
    CREATE SCHEMA gridex_ediel_ack_replay;
    CREATE SCHEMA gridex_ediel_inbound_context;
    CREATE SCHEMA gridex_ediel_technical_ack;
    CREATE SCHEMA gridex_e66_request_retry;
    CREATE SCHEMA gridex_ediel_inbound_receptions;
    CREATE TABLE gridex_ediel_inbound_receptions.receptions(id uuid,company_id uuid,source_message_id uuid,parse_result_id uuid);
    CREATE TABLE inbound_ediel_parse_results(id uuid);
    ALTER TABLE grid_owner_data_requests ADD site_id uuid, ADD status text DEFAULT 'sent', ADD external_reference text DEFAULT 'REQ',
      ADD response_payload jsonb, ADD received_at timestamptz, ADD last_partner_response_at timestamptz, ADD failure_reason text, ADD updated_by uuid;
    ALTER TABLE ediel_messages ADD site_id uuid, ADD outbound_request_id uuid, ADD external_reference text, ADD transaction_reference text,
      ADD application_reference text, ADD message_received_at timestamptz, ADD parsed_payload jsonb DEFAULT '{}';
    CREATE TABLE outbound_requests(id uuid,company_id uuid,source_type text,source_id uuid,request_type text,customer_id uuid,site_id uuid,
      metering_point_id uuid,status text,payload jsonb,created_at timestamptz,failure_reason text,response_payload jsonb,
      acknowledged_at timestamptz,updated_by uuid,external_reference text,channel_type text,communication_route_id uuid);
    CREATE TABLE outbound_dispatch_events(company_id uuid,outbound_request_id uuid,event_type text,event_status text,message text,payload jsonb,created_by uuid);
    CREATE TABLE billing_underlays(id uuid,company_id uuid,source_request_id uuid,customer_id uuid,metering_point_id uuid,source_system text,payload jsonb);
    CREATE TABLE metering_values(id uuid,company_id uuid,source_request_id uuid,metering_point_id uuid,customer_id uuid,
      is_current boolean,revision_status text,source_ediel_message_id uuid,period_start timestamptz,period_end timestamptz);
    CREATE TABLE normalized_metering_values(id uuid,company_id uuid,source_metering_value_id uuid,revision_status text);
    CREATE TABLE metering_value_sources(id uuid,company_id uuid,metering_value_id uuid,source_ediel_message_id uuid,
      normalized_metering_value_id uuid,source_transaction_reference text,source_type text);
    CREATE TABLE gridex_utilts_binding.metering_application_receipts(company_id uuid,environment text,source_message_id uuid,
      value_id uuid,transaction_id text,source_link_id uuid,normalized_id uuid,contract_hash bytea,observation_ordinal integer);
    CREATE TABLE ediel_ack_transaction_results(company_id uuid,environment text,source_message_id uuid,source_transaction_id text,
      persisted_series_id uuid,disposition text,persistence_status text,planned_response_type text,final_response_type text);
    CREATE TABLE meter_reading_series(id uuid,company_id uuid,source_ediel_message_id uuid,is_current boolean);
    CREATE TABLE gridex_utilts_binding.contracts(company_id uuid,environment text,source_message_id uuid,series_id uuid,transaction_id text,
      contract_hash text,contract jsonb);
    CREATE FUNCTION gridex_utilts_binding.lock_storage_graph_v1() RETURNS void LANGUAGE sql AS 'SELECT';
    CREATE FUNCTION gridex_utilts_binding.require_execution_actor_v1(uuid,uuid) RETURNS void LANGUAGE sql AS 'SELECT';
    CREATE FUNCTION gridex_e66_intake.request_upgrade_state_v1(uuid) RETURNS text LANGUAGE sql AS $$SELECT 'outside'::text$$;
    CREATE FUNCTION gridex_e66_intake.is_historical_completion_v1(uuid) RETURNS boolean LANGUAGE sql AS 'SELECT false';
    CREATE OR REPLACE FUNCTION gridex_actor_has_company_permission(uuid,uuid,text) RETURNS boolean LANGUAGE sql AS
      $$SELECT $1='${actor}' AND $2='${company}' AND $3 IN ('metering.write','communication.send')$$;
    CREATE TABLE fixture_roles(id uuid,company_id uuid,environment text,ctx jsonb);
    CREATE TABLE tenant_ediel_profiles(id uuid,company_id uuid,environment text,market text,is_enabled boolean,
      valid_from timestamptz,valid_to timestamptz);
    CREATE TABLE tenant_actor_roles(company_id uuid,environment text,role_code text,actor_id uuid,valid_from timestamptz,valid_to timestamptz);
    CREATE TABLE tenant_actor_identifiers(id uuid,company_id uuid,actor_id uuid,environment text,identifier_type text,
      identifier_value text,valid_from timestamptz,valid_to timestamptz);
    CREATE TABLE tenant_counterparty_relations(id uuid,company_id uuid,environment text,relation_type text,is_enabled boolean,
      valid_from timestamptz,valid_to timestamptz,counterparty_actor_id uuid);
    CREATE TABLE platform_actor_identifiers(id uuid,actor_id uuid,identifier_type text,identifier_value text,valid_from date,valid_to date);
    CREATE FUNCTION gridex_ediel_inbound_context.require_v1(uuid,uuid) RETURNS jsonb LANGUAGE sql AS
      $$SELECT ctx FROM public.fixture_roles WHERE company_id=$1 AND environment='test' AND id=$2$$;
    ${routine('gridex_ediel_technical_ack.require_current_endpoint_v1')}
    ${routine('gridex_ediel_ack_replay.require_current_source_role_v2')}
    ALTER TABLE public.meter_reading_series ADD series_kind text DEFAULT 'actual', ADD product_id text DEFAULT '8716867000030',
      ADD external_metering_point_id text DEFAULT '735999260731000007', ADD period_start timestamptz DEFAULT '2026-06-30 22:00Z',
      ADD period_end timestamptz DEFAULT '2026-06-30 22:15Z';
    ALTER TABLE public.ediel_ack_transaction_results ADD issue_codes text[] DEFAULT '{}';
    CREATE TABLE fixture_grants(company_id uuid,environment text,source_id uuid,tx text,allowed boolean);
    CREATE FUNCTION gridex_utilts_binding.stored_contract_v1(uuid,uuid,text) RETURNS jsonb LANGUAGE sql AS
      $$SELECT contract FROM gridex_utilts_binding.contracts WHERE company_id=$1 AND source_message_id=$2 AND transaction_id=$3$$;
    CREATE FUNCTION gridex_utilts_binding.require_current_esco_storage_v1(uuid,text,uuid,jsonb) RETURNS void LANGUAGE plpgsql AS $$
      BEGIN
        IF jsonb_array_length($4) IS DISTINCT FROM 1 OR $4#>>'{0,disposition}' IS DISTINCT FROM 'accepted'
          OR $4#>>'{0,consumptionContract,metering,capability}' IS DISTINCT FROM 'write'
          OR $4#>>'{0,externalMeteringPointId}' IS DISTINCT FROM '735999260731000007'
          OR NOT EXISTS(SELECT FROM public.fixture_grants WHERE company_id=$1 AND environment=$2 AND source_id=$3
            AND tx=$4#>>'{0,transactionId}' AND allowed)
        THEN RAISE EXCEPTION 'fixture_grant_unavailable' USING ERRCODE='42501'; END IF;
      END $$;
    CREATE FUNCTION gridex_read_ediel_inbound_receipt_clock_v1(uuid,uuid) RETURNS jsonb LANGUAGE sql AS
      $$SELECT jsonb_build_object('source','imap_internal_date','receivedAt',message_received_at)
        FROM public.ediel_messages WHERE company_id=$1 AND id=$2$$;
    CREATE FUNCTION gridex_utilts_binding.e66_protected_request_coverage_v1(uuid,uuid,text,tstzrange)
      RETURNS tstzmultirange LANGUAGE sql AS $$
       SELECT coalesce(range_agg(tstzrange(v.period_start,v.period_end,'[)') * $4),'{}'::tstzmultirange)
       FROM public.metering_values v JOIN public.ediel_messages m ON m.id=v.source_ediel_message_id AND m.company_id=v.company_id
       WHERE v.company_id=$1 AND v.source_request_id=$2 AND m.environment=$3 AND v.is_current$$;
    CREATE TABLE gridex_e66_request_retry.commands(source_id uuid,reception_id uuid,company_id uuid,request_id uuid,actor_id uuid,
      environment text,mailbox_id uuid,meter_ids uuid[],response_patch jsonb,response_digest bytea,attempts integer DEFAULT 0,
      last_attempt_at timestamptz,outcome jsonb);
    CREATE TABLE gridex_e66_request_retry.terminal_handoffs(source_id uuid);
    CREATE FUNCTION gridex_e66_request_retry.bound_reception(uuid,text,uuid,uuid,uuid) RETURNS uuid LANGUAGE sql AS
      $$SELECT reception_id FROM gridex_e66_request_retry.commands WHERE company_id=$1 AND source_id=$4$$;
    ${routine('public.gridex_match_e66_to_sent_e73_reference_v1')}
    ${routine('public.gridex_read_e66_request_response_history_v1')}
    ${routine(syncWriter)}
    REVOKE ALL ON FUNCTION ${syncWriter}(uuid,uuid,uuid,uuid,uuid[],jsonb) FROM PUBLIC,anon,authenticated;
    GRANT EXECUTE ON FUNCTION ${syncWriter}(uuid,uuid,uuid,uuid,uuid[],jsonb) TO service_role;
    ${routine('gridex_e66_request_retry.attempt')}
    CREATE FUNCTION fixture_retry() RETURNS jsonb LANGUAGE sql SECURITY DEFINER AS
      $$SELECT gridex_e66_request_retry.attempt(c,true) FROM gridex_e66_request_retry.commands c$$;
  `)
}

export async function seedReply(db: PGlite, raw: string, role: string, actor: string) {
  await db.exec(`
    UPDATE grid_owner_data_requests SET customer_id='${customer}';
    UPDATE metering_points SET customer_id='${customer}';
    UPDATE ediel_messages SET customer_id='${customer}', transaction_reference='REF', external_reference='REQ',
      message_sent_at='2026-06-01',outbound_request_id=id;
    INSERT INTO outbound_requests(id,company_id,source_type,source_id,request_type,customer_id,metering_point_id,status,payload,external_reference)
      SELECT id,company_id,'grid_owner_data_request',grid_owner_data_request_id,'meter_values',customer_id,metering_point_id,
        'sent',jsonb_build_object('environment',environment),'REQ' FROM public.ediel_messages;
  `)
  await db.query(`INSERT INTO ediel_messages(id,company_id,grid_owner_data_request_id,metering_point_id,customer_id,environment,
    direction,message_family,message_standard,message_code,status,raw_payload,immutable_payload_hash,application_reference,
    message_received_at,outbound_request_id)
    SELECT '${incoming}',company_id,grid_owner_data_request_id,metering_point_id,customer_id,environment,'inbound','UTILTS','edifact',
      'E66','received',$1,encode(sha256(convert_to($1,'UTF8')),'hex'),$2,'2026-10-21',id FROM public.ediel_messages`,[raw,'23-'+role+'-E66-T'])
  await db.exec(`
    INSERT INTO fixture_roles SELECT id,company_id,environment,jsonb_build_object('companyId',company_id,'environment',environment,
      'legalEdielId','21660','applicationReference',application_reference,'actorRole','${role==='DDQ'?'electricity_supplier':'energy_service_company'}')
      FROM public.ediel_messages WHERE id='${incoming}';
    UPDATE fixture_roles SET ctx=ctx||jsonb_build_object('basisKind','observed_source_persistence','family','UTILTS','code','E66',
      'legalActorId',company_id,'transportActorId','${customer}','transportEdielId','11111',
      'facts',jsonb_build_object('profile',jsonb_build_object('id',id)),
      'canonicalProjection',jsonb_build_object('applicationReferences',jsonb_build_array(ctx->>'applicationReference'),
        'receiverRoles',jsonb_build_array(ctx->>'actorRole')));
    INSERT INTO tenant_ediel_profiles SELECT id,company_id,environment,'electricity',true,'2020-01-01',null FROM fixture_roles;
    INSERT INTO tenant_actor_roles SELECT company_id,environment,ctx->>'actorRole',company_id,'2020-01-01',null FROM fixture_roles;
    INSERT INTO tenant_counterparty_relations SELECT id,company_id,environment,'ediel_transport_agent',true,'2020-01-01',null,'${customer}' FROM fixture_roles;
    INSERT INTO platform_actor_identifiers VALUES ('${incoming}','${customer}','EdielId','11111',null,null);
    INSERT INTO fixture_grants SELECT company_id,environment,id,'${tx}',true FROM fixture_roles;
    INSERT INTO metering_values SELECT '${value}',company_id,id,metering_point_id,customer_id,true,'current','${incoming}',
      '2026-06-30 23:00Z','2026-07-31 23:00Z' FROM grid_owner_data_requests;
    INSERT INTO normalized_metering_values SELECT id,company_id,id,'current' FROM public.metering_values;
    INSERT INTO metering_value_sources SELECT id,company_id,id,source_ediel_message_id,id,'${tx}','ediel_utilts' FROM public.metering_values;
    INSERT INTO gridex_utilts_binding.metering_application_receipts SELECT company_id,'test',source_ediel_message_id,id,'${tx}',id,id,
      decode('ab','hex'),0 FROM public.metering_values;
    INSERT INTO ediel_ack_transaction_results SELECT company_id,'test',source_ediel_message_id,'${tx}',id,'accepted','persisted',
      'positive_aperak',null FROM public.metering_values;
    INSERT INTO meter_reading_series SELECT id,company_id,source_ediel_message_id,true FROM public.metering_values;
    INSERT INTO gridex_utilts_binding.contracts SELECT company_id,'test',source_ediel_message_id,id,'${tx}','ab',
      jsonb_build_object('metering',jsonb_build_object('capability','write','sourceRequestId',source_request_id,
        'customerId',customer_id,'meteringPointId',metering_point_id),'observations',jsonb_build_array(1)) FROM public.metering_values;
    INSERT INTO gridex_e66_request_retry.commands(source_id,reception_id,company_id,request_id,actor_id,environment,meter_ids,response_patch,response_digest)
      SELECT source_ediel_message_id,id,company_id,source_request_id,'${actor}','test',ARRAY[id],'${JSON.stringify(requestPatch)}',
        sha256(convert_to(('${JSON.stringify(requestPatch)}'::jsonb||'{"parsedPayload":{}}'::jsonb)::text,'UTF8')) FROM public.metering_values;
  `)
}

export async function runSync(db: PGlite, actor:string, company:string, request:string, retry=false) {
  await db.exec('SAVEPOINT run_sync; SET LOCAL ROLE service_role')
  try {
    const {rows} = retry
      ? await db.query<{result:unknown}>('SELECT fixture_retry() AS result')
      : await db.query<{result:unknown}>(`SELECT ${syncWriter}($1,$2,$3,$4,$5,$6) AS result`,[company,request,actor,incoming,[value],requestPatch])
    await db.exec('RESET ROLE; RELEASE SAVEPOINT run_sync')
    return rows[0].result
  } catch (e) {
    await db.exec('ROLLBACK TO SAVEPOINT run_sync; RELEASE SAVEPOINT run_sync')
    throw e
  }
}
