import type { PGlite } from '@electric-sql/pglite'
import { tableDdl } from './canonicalPgliteSchema'
import { incoming, routine } from './e66RequestSyncFixture'
import { recountEdifactUnt } from './recountEdifactUnt'

export const firstIde = 'GRIDEX2607E66001'
export const secondIde = 'GRIDEX2607E66002'
export const rejectedIde = 'GRIDEX2607E66003'
const secondValue = '81000000-0000-4000-8000-000000000008'
const owner = '91000000-0000-4000-8000-000000000009'
const z14 = '92000000-0000-4000-8000-000000000009'

// Two adjacent quarters and a separately rejected IDE. The negative
// transaction's existing disposition is input here, not a validation oracle.
export function mixedWire(raw: string, reverse: boolean) {
  const start = raw.indexOf('IDE+24+')
  const end = raw.indexOf('UNT+')
  const first = raw.slice(start,end)
  const second = first.replace(firstIde,secondIde)
    .replace('010000202607010015','010015202607010030')
    .replace('010020:203','010035:203').replace('010000:203','010015:203')
  const held = first.replace(firstIde,rejectedIde).replace('010020:203','010010:203')
  const parts = [first,second,held]
  return recountEdifactUnt(raw.slice(0,start).replace('?+0200:406','?+0100:406')
    + (reverse ? parts.reverse() : parts).join('') + raw.slice(end))
}

// PGlite uses the real grant selector and own-IDE storage check. The
// underlying assignment assessment, Z14 source witness, contractual and
// periodic-reason inputs and locks are finite test ports.
const grantInputs = `
  CREATE SCHEMA gridex_ediel_services;
  CREATE SCHEMA gridex_service_administration;
  CREATE SCHEMA gridex_ediel_source_rules;
  CREATE VIEW gridex_ediel_inbound_context.receipts AS
    SELECT id AS source_message_id,company_id,environment,ctx AS context,'ready'::text AS status FROM fixture_roles;
  CREATE FUNCTION gridex_ediel_services.lock_periodic_reason_graph_v1() RETURNS void LANGUAGE sql AS 'SELECT';
  CREATE SCHEMA gridex_utilts_issuer;
  CREATE FUNCTION gridex_utilts_issuer.require_first_effect_v1(uuid,uuid,text,text,jsonb) RETURNS void LANGUAGE sql AS 'SELECT';
  CREATE FUNCTION gridex_received_sources.require_utilts_transaction_before_issuer_v1(uuid,uuid,text,text,text,jsonb) RETURNS void
    LANGUAGE plpgsql AS $$BEGIN
      IF NOT EXISTS(SELECT FROM public.ediel_ack_transaction_results a WHERE
        (a.company_id,a.source_message_id,a.source_transaction_id,a.disposition,a.planned_response_type,to_jsonb(a.issue_codes))
         =($1,$2,$3,$4,$5,$6)) THEN RAISE EXCEPTION 'fixture_facet' USING ERRCODE='42501'; END IF;
    END $$;
  CREATE FUNCTION gridex_ediel_source_rules.require_v1(uuid,uuid) RETURNS void LANGUAGE sql AS 'SELECT';
  CREATE FUNCTION gridex_utilts_binding.validate_contract_v1(jsonb) RETURNS boolean LANGUAGE sql AS
    $$SELECT $1#>>'{metering,capability}'='write'$$;
  CREATE TABLE fixture_reasons(tx text,reason text,received text);
  INSERT INTO fixture_reasons SELECT transaction_id,'E23','E23' FROM gridex_utilts_binding.contracts;
  CREATE FUNCTION gridex_ediel_services.periodic_reason_series_v1(uuid,text,uuid) RETURNS jsonb
    LANGUAGE sql AS $$SELECT jsonb_build_object('status','judged','series',jsonb_agg(jsonb_build_object(
      'transactionId',tx,'holdReason',null,'reasonCode',reason,'receivedReasonCode',received))) FROM public.fixture_reasons$$;
  ${routine('gridex_ediel_services.require_own_periodic_reason_v1')}
  ${routine('gridex_ediel_services.require_periodic_reason_v1')}
  ${routine('gridex_ediel_services.require_periodic_outcome_v1')}
  ${routine('gridex_received_sources.require_utilts_transaction_v1')}
  ALTER TABLE metering_points ADD ediel_metering_point_id text, ADD meter_point_id text,
    ADD metering_point_id text, ADD customer_site_id uuid, ADD site_id uuid;
  UPDATE metering_points SET ediel_metering_point_id=normalized_metering_point_id;
  ALTER TABLE platform_actor_identifiers ADD is_verified boolean DEFAULT true;
  INSERT INTO platform_actor_identifiers(id,actor_id,identifier_type,identifier_value) VALUES
    ('${owner}','${owner}','EdielId','91100');
  INSERT INTO ediel_messages(id,company_id,environment,direction,message_family,message_code)
    SELECT '${z14}',company_id,'test','inbound','PRODAT','Z14' FROM grid_owner_data_requests;
  CREATE TABLE ediel_service_assignments AS SELECT company_id,id,company_id AS provider_actor_id,'${incoming}'::uuid AS actor_profile_id,
    'test'::text AS environment,'${owner}'::uuid AS dso_actor_id,customer_id,company_id AS beneficiary_company_id,
    'fixture'::text AS purpose,ARRAY['735999260731000007'] AS object_ids,ARRAY['8716867000030'] AS product_ids,
    ARRAY['fixture'] AS field_sets,'2026-06-30 23:00Z'::timestamptz AS data_start,'2026-06-30 23:30Z'::timestamptz AS data_end,
    '2020-01-01'::timestamptz AS valid_from,NULL::timestamptz AS valid_to,'V'::text AS mode,1 AS scope_basis_version
    FROM grid_owner_data_requests;
  CREATE TABLE ediel_data_access_grants AS SELECT company_id,id,id AS assignment_id,id AS permission_link_id,beneficiary_company_id,
    purpose,object_ids,product_ids,field_sets AS fields,data_start,data_end,valid_from,valid_to,'active'::text AS status,
    NULL::timestamptz AS revoked_at FROM ediel_service_assignments;
  CREATE TABLE ediel_assignment_permission_links AS SELECT company_id,id,id AS assignment_id,id AS permission_id FROM grid_owner_data_requests;
  CREATE TABLE metering_permissions AS SELECT company_id,id,customer_id,'active'::text AS status,
    '${z14}'::uuid AS inbound_z14_message_id,NULL::uuid AS source_z14_message_id FROM grid_owner_data_requests;
  CREATE TABLE metering_permission_sites AS SELECT company_id,id AS metering_permission_id,customer_id,
    object_ids[1] AS facility_id,'approved'::text AS status,data_start AS start_at,data_end AS end_at,
    jsonb_build_object('source','inbound_prodat_z14','edielMessageId','${z14}','mode','S17','product',product_ids[1]) AS metadata
    FROM ediel_service_assignments;
  CREATE TABLE ediel_service_evidence(id uuid,company_id uuid,assignment_id uuid,status text,approved_assignment_version int,
    valid_from timestamptz,valid_to timestamptz,approved_at timestamptz);
  CREATE FUNCTION gridex_ediel_services.evidence_receipt_row_v1(ediel_service_evidence) RETURNS jsonb LANGUAGE sql AS 'SELECT to_jsonb($1)';
  CREATE FUNCTION ediel_service_assignment_assessment_v1(uuid,uuid) RETURNS jsonb LANGUAGE sql AS
    $$SELECT '{"status":"authorized"}'::jsonb$$;
  CREATE FUNCTION gridex_service_administration.permission_matches_assignment_v1(ediel_service_assignments,metering_permissions)
    RETURNS boolean LANGUAGE sql AS 'SELECT true';
  CREATE FUNCTION ediel_permission_source_is_current_v1(uuid,uuid,uuid) RETURNS boolean LANGUAGE sql AS 'SELECT true';
  -- 25.21: a permission for energy sharing (S19) is asked when no ordinary grant applies. The real reads run here on real,
  -- empty tables, so a missing or wrong grant must still be refused.
  ${['ediel_energy_sharing_s_relations', 'ediel_energy_sharing_s_requests', 'ediel_energy_sharing_s_activations', 'energy_sharing_cases', 'energy_sharing_case_points'].map((table) => tableDdl('public.' + table)).join('\n')}
  ${['public.gridex_normalize_metering_point_id', 'public.gridex_ediel_smode_now_v1', 'public.gridex_ediel_smode_effective_v1', 'public.gridex_ediel_smode_minute_v1', 'public.gridex_ediel_smode_case_points_v1',
    'gridex_ediel_services.sharing_value_scope_v1', 'gridex_ediel_services.sharing_grant_set_v1'].map((name) => routine(name)).join('\n')}
  ${routine('gridex_ediel_ack_replay.current_service_grant_set_v2')}
  ${routine('gridex_utilts_binding.esco_local_time_v1')}
  DROP FUNCTION gridex_utilts_binding.require_current_esco_storage_v1(uuid,text,uuid,jsonb);
  ${routine('gridex_utilts_binding.require_current_esco_storage_v1')}
`

// Narrow projection of already-qualified, normalized effects. Synthetic
// owner and acceptance witnesses, not a second normalization producer.
export async function installMixed(db:PGlite, actor:string, reverse:boolean) {
  const members=[firstIde,secondIde,rejectedIde]
  if (reverse) members.reverse()
  await db.exec(`
    CREATE SCHEMA gridex_ediel_transport;
    CREATE SCHEMA gridex_e66_metering_stage;
    CREATE FUNCTION gridex_ediel_transport.accepted_source_basis_v1(ediel_messages) RETURNS jsonb LANGUAGE sql AS
      $$SELECT jsonb_build_object('attemptId',($1).id,'lane','generic_journal')$$;
    ALTER TABLE grid_owner_data_requests ADD grid_owner_id uuid DEFAULT '${owner}';
    ALTER TABLE ediel_messages ADD sender_ediel_id text, ADD receiver_ediel_id text;
    UPDATE ediel_messages SET sender_ediel_id='11111',receiver_ediel_id='22222' WHERE direction='outbound';
    UPDATE ediel_messages SET sender_ediel_id='22222',receiver_ediel_id='11111',grid_owner_data_request_id=NULL,
      outbound_request_id=NULL WHERE direction='inbound';
    CREATE TABLE gridex_e66_intake.work AS SELECT id AS source_id,company_id,environment,immutable_payload_hash AS payload_sha256,
      'mixed_qualified'::text AS phase,id AS mailbox_id,NULL::uuid AS lease_token FROM ediel_messages WHERE direction='inbound';
    CREATE TABLE gridex_utilts_binding.receipts AS SELECT source_id AS source_message_id,company_id,environment,
      payload_sha256 AS raw_hash,'E66'::text AS message_code,'${JSON.stringify(members)}'::jsonb AS membership FROM gridex_e66_intake.work;
    CREATE TABLE gridex_received_sources.validation_assessments(previous_assessment_id uuid);
    CREATE TABLE gridex_e66_intake.mixed_qualification_receipts AS SELECT source_id,source_id AS assessment_id,
      '${actor}'::uuid AS actor_id,payload_sha256 AS command_hash FROM gridex_e66_intake.work;

    ALTER TABLE metering_values ADD source_system text DEFAULT 'ediel_utilts',ADD reading_type text DEFAULT 'consumption',
      ADD direction text DEFAULT 'consumption';
    UPDATE metering_values SET source_request_id=NULL,period_start='2026-06-30 23:00Z',period_end='2026-06-30 23:15Z';
    INSERT INTO metering_values SELECT '${secondValue}',company_id,NULL,metering_point_id,customer_id,true,'current',
      source_ediel_message_id,period_end,'2026-06-30 23:30Z' FROM metering_values;
    ALTER TABLE normalized_metering_values ADD source_message_id uuid DEFAULT '${incoming}';
    INSERT INTO normalized_metering_values SELECT id,company_id,id,'current' FROM metering_values WHERE id='${secondValue}';
    ALTER TABLE metering_value_sources ADD source_line_reference text DEFAULT '1';
    INSERT INTO metering_value_sources SELECT id,company_id,id,source_ediel_message_id,id,'${secondIde}','ediel_utilts'
      FROM metering_values WHERE id='${secondValue}';
    UPDATE meter_reading_series SET period_start='2026-06-30 23:00Z',period_end='2026-06-30 23:15Z';
    INSERT INTO meter_reading_series SELECT id,company_id,source_ediel_message_id,true,'actual','8716867000030',
      '735999260731000007',period_start,period_end FROM metering_values WHERE id='${secondValue}';
    INSERT INTO ediel_ack_transaction_results SELECT company_id,'test',source_ediel_message_id,'${secondIde}',id,
      'accepted','persisted','positive_aperak',NULL FROM metering_values WHERE id='${secondValue}';
    INSERT INTO ediel_ack_transaction_results SELECT company_id,'test',source_id,'${rejectedIde}',NULL,
      'processability_rejected','not_applicable','utilts_err',NULL,ARRAY['UTILTS_E66_DELIVERY_END_AFTER_REGISTRATION']
      FROM gridex_e66_intake.work;
    DELETE FROM gridex_utilts_binding.contracts;
    INSERT INTO gridex_utilts_binding.contracts
      SELECT v.company_id,'test',v.source_ediel_message_id,v.id,l.source_transaction_reference,'',jsonb_build_object(
        'companyId',v.company_id,'transactionId',l.source_transaction_reference,'environment','test','messageCode','E66','seriesKind','actual',
        'metering',jsonb_build_object('capability','write','meteringPointId',v.metering_point_id,'customerId',v.customer_id,
          'gridOwnerId','${owner}','sourceRequestId',NULL),
        'billing',jsonb_build_object('capability','skip','reason','billing_not_applicable','sourceRequestId',NULL),
        'interpretation',jsonb_build_object('timezoneRaw','+0100','localPeriodStart',v.period_start AT TIME ZONE interval '+01:00',
          'localPeriodEnd',v.period_end AT TIME ZONE interval '+01:00'),
        'observations',jsonb_build_array(jsonb_build_object('sourceLineReference','1','externalPoint','735999260731000007',
          'productCode','8716867000030','periodStart',v.period_start,'periodEnd',v.period_end)))
      FROM metering_values v JOIN metering_value_sources l ON l.metering_value_id=v.id;
    UPDATE gridex_utilts_binding.contracts SET contract_hash=encode(sha256(convert_to(contract::text,'UTF8')),'hex');
    CREATE TABLE gridex_e66_intake.mixed_accepted_transactions AS SELECT c.source_message_id AS source_id,c.transaction_id,
      array_position(ARRAY['${members.join("','")}'],transaction_id)-1 AS transaction_index,c.series_id,c.contract_hash
      FROM gridex_utilts_binding.contracts c;
    CREATE TABLE gridex_e66_metering_stage.mixed_normalization_receipts AS SELECT source_id,transaction_id,contract_hash,
      '${actor}'::uuid AS actor_id,jsonb_build_array(jsonb_build_object('ordinal',0,'meteringId',series_id,'normalizedId',series_id)) AS ordered_effects
      FROM gridex_e66_intake.mixed_accepted_transactions;
    CREATE FUNCTION gridex_e66_intake.mixed_e73_value_fingerprint_v1(metering_values) RETURNS bytea LANGUAGE sql AS
      $$SELECT sha256(convert_to(to_jsonb($1)::text,'UTF8'))$$;
    CREATE FUNCTION gridex_e66_intake.mixed_e73_normalized_fingerprint_v1(normalized_metering_values) RETURNS bytea LANGUAGE sql AS
      $$SELECT sha256(convert_to(to_jsonb($1)::text,'UTF8'))$$;
    ALTER TABLE gridex_utilts_binding.metering_application_receipts ADD value_hash bytea,ADD normalized_hash bytea;
    DELETE FROM gridex_utilts_binding.metering_application_receipts;
    INSERT INTO gridex_utilts_binding.metering_application_receipts SELECT v.company_id,'test',v.source_ediel_message_id,
      v.id,c.transaction_id,v.id,n.id,decode(c.contract_hash,'hex'),0,gridex_e66_intake.mixed_e73_value_fingerprint_v1(v),
      gridex_e66_intake.mixed_e73_normalized_fingerprint_v1(n)
      FROM metering_values v JOIN normalized_metering_values n ON n.id=v.id
      JOIN gridex_utilts_binding.contracts c ON c.series_id=v.id;
    ${grantInputs}
    CREATE TABLE gridex_e66_intake.matched_request_basis(source_id uuid);
    CREATE TABLE gridex_e66_intake.mixed_e73_request_basis(source_id uuid,transaction_id text,company_id uuid,environment text,
      actor_id uuid,request_id uuid,sent_source_id uuid,evidence jsonb,evidence_sha256 text,PRIMARY KEY(source_id,transaction_id));
    CREATE OR REPLACE FUNCTION gridex_e66_intake.request_upgrade_state_v1(uuid) RETURNS text LANGUAGE sql
      AS $$SELECT 'hold_qualification_unverified'::text$$;
    CREATE FUNCTION gridex_e66_intake.require_dispatch_scope(uuid,text,uuid,uuid) RETURNS void LANGUAGE sql AS 'SELECT';
    CREATE FUNCTION gridex_e66_intake.read_mixed_ack_evidence_v1(uuid,text,uuid)
      RETURNS TABLE(transaction_id text,transaction_index int,response_type text,evidence_status text) LANGUAGE sql AS
      $$SELECT transaction_id,transaction_index,'positive_aperak','awaiting_child_readiness'
        FROM gridex_e66_intake.mixed_accepted_transactions WHERE source_id=$3$$;
    ${routine('gridex_e66_intake.current_mixed_e73_application_v1')}
    ${routine('gridex_e66_intake.read_mixed_e73_coverage_v1')}
    ${routine('gridex_e66_intake.read_mixed_e73_ide_readiness_v1')}
    ${routine('gridex_e66_intake.seal_mixed_e73_request_basis_v1')}
    CREATE FUNCTION fixture_mixed(op text,tx text) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER AS $$
    DECLARE w gridex_e66_intake.work; a uuid:='${actor}';
    BEGIN
      SELECT * INTO STRICT w FROM gridex_e66_intake.work;
      CASE op
        WHEN 'seal' THEN RETURN gridex_e66_intake.seal_mixed_e73_request_basis_v1(w.company_id,w.environment,w.mailbox_id,w.source_id,a,tx);
        WHEN 'coverage' THEN RETURN gridex_e66_intake.read_mixed_e73_coverage_v1(w.company_id,w.environment,(SELECT id FROM grid_owner_data_requests),a);
        WHEN 'ready' THEN RETURN gridex_e66_intake.read_mixed_e73_ide_readiness_v1(w.company_id,w.environment,w.source_id,a,tx);
        WHEN 'read' THEN RETURN gridex_e66_intake.read_mixed_e73_evidence_v1(w.company_id,w.environment,w.source_id,a,tx);
      END CASE;
    END $$;
  `)
}

export async function mixedResult(db:PGlite, op:'seal'|'coverage'|'ready'|'read', tx=firstIde) {
  await db.exec('SAVEPOINT run_mixed; SET LOCAL ROLE service_role')
  try {
    const {rows}=await db.query<{result:unknown}>('SELECT fixture_mixed($1,$2) AS result',[op,tx])
    await db.exec('RESET ROLE; RELEASE SAVEPOINT run_mixed')
    return rows[0].result
  } catch (e) {
    await db.exec('ROLLBACK TO SAVEPOINT run_mixed; RELEASE SAVEPOINT run_mixed')
    throw e
  }
}
