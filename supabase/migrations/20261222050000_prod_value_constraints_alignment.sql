-- Produktionens värdespärrar, i samma slutform i produktion, staging och main.
--
-- Produktionen har CHECK-villkor med värdelistor som main och staging saknar. Mains kod
-- skriver värden utanför listorna, så skrivningarna stoppas bara i produktionen och CI ser
-- det inte. Den här migreringen
--   1. inför samma 73 värdelistor överallt. Listan är produktionens, utökad med exakt de
--      värden som mains kod och SQL-funktioner skriver. Ingen spärr tas bort. Några listor
--      finns redan i main men saknar värden som mains egen kod skriver (till exempel
--      manual_email_outbox.delivery_status); de får samma behandling. För
--      customer_info_requests.status och customer_lifecycle_decisions.decision_type behålls
--      produktionens fullständiga lista i stället för mains kortare (20261221400200),
--   2. rättar flerkolumnsspärrar, unika index och triggerfunktioner som bara finns i
--      produktionen och som bevisligen stoppar mains skrivvägar (no-op där de saknas),
--   3. rättar SQL-läsare som inte känner igen kvittensstatus 'accepted' och 'rejected'.
--
-- Varje objekt måste ha en känd form: produktionens avlästa form (2026-12-21), formen efter
-- 20261221110000, saknas, eller redan målet. Allt annat stoppar hela migreringen. Befintliga
-- rader räknas före varje ny spärr och en avvikelse stoppar. Ingen data ändras.

-- Prod: vänta högst 5 s på lås; vid konflikt avbryts hela filen i stället för att köa trafik.
SET lock_timeout = '5s';

CREATE TEMP TABLE r443_value_constraints (
  rel text, col text, con text, null_or boolean, prod text[], alt text[], added text[]
);
INSERT INTO r443_value_constraints VALUES
  ('auth_email_events','event_type','auth_email_events_event_type_check',false,'{unknown,invite_sent,password_reset_sent,confirmation_sent,email_action_verified,password_updated,company_invitation_accepted,direct_user_created,direct_user_linked,company_invite_sent,company_invitation_sent,reset_password_sent,recovery_sent,signup_confirmation_sent,magic_link_sent,email_change_sent,reauthentication_sent}',NULL,'{}'),
  ('auth_email_events','status','auth_email_events_status_check',false,'{sent,verified,accepted,failed,created,queued,pending,delivered,skipped,blocked,expired,revoked,opened,clicked,bounced,error,unknown}',NULL,'{}'),
  ('billing_underlays','status','billing_underlays_status_check',false,'{pending,received,validated,exported,failed}',NULL,'{}'),
  ('communication_routes','route_scope','communication_routes_route_scope_check',false,'{supplier_switch,customer_masterdata,meter_values,metering_values,billing_underlay,metering_access,ediel_ack}',NULL,'{partner_export}'),
  ('communication_routes','route_type','communication_routes_route_type_check',false,'{partner_api,ediel_partner,file_export,email_manual}',NULL,'{}'),
  ('company_invitations','membership_role','company_invitations_membership_role_check',false,'{owner,admin,company_admin,operations,support,member,viewer}',NULL,'{}'),
  ('company_onboarding_tasks','status','company_onboarding_tasks_status_check',false,'{pending,in_progress,blocked,complete,skipped}',NULL,'{}'),
  ('contract_offers','green_fee_mode','contract_offers_green_fee_mode_check',false,'{none,sek_month,ore_per_kwh}',NULL,'{}'),
  ('contract_offers','status','contract_offers_status_check',false,'{draft,active,inactive}',NULL,'{}'),
  ('customer_addresses','type','customer_addresses_type_check',false,'{registered,billing,facility,other}',NULL,'{}'),
  ('customer_authorization_documents','document_type','customer_authorization_documents_document_type_check',false,'{power_of_attorney,complete_agreement}',NULL,'{grid_invoice_suggested}'),
  ('customer_authorization_documents','status','customer_authorization_documents_status_check',false,'{uploaded,active,archived}',NULL,'{suggested}'),
  ('customer_cases','case_type','customer_cases_type_check',false,'{withdrawal,rejected_customer,onboarding_aborted,supplier_switch_aborted,sales_misunderstanding,dual_invoice_concern,binding_period_too_long,incorrect_identity,incorrect_site_data,missing_authorization,credit_risk,technical_blocker,business_rejection,technical_rejection,metering_values_error,supplier_switch_review,other}',NULL,'{contract_validity_disputed}'),
  ('customer_contacts','type','customer_contacts_type_check',false,'{primary,billing,technical,other}',NULL,'{operations}'),
  ('customer_contract_events','event_type','customer_contract_events_event_type_check',false,'{created,signature_requested,signature_failed,signature_retry_requested,signed,activated,updated,termination_notice_received,terminated,cancelled,note}',NULL,'{supplier_termination_withdrawal}'),
  ('customer_contracts','green_fee_mode','customer_contracts_green_fee_mode_check',false,'{none,sek_month,ore_per_kwh}',NULL,'{}'),
  ('customer_contracts','termination_reason','customer_contracts_termination_reason_check',true,'{switch_supplier,stop_supply,move_out,manual_override,other}',NULL,'{supplier_switch,supply_end,customer_withdrawal,customer_request}'),
  ('customer_info_requests','status','customer_info_requests_status_check',false,'{draft,ready_to_send,sent,waiting_response,received,partially_received,rejected,failed,cancelled,missing_authorization,z01_prepared,route_missing,sent_to_grid_owner,waiting_for_contrl,waiting_for_aperak,waiting_for_z02,z02_received,negative_aperak,manual_review_required,missing_binding_info,missing_termination_info,ready_for_switch,completed,blocked}','{draft,missing_authorization,ready_to_send,z01_prepared,route_missing,sent_to_grid_owner,waiting_for_contrl,waiting_for_aperak,waiting_for_z02,z02_received,negative_aperak,manual_review_required,missing_binding_info,missing_termination_info,ready_for_switch,cancelled,rejected,completed,blocked}','{}'),
  ('customer_lifecycle_decisions','decision_type','customer_lifecycle_decisions_decision_type_check',false,'{withdrawal,cancelled,rejected}','{withdrawal,rejected}','{}'),
  ('customer_operation_tasks','priority','customer_operation_tasks_priority_check',false,'{low,normal,high,critical}',NULL,'{urgent}'),
  ('customer_operation_tasks','status','customer_operation_tasks_status_check',false,'{open,in_progress,blocked,done,cancelled}',NULL,'{action_required,completed}'),
  ('customer_sites','site_type','customer_sites_site_type_check',false,'{consumption,production,mixed}',NULL,'{}'),
  ('customer_sites','status','customer_sites_status_check',false,'{draft,active,pending_move,inactive,closed}',NULL,'{}'),
  ('ediel_certificate_refresh_jobs','status','ediel_certificate_refresh_jobs_status_check',false,'{queued,running,completed,failed,skipped}',NULL,'{not_found}'),
  ('ediel_inbound_cases','status','ediel_inbound_cases_status_check',false,'{pending_review,approved,rejected,applied,failed}',NULL,'{}'),
  ('ediel_message_events','event_status','ediel_message_events_event_status_check',false,'{info,success,warning,error}',NULL,'{}'),
  ('ediel_message_events','event_type','ediel_message_events_event_type_check',false,'{created,prepared,queued,sent,received,parsed,validated,acknowledged,linked,retry,contrl_sent,contrl_received,aperak_sent,aperak_received,utilts_err_sent,utilts_err_received,inbound_mail_processed,ack_received_via_inbound_mail,ack_sla_breached,failed,cancelled,manual_note}',NULL,'{dispatching,provider_accepted,delivered}'),
  ('ediel_message_rules','direction','ediel_message_rules_direction_check',false,'{inbound,outbound,both}',NULL,'{}'),
  ('ediel_message_rules','message_standard','ediel_message_rules_message_standard_check',false,'{edifact,xml,ai_list}',NULL,'{}'),
  ('ediel_message_validation_issues','severity','ediel_message_validation_issues_severity_check',false,'{info,warning,error}',NULL,'{}'),
  ('ediel_messages','ack_outcome','ediel_messages_ack_outcome_chk',true,'{positive,negative}',NULL,'{}'),
  ('ediel_messages','aperak_status','ediel_messages_aperak_status_check',false,'{not_required,pending,sent,received,failed}',NULL,'{accepted,rejected}'),
  ('ediel_messages','contrl_status','ediel_messages_contrl_status_check',false,'{not_required,pending,sent,received,failed}',NULL,'{accepted,rejected}'),
  ('ediel_messages','direction','ediel_messages_direction_check',false,'{inbound,outbound}',NULL,'{}'),
  ('ediel_messages','environment','ediel_messages_environment_chk',false,'{test,production}',NULL,'{}'),
  ('ediel_messages','functional_check_status','ediel_messages_functional_check_status_check',true,'{not_checked,pending,ok,warning,failed}',NULL,'{}'),
  ('ediel_messages','message_family','ediel_messages_message_family_check',false,'{PRODAT,UTILTS,APERAK,CONTRL,UTILTS_ERR,DELFOR,QUOTES,AI_LIST,NBS_XML}',NULL,'{OTHER}'),
  ('ediel_messages','message_standard','ediel_messages_message_standard_chk',false,'{edifact,xml,ai_list}',NULL,'{}'),
  ('ediel_messages','status','ediel_messages_status_check',false,'{draft,prepared,queued,sent,received,parsed,validated,acknowledged,failed,cancelled}',NULL,'{dispatching,provider_accepted,delivered,validation_failed}'),
  ('ediel_messages','syntax_check_status','ediel_messages_syntax_check_status_check',true,'{not_checked,pending,ok,warning,failed}',NULL,'{}'),
  ('ediel_messages','transport_type','ediel_messages_transport_type_check',false,'{email,smtp,imap,manual_upload,api,sftp,unknown}',NULL,'{}'),
  ('ediel_messages','utilts_err_status','ediel_messages_utilts_err_status_check',false,'{not_required,pending,sent,received,failed}',NULL,'{}'),
  ('ediel_route_profiles','encryption_mode','ediel_route_profiles_encryption_mode_check',false,'{none,smime,pgp}',NULL,'{}'),
  ('ediel_route_profiles','environment','ediel_route_profiles_environment_chk',false,'{test,production}',NULL,'{}'),
  ('ediel_route_profiles','message_standard','ediel_route_profiles_message_standard_chk',false,'{edifact,xml,ai_list}',NULL,'{}'),
  ('ediel_route_profiles','payload_format','ediel_route_profiles_payload_format_check',false,'{edifact,xml,raw}',NULL,'{}'),
  ('ediel_test_run_messages','expected_direction','ediel_test_run_messages_expected_direction_check',false,'{inbound,outbound}',NULL,'{}'),
  ('ediel_test_runs','role_code','ediel_test_runs_role_code_check',false,'{supplier,grid_owner,balance_responsible,esco}',NULL,'{system,platform,energy_service_company}'),
  ('ediel_test_runs','test_suite','ediel_test_runs_test_suite_check',false,'{PRODAT,UTILTS,APERAK,CONTRL,AI_LIST,DELFOR,QUOTES,NBS_XML,OTHER}',NULL,'{AGT_PRODAT_SUPPLIER,AGT_UTILTS_SUPPLIER,AGT_PRODAT_ESCO,AGT_UTILTS_ESCO,LEGACY_TGT_ESCO_REGRESSION,RULEBOOK_REGRESSION,RULEBOOK_PARSER}'),
  ('facility_data_quality_issues','severity','facility_data_quality_issues_severity_check',false,'{info,warning,blocking}',NULL,'{critical}'),
  ('grid_owner_data_requests','request_scope','grid_owner_data_requests_request_scope_check',false,'{meter_values,billing_underlay,customer_masterdata}',NULL,'{metering_access,supplier_switch,partner_export,ediel_ack}'),
  ('grid_owner_data_requests','status','grid_owner_data_requests_status_check',false,'{pending,sent,received,failed,cancelled}',NULL,'{}'),
  ('integration_api_clients','legacy_api_key_migration_status','integration_api_clients_legacy_api_key_migration_status_check',false,'{unknown,not_started,in_progress,migrated,exempt}',NULL,'{}'),
  ('manual_email_outbox','delivery_status','manual_email_outbox_delivery_status_check',true,'{queued,sent,delivered,delivery_delayed,bounced,complained,failed,suppressed}',NULL,'{delivery_uncertain,blocked_tenant_state}'),
  ('metering_points','measurement_type','metering_points_measurement_type_check',false,'{consumption,production,mixed}',NULL,'{}'),
  ('metering_points','reading_frequency','metering_points_reading_frequency_check',false,'{hourly,daily,monthly}',NULL,'{manual}'),
  ('metering_points','status','metering_points_status_check',false,'{draft,pending_validation,active,inactive,ended}',NULL,'{pending_verification,closed}'),
  ('metering_values','reading_type','metering_values_reading_type_check',false,'{consumption,production,estimated,adjustment}',NULL,'{}'),
  ('outbound_dispatch_events','event_type','outbound_dispatch_events_event_type_check',false,'{queued,prepared,sent,acknowledged,failed,cancelled}',NULL,'{}'),
  ('outbound_requests','channel_type','outbound_requests_channel_type_check',false,'{partner_api,ediel_partner,file_export,email_manual,unresolved}',NULL,'{}'),
  ('outbound_requests','request_type','outbound_requests_request_type_check',false,'{supplier_switch,customer_masterdata,meter_values,billing_underlay}',NULL,'{metering_access,partner_export,ediel_ack,grid_owner_metering_access_agreement,switch_information_request,current_supplier_contract_information_request,customer_masterdata_request,supplier_switch_cancellation,metering_access_request,metering_access_termination,meter_values_request,billing_underlay_request}'),
  ('outbound_requests','source_type','outbound_requests_source_type_check',false,'{supplier_switch_request,grid_owner_data_request,bulk_generation,manual}',NULL,'{}'),
  ('outbound_requests','status','outbound_requests_status_check',false,'{queued,prepared,sent,acknowledged,failed,cancelled}','{queued,prepared,sent,acknowledged,failed,cancelled,waiting_attention}','{waiting_attention,syntax_accepted,syntax_rejected,application_accepted,application_rejected,functional_rejected,confirmed,business_response_received}'),
  ('partner_exports','export_kind','partner_exports_export_kind_check',false,'{billing_underlay,meter_values,customer_snapshot}',NULL,'{}'),
  ('partner_exports','status','partner_exports_status_check',false,'{queued,sent,acknowledged,failed,cancelled}',NULL,'{restricted_review}'),
  ('powers_of_attorney','scope','powers_of_attorney_scope_check',false,'{supplier_switch,meter_data,billing_handoff}',NULL,'{move_out}'),
  ('powers_of_attorney','status','powers_of_attorney_status_check',false,'{draft,sent,signed,expired,revoked}',NULL,'{pending_verification}'),
  ('price_areas','code','price_areas_code_check',false,'{SE1,SE2,SE3,SE4}',NULL,'{}'),
  ('supplier_switch_requests','request_type','supplier_switch_requests_request_type_check',false,'{switch,move_in,move_out_takeover}',NULL,'{}'),
  ('supplier_switch_requests','status','supplier_switch_requests_status_check',false,'{draft,queued,submitted,accepted,rejected,completed,failed,cancellation_requested,cancellation_sent,cancelled_before_start,manual_followup_required}',NULL,'{prepared}'),
  ('user_permission_overrides','effect','user_permission_overrides_effect_check',false,'{allow,deny}',NULL,'{}'),
  ('user_profiles','user_status','user_profiles_user_status_check',false,'{active,disabled,removed_from_company,invitation_revoked,locked_security}',NULL,'{}'),
  ('user_roles','status','user_roles_status_check',false,'{active,disabled,removed_from_company,invitation_revoked,locked_security}',NULL,'{}');

-- Samma text som pg_get_constraintdef ger för en värdelista.
CREATE FUNCTION pg_temp.r443_check_def(p_col text, p_values text[], p_null_or boolean) RETURNS text
LANGUAGE sql IMMUTABLE AS $f$
  SELECT CASE WHEN p_null_or THEN 'CHECK (((' || p_col || ' IS NULL) OR (' || p_col || ' = ANY (ARRAY[' || v || ']))))'
              ELSE 'CHECK ((' || p_col || ' = ANY (ARRAY[' || v || '])))' END
    FROM (SELECT string_agg(quote_literal(x) || '::text', ', ' ORDER BY i) v
            FROM unnest(p_values) WITH ORDINALITY u(x, i)) s
$f$;

-- 1. Värdelistor.
DO $values$
DECLARE
  r record;
  v_have text;
  v_valid boolean;
  v_want text;
  v_rows bigint;
  v_apply text[] := '{}';
  v_bad text[] := '{}';
  v_violations text[] := '{}';
BEGIN
  FOR r IN SELECT *, to_regclass(format('public.%I', rel)) AS oid FROM r443_value_constraints ORDER BY rel, col LOOP
    IF r.oid IS NULL OR NOT EXISTS (
      SELECT FROM pg_catalog.pg_attribute a WHERE a.attrelid = r.oid AND a.attname = r.col AND NOT a.attisdropped
    ) THEN
      v_bad := v_bad || format('%s.%s => kolumnen saknas', r.rel, r.col);
      CONTINUE;
    END IF;
    v_have := NULL; v_valid := NULL;
    SELECT pg_catalog.pg_get_constraintdef(c.oid), c.convalidated INTO v_have, v_valid
      FROM pg_catalog.pg_constraint c WHERE c.conrelid = r.oid AND c.conname = r.con;
    v_want := pg_temp.r443_check_def(r.col, r.prod || r.added, r.null_or);
    CONTINUE WHEN v_have = v_want AND v_valid;
    IF v_have IS NOT NULL AND (v_have IN (
         v_want, pg_temp.r443_check_def(r.col, r.prod, r.null_or), pg_temp.r443_check_def(r.col, r.alt, r.null_or)
       )) IS NOT TRUE THEN
      v_bad := v_bad || format('%s => %s', r.con, left(v_have, 400));
      CONTINUE;
    END IF;
    EXECUTE format('SELECT count(*) FROM public.%I WHERE (%I = ANY ($1)) IS FALSE', r.rel, r.col)
      INTO v_rows USING r.prod || r.added;
    IF v_rows <> 0 THEN v_violations := v_violations || format('%s: %s rader', r.con, v_rows); END IF;
    v_apply := v_apply || format('ALTER TABLE public.%I %sADD CONSTRAINT %I %s', r.rel,
      CASE WHEN v_have IS NULL THEN '' ELSE format('DROP CONSTRAINT %I, ', r.con) END, r.con, v_want);
  END LOOP;
  IF cardinality(v_bad) > 0 THEN
    RAISE EXCEPTION 'prod_value_constraints_unexpected_definition: %', array_to_string(v_bad, E'\n');
  END IF;
  IF cardinality(v_violations) > 0 THEN
    RAISE EXCEPTION 'prod_value_constraints_data_violation: %', array_to_string(v_violations, E'\n');
  END IF;
  FOR v_want IN SELECT unnest(v_apply) LOOP EXECUTE v_want; END LOOP;

  FOR r IN SELECT * FROM r443_value_constraints LOOP
    IF NOT EXISTS (SELECT FROM pg_catalog.pg_constraint c
        WHERE c.conrelid = format('public.%I', r.rel)::regclass AND c.conname = r.con AND c.convalidated
          AND pg_catalog.pg_get_constraintdef(c.oid) = pg_temp.r443_check_def(r.col, r.prod || r.added, r.null_or)) THEN
      RAISE EXCEPTION 'prod_value_constraints_postcondition_failed: %', r.con;
    END IF;
  END LOOP;
END $values$;

-- Mains standardvärde 'open' ligger utanför ärendets statusvokabulär; koden anger alltid status.
DO $default$
DECLARE v text;
BEGIN
  SELECT pg_catalog.pg_get_expr(d.adbin, d.adrelid) INTO v
    FROM pg_catalog.pg_attribute a LEFT JOIN pg_catalog.pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
   WHERE a.attrelid = 'public.ediel_inbound_cases'::regclass AND a.attname = 'status';
  IF v = '''open''::text' THEN
    ALTER TABLE public.ediel_inbound_cases ALTER COLUMN status SET DEFAULT 'pending_review';
  ELSIF v IS DISTINCT FROM '''pending_review''::text' THEN
    RAISE EXCEPTION 'prod_value_constraints_unexpected_default: ediel_inbound_cases.status %', v;
  END IF;
END $default$;

-- 2a. Övriga spärrar.
--   * ack_due: 'accepted'/'rejected' är mailmotorns läge tills källkvittensen är bevisad
--     (gridex_ack_authority). Fristen får stå kvar tills dess, precis som vid 'pending'.
--   * related_message: en inkommande kvittens måste kunna sparas innan den är kopplad.
--   * closed_states: avtalshändelsen sätter ended_at, inte ends_at.
--   * last_auth_email_action: här är det mains lista som saknar värden koden skriver
--     (role_assigned, verified_<typ>); produktionens formkrav införs i main.
DO $multi$
DECLARE
  r record;
  v_have text;
  v_rows bigint;
BEGIN
  FOR r IN SELECT * FROM (VALUES
    ('ediel_messages', 'ediel_messages_ack_due_requires_pending_ack',
     $q$CHECK (((ack_due_at IS NULL) OR (contrl_status = 'pending'::text) OR (aperak_status = 'pending'::text) OR (utilts_err_status = 'pending'::text)))$q$,
     $q$CHECK (((ack_due_at IS NULL) OR (contrl_status = ANY (ARRAY['pending'::text, 'accepted'::text, 'rejected'::text])) OR (aperak_status = ANY (ARRAY['pending'::text, 'accepted'::text, 'rejected'::text])) OR (utilts_err_status = 'pending'::text)))$q$),
    ('ediel_messages', 'ediel_messages_ack_requires_related_message',
     $q$CHECK (((message_family <> ALL (ARRAY['CONTRL'::text, 'APERAK'::text, 'UTILTS_ERR'::text])) OR (related_message_id IS NOT NULL)))$q$,
     $q$CHECK (((direction = 'inbound'::text) OR (message_family <> ALL (ARRAY['CONTRL'::text, 'APERAK'::text, 'UTILTS_ERR'::text])) OR (related_message_id IS NOT NULL)))$q$),
    ('customer_contracts', 'customer_contracts_closed_states_require_end_or_notice',
     $q$CHECK (((status <> ALL (ARRAY['terminated'::text, 'cancelled'::text, 'expired'::text])) OR (ends_at IS NOT NULL) OR (termination_notice_date IS NOT NULL)))$q$,
     $q$CHECK (((status <> ALL (ARRAY['terminated'::text, 'cancelled'::text, 'expired'::text])) OR (ends_at IS NOT NULL) OR (ended_at IS NOT NULL) OR (termination_notice_date IS NOT NULL)))$q$),
    ('user_profiles', 'user_profiles_last_auth_email_action_check',
     $q$CHECK (((last_auth_email_action IS NULL) OR (last_auth_email_action = ANY (ARRAY['invite_sent'::text, 'password_reset_sent'::text, 'confirmation_sent'::text, 'email_confirmed'::text, 'password_updated'::text, 'auth_callback_completed'::text, 'auth_callback_failed'::text]))))$q$,
     $q$CHECK (((last_auth_email_action IS NULL) OR ((length(last_auth_email_action) <= 120) AND (last_auth_email_action ~ '^[a-z0-9_:.]+$'::text))))$q$)
  ) v(rel, con, known, target) LOOP
    v_have := NULL;
    SELECT pg_catalog.pg_get_constraintdef(c.oid) INTO v_have
      FROM pg_catalog.pg_constraint c WHERE c.conrelid = format('public.%I', r.rel)::regclass AND c.conname = r.con;
    CONTINUE WHEN v_have IS NULL OR v_have = r.target;
    IF v_have <> r.known THEN
      RAISE EXCEPTION 'prod_value_constraints_unexpected_definition: % => %', r.con, v_have;
    END IF;
    EXECUTE format('SELECT count(*) FROM public.%I WHERE %s IS FALSE', r.rel, substr(r.target, 7)) INTO v_rows;
    IF v_rows <> 0 THEN RAISE EXCEPTION 'prod_value_constraints_data_violation: %: % rader', r.con, v_rows; END IF;
    EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I, ADD CONSTRAINT %I %s', r.rel, r.con, r.con, r.target);
    IF (SELECT pg_catalog.pg_get_constraintdef(c.oid) FROM pg_catalog.pg_constraint c
         WHERE c.conrelid = format('public.%I', r.rel)::regclass AND c.conname = r.con) IS DISTINCT FROM r.target THEN
      RAISE EXCEPTION 'prod_value_constraints_postcondition_failed: %', r.con;
    END IF;
  END LOOP;
END $multi$;

-- 2b. Unika index som bara finns i produktionen och som krockar med mains skrivvägar.
-- 'bort': main har ett eget, kanoniskt index för samma identitet (måste finnas och vara giltigt).
-- Övriga behålls men avgränsas till det main faktiskt kräver:
--   * inkommande: ett interchange kan bära flera UNH, och samma transaktionsreferens kan komma
--     i ett nytt interchange (se 20260604113000),
--   * utgående: kvittenser och omköade ersättare delar källans outbound_request_id,
--   * automationsnycklar får återanvändas när det tidigare ärendet är avslutat,
--   * avtal skiljs åt per energiriktning,
--   * ett avvisat utskick får ett nytt försök, och ett misslyckat bara när det bevisligen
--     aldrig lämnat bolaget: stoppat med angivet hinder, aldrig förberett, köat eller skickat.
--     Handläggare kan sätta 'failed' på ett skickat eller osäkert utskick; det kan vara
--     levererat och fortsätter att spärra tills det avbryts eller får en negativ kvittens.
DO $indexes$
DECLARE
  r record;
  v_have text;
BEGIN
  FOR r IN SELECT * FROM (VALUES
    ('ediel_messages_inbound_interchange_uidx',
     $q$CREATE UNIQUE INDEX ediel_messages_inbound_interchange_uidx ON public.ediel_messages USING btree (sender_ediel_id, interchange_reference) WHERE ((direction = 'inbound'::text) AND (sender_ediel_id IS NOT NULL) AND (interchange_reference IS NOT NULL) AND (status <> 'cancelled'::text))$q$,
     NULL, 'ux_ediel_inbound_interchange_message'),
    ('ediel_messages_inbound_transaction_external_uidx',
     $q$CREATE UNIQUE INDEX ediel_messages_inbound_transaction_external_uidx ON public.ediel_messages USING btree (sender_ediel_id, transaction_reference, external_reference) WHERE ((direction = 'inbound'::text) AND (sender_ediel_id IS NOT NULL) AND (transaction_reference IS NOT NULL) AND (external_reference IS NOT NULL) AND (status <> 'cancelled'::text))$q$,
     NULL, 'ux_ediel_inbound_interchange_message'),
    ('ediel_messages_outbound_request_message_no_version_uidx',
     $q$CREATE UNIQUE INDEX ediel_messages_outbound_request_message_no_version_uidx ON public.ediel_messages USING btree (outbound_request_id, receiver_ediel_id, message_family, message_code) WHERE ((direction = 'outbound'::text) AND (outbound_request_id IS NOT NULL) AND (receiver_ediel_id IS NOT NULL) AND (message_version IS NULL) AND (status <> 'cancelled'::text))$q$,
     NULL, 'ux_ediel_outbound_source'),
    ('ediel_messages_outbound_request_message_version_uidx',
     $q$CREATE UNIQUE INDEX ediel_messages_outbound_request_message_version_uidx ON public.ediel_messages USING btree (outbound_request_id, receiver_ediel_id, message_family, message_code, message_version) WHERE ((direction = 'outbound'::text) AND (outbound_request_id IS NOT NULL) AND (receiver_ediel_id IS NOT NULL) AND (message_version IS NOT NULL) AND (status <> 'cancelled'::text))$q$,
     NULL, 'ux_ediel_outbound_source'),
    ('ux_ediel_batch7a_outbound_message',
     $q$CREATE UNIQUE INDEX ux_ediel_batch7a_outbound_message ON public.ediel_messages USING btree (company_id, outbound_request_id, message_family, COALESCE(message_code, ''::text), receiver_ediel_id, COALESCE(message_version, ''::text)) WHERE ((direction = 'outbound'::text) AND (outbound_request_id IS NOT NULL))$q$,
     NULL, 'ux_ediel_outbound_source'),
    ('uq_grid_owner_data_requests_automation_key',
     $q$CREATE UNIQUE INDEX uq_grid_owner_data_requests_automation_key ON public.grid_owner_data_requests USING btree (automation_key) WHERE (automation_key IS NOT NULL)$q$,
     NULL, 'grid_owner_data_requests_open_automation_key_uidx'),
    ('uq_supplier_switch_requests_automation_key',
     $q$CREATE UNIQUE INDEX uq_supplier_switch_requests_automation_key ON public.supplier_switch_requests USING btree (automation_key) WHERE (automation_key IS NOT NULL)$q$,
     NULL, 'supplier_switch_requests_open_automation_key_uidx'),
    ('uq_ediel_messages_outbound_ack_message_scope',
     $q$CREATE UNIQUE INDEX uq_ediel_messages_outbound_ack_message_scope ON public.ediel_messages USING btree (related_message_id, message_family, COALESCE(ack_outcome, ''::text)) WHERE ((direction = 'outbound'::text) AND (related_message_id IS NOT NULL) AND (message_family = ANY (ARRAY['CONTRL'::text, 'APERAK'::text, 'UTILTS_ERR'::text])) AND (status <> ALL (ARRAY['cancelled'::text, 'failed'::text])) AND (COALESCE((parsed_payload ->> 'ackScope'::text), 'message'::text) <> 'transaction'::text) AND (NOT ((message_family = 'UTILTS_ERR'::text) AND (NULLIF(btrim((parsed_payload ->> 'utiltsErrSequenceToken'::text)), ''::text) IS NOT NULL))))$q$,
     $q$CREATE UNIQUE INDEX uq_ediel_messages_outbound_ack_message_scope ON public.ediel_messages USING btree (related_message_id, message_family, COALESCE(ack_outcome, ''::text)) WHERE ((direction = 'outbound'::text) AND (related_message_id IS NOT NULL) AND (requeue_of_message_id IS NULL) AND (message_family = ANY (ARRAY['CONTRL'::text, 'APERAK'::text, 'UTILTS_ERR'::text])) AND (status <> ALL (ARRAY['cancelled'::text, 'failed'::text])) AND (COALESCE((parsed_payload ->> 'ackScope'::text), 'message'::text) <> ALL (ARRAY['transaction'::text, 'object'::text])) AND (NOT ((message_family = 'UTILTS_ERR'::text) AND (NULLIF(btrim((parsed_payload ->> 'utiltsErrSequenceToken'::text)), ''::text) IS NOT NULL))))$q$,
     'ux_ediel_ack_related'),
    ('uq_ediel_messages_outbound_aperak_transaction_scope',
     $q$CREATE UNIQUE INDEX uq_ediel_messages_outbound_aperak_transaction_scope ON public.ediel_messages USING btree (related_message_id, message_family, COALESCE(ack_outcome, ''::text), NULLIF(btrim((parsed_payload ->> 'relatedTransactionReference'::text)), ''::text)) WHERE ((direction = 'outbound'::text) AND (related_message_id IS NOT NULL) AND (message_family = 'APERAK'::text) AND (ack_outcome = 'positive'::text) AND (COALESCE((parsed_payload ->> 'ackScope'::text), ''::text) = 'transaction'::text) AND (NULLIF(btrim((parsed_payload ->> 'relatedTransactionReference'::text)), ''::text) IS NOT NULL) AND (status <> ALL (ARRAY['cancelled'::text, 'failed'::text])))$q$,
     $q$CREATE UNIQUE INDEX uq_ediel_messages_outbound_aperak_transaction_scope ON public.ediel_messages USING btree (related_message_id, message_family, COALESCE(ack_outcome, ''::text), NULLIF(btrim((parsed_payload ->> 'relatedTransactionReference'::text)), ''::text)) WHERE ((direction = 'outbound'::text) AND (related_message_id IS NOT NULL) AND (requeue_of_message_id IS NULL) AND (message_family = 'APERAK'::text) AND (ack_outcome = 'positive'::text) AND (COALESCE((parsed_payload ->> 'ackScope'::text), ''::text) = 'transaction'::text) AND (NULLIF(btrim((parsed_payload ->> 'relatedTransactionReference'::text)), ''::text) IS NOT NULL) AND (status <> ALL (ARRAY['cancelled'::text, 'failed'::text])))$q$,
     'ux_ediel_ack_related'),
    ('uq_ediel_messages_outbound_utilts_err_sequence_scope',
     $q$CREATE UNIQUE INDEX uq_ediel_messages_outbound_utilts_err_sequence_scope ON public.ediel_messages USING btree (related_message_id, message_family, NULLIF(btrim((parsed_payload ->> 'utiltsErrSequenceToken'::text)), ''::text)) WHERE ((direction = 'outbound'::text) AND (related_message_id IS NOT NULL) AND (message_family = 'UTILTS_ERR'::text) AND (NULLIF(btrim((parsed_payload ->> 'utiltsErrSequenceToken'::text)), ''::text) IS NOT NULL) AND (status <> ALL (ARRAY['cancelled'::text, 'failed'::text])))$q$,
     $q$CREATE UNIQUE INDEX uq_ediel_messages_outbound_utilts_err_sequence_scope ON public.ediel_messages USING btree (related_message_id, message_family, NULLIF(btrim((parsed_payload ->> 'utiltsErrSequenceToken'::text)), ''::text)) WHERE ((direction = 'outbound'::text) AND (related_message_id IS NOT NULL) AND (requeue_of_message_id IS NULL) AND (message_family = 'UTILTS_ERR'::text) AND (NULLIF(btrim((parsed_payload ->> 'utiltsErrSequenceToken'::text)), ''::text) IS NOT NULL) AND (status <> ALL (ARRAY['cancelled'::text, 'failed'::text])))$q$,
     'ux_ediel_ack_related'),
    ('uq_customer_contracts_one_live_per_customer_site',
     $q$CREATE UNIQUE INDEX uq_customer_contracts_one_live_per_customer_site ON public.customer_contracts USING btree (customer_id, site_id) WHERE ((site_id IS NOT NULL) AND (status = ANY (ARRAY['signed'::text, 'active'::text])))$q$,
     $q$CREATE UNIQUE INDEX uq_customer_contracts_one_live_per_customer_site ON public.customer_contracts USING btree (customer_id, site_id, COALESCE(NULLIF(lower(energy_direction), ''::text), 'consumption'::text)) WHERE ((site_id IS NOT NULL) AND (status = ANY (ARRAY['signed'::text, 'active'::text])))$q$,
     'customer_contracts_single_active_supply_direction_uidx'),
    ('outbound_requests_canonical_business_event_uidx',
     $q$CREATE UNIQUE INDEX outbound_requests_canonical_business_event_uidx ON public.outbound_requests USING btree (source_type, source_id, request_type, period_start, period_end, grid_owner_id) NULLS NOT DISTINCT WHERE ((source_type IS NOT NULL) AND (source_id IS NOT NULL) AND (request_type IS NOT NULL) AND (status <> 'cancelled'::text))$q$,
     $q$CREATE UNIQUE INDEX outbound_requests_canonical_business_event_uidx ON public.outbound_requests USING btree (source_type, source_id, request_type, period_start, period_end, grid_owner_id) NULLS NOT DISTINCT WHERE ((source_type IS NOT NULL) AND (source_id IS NOT NULL) AND (request_type IS NOT NULL) AND (status <> ALL (ARRAY['cancelled'::text, 'syntax_rejected'::text, 'application_rejected'::text, 'functional_rejected'::text])) AND (NOT ((status = 'failed'::text) AND ((((response_payload ->> 'inboundAckOutcome'::text) = 'negative'::text) OR ((sent_at IS NULL) AND (prepared_at IS NULL) AND (attempts_count = 0) AND (NOT (response_payload ? 'edielMessageId'::text)) AND (blocking_reasons <> '[]'::jsonb))) IS TRUE))))$q$,
     'ux_outbound_active_source_request')
  ) v(idx, prod, target, canonical) LOOP
    v_have := NULL;
    SELECT pg_catalog.pg_get_indexdef(i.indexrelid) INTO v_have
      FROM pg_catalog.pg_index i WHERE i.indexrelid = to_regclass(format('public.%I', r.idx));
    CONTINUE WHEN v_have IS NULL OR v_have = r.target;
    IF v_have <> r.prod THEN
      RAISE EXCEPTION 'prod_value_constraints_unexpected_definition: % => %', r.idx, v_have;
    END IF;
    IF NOT EXISTS (SELECT FROM pg_catalog.pg_index i WHERE i.indexrelid = to_regclass(format('public.%I', r.canonical))
                     AND i.indisunique AND i.indisvalid) THEN
      RAISE EXCEPTION 'prod_value_constraints_canonical_index_missing: % kräver %', r.idx, r.canonical;
    END IF;
    EXECUTE format('DROP INDEX public.%I', r.idx);
    IF r.target IS NOT NULL THEN
      EXECUTE r.target;
      IF pg_catalog.pg_get_indexdef(to_regclass(format('public.%I', r.idx))) IS DISTINCT FROM r.target THEN
        RAISE EXCEPTION 'prod_value_constraints_postcondition_failed: %', r.idx;
      END IF;
    END IF;
  END LOOP;
END $indexes$;

-- Produktionen tillåter ett levande underlag per mätpunkt och månad. Mains delning av månaden
-- (leverantörsbyte, ny prisversion) och skilda energiriktningar ska gå, men ingen dag får
-- faktureras två gånger. Spärren gäller i alla miljöer: samma mätpunkt och energiriktning får
-- inte ha överlappande levande underlag. Utan period gäller raden hela månaden. Slutdatumet är
-- exklusivt (billing_period_end_exclusive). Två slags rader är undantagna:
--   * avstämningens kredit och omdebitering av ett låst estimat avser med flit samma period
--     som originalet och bokförs i en senare månad,
--   * den låsta källprojektionen av ett blandat E66-svar kan inte prissättas (spärrad av
--     mixed_e66_billing_projection_readiness_guard); fakturan byggs av ett daterat underlag.
DO $underlays$
DECLARE
  c_period constant text := $q$CASE WHEN billing_period_start IS NOT NULL AND billing_period_end IS NOT NULL THEN daterange(billing_period_start, billing_period_end) WHEN underlay_year IS NOT NULL AND underlay_month IS NOT NULL THEN daterange(make_date(underlay_year, underlay_month, 1), (make_date(underlay_year, underlay_month, 1) + '1 mon'::interval)::date) END$q$;
  c_live constant text := $q$status = ANY (ARRAY['pending'::text, 'received'::text, 'validated'::text, 'exported'::text]) AND billing_block_reason IS DISTINCT FROM 'mixed_e66_multisource_pricing_unqualified'::text AND NOT (source_system = 'consumption_estimate_reconciliation'::text AND payload ? 'reconciliation_of'::text)$q$;
  c_known constant text := $q$EXCLUDE USING gist (metering_point_id WITH =, energy_direction WITH =, (
CASE
    WHEN ((billing_period_start IS NOT NULL) AND (billing_period_end IS NOT NULL)) THEN daterange(billing_period_start, billing_period_end)
    WHEN ((underlay_year IS NOT NULL) AND (underlay_month IS NOT NULL)) THEN daterange(make_date(underlay_year, underlay_month, 1), ((make_date(underlay_year, underlay_month, 1) + '1 mon'::interval))::date)
    ELSE NULL::daterange
END) WITH &&) WHERE (((status = ANY (ARRAY['pending'::text, 'received'::text, 'validated'::text, 'exported'::text])) AND (billing_block_reason IS DISTINCT FROM 'mixed_e66_multisource_pricing_unqualified'::text) AND (NOT ((source_system = 'consumption_estimate_reconciliation'::text) AND (payload ? 'reconciliation_of'::text)))))$q$;
  v_index text;
  v_have text;
  v_rows bigint;
BEGIN
  SELECT pg_catalog.pg_get_indexdef(i.indexrelid) INTO v_index FROM pg_catalog.pg_index i
   WHERE i.indexrelid = to_regclass('public.uq_billing_underlays_one_live_per_mp_period');
  IF v_index <> $q$CREATE UNIQUE INDEX uq_billing_underlays_one_live_per_mp_period ON public.billing_underlays USING btree (metering_point_id, underlay_year, underlay_month) WHERE ((metering_point_id IS NOT NULL) AND (underlay_year IS NOT NULL) AND (underlay_month IS NOT NULL) AND (status = ANY (ARRAY['pending'::text, 'received'::text, 'validated'::text, 'exported'::text])))$q$ THEN
    RAISE EXCEPTION 'prod_value_constraints_unexpected_definition: uq_billing_underlays_one_live_per_mp_period => %', v_index;
  END IF;
  SELECT pg_catalog.pg_get_constraintdef(c.oid) INTO v_have FROM pg_catalog.pg_constraint c
   WHERE c.conrelid = 'public.billing_underlays'::regclass AND c.conname = 'billing_underlays_live_period_excl';
  IF v_have IS NULL THEN
    EXECUTE format('WITH live AS (SELECT id, metering_point_id, energy_direction, %s AS period FROM public.billing_underlays WHERE metering_point_id IS NOT NULL AND %s)
      SELECT count(*) FROM live a JOIN live b ON a.id < b.id AND a.metering_point_id = b.metering_point_id
        AND a.energy_direction = b.energy_direction AND a.period && b.period', c_period, c_live) INTO v_rows;
    IF v_rows <> 0 THEN
      RAISE EXCEPTION 'prod_value_constraints_data_violation: billing_underlays_live_period_excl: % överlappande par', v_rows;
    END IF;
    EXECUTE format('ALTER TABLE public.billing_underlays ADD CONSTRAINT billing_underlays_live_period_excl
      EXCLUDE USING gist (metering_point_id WITH =, energy_direction WITH =, (%s) WITH &&) WHERE (%s)', c_period, c_live);
    SELECT pg_catalog.pg_get_constraintdef(c.oid) INTO v_have FROM pg_catalog.pg_constraint c
     WHERE c.conrelid = 'public.billing_underlays'::regclass AND c.conname = 'billing_underlays_live_period_excl';
  END IF;
  IF v_have IS DISTINCT FROM c_known THEN
    RAISE EXCEPTION 'prod_value_constraints_unexpected_definition: billing_underlays_live_period_excl => %', v_have;
  END IF;
  IF v_index IS NOT NULL THEN DROP INDEX public.uq_billing_underlays_one_live_per_mp_period; END IF;
END $underlays$;

-- Produktionens äldre dubblett av ux_ediel_inbound_cases_message. Koden känner igen mains
-- indexnamn när två körningar skapar samma ärende; med dubbletten kastas i stället ett fel.
DO $case_unique$
DECLARE v text;
BEGIN
  SELECT pg_catalog.pg_get_constraintdef(c.oid) INTO v FROM pg_catalog.pg_constraint c
   WHERE c.conrelid = 'public.ediel_inbound_cases'::regclass AND c.conname = 'uq_ediel_inbound_cases_message';
  IF v IS NULL THEN RETURN; END IF;
  IF v <> 'UNIQUE (ediel_message_id)' THEN
    RAISE EXCEPTION 'prod_value_constraints_unexpected_definition: uq_ediel_inbound_cases_message => %', v;
  END IF;
  IF NOT EXISTS (SELECT FROM pg_catalog.pg_index i WHERE i.indexrelid = to_regclass('public.ux_ediel_inbound_cases_message')
                   AND i.indisunique AND i.indisvalid) THEN
    RAISE EXCEPTION 'prod_value_constraints_canonical_index_missing: uq_ediel_inbound_cases_message kräver ux_ediel_inbound_cases_message';
  END IF;
  ALTER TABLE public.ediel_inbound_cases DROP CONSTRAINT uq_ediel_inbound_cases_message;
END $case_unique$;

-- Byter exakt kända textavsnitt i en funktion. Källan måste vara den kända kroppen (md5 av
-- prosrc) med exakt väntat antal förekomster, eller redan ändrad; annars stoppas migreringen. Signatur, ägare och ACL behålls.
CREATE FUNCTION pg_temp.r443_patch_function(p_function text, p_md5 text, p_old text, p_new text, p_count integer) RETURNS void
LANGUAGE plpgsql AS $f$
DECLARE
  v_oid oid := to_regprocedure(p_function);
  v_src text;
BEGIN
  IF v_oid IS NULL THEN RAISE EXCEPTION 'prod_value_constraints_function_missing: %', p_function; END IF;
  SELECT p.prosrc INTO v_src FROM pg_catalog.pg_proc p WHERE p.oid = v_oid;
  IF md5(v_src) = p_md5 THEN
    IF (length(v_src) - length(replace(v_src, p_old, ''))) / length(p_old) <> p_count THEN
      RAISE EXCEPTION 'prod_value_constraints_unexpected_function: % har inte % förekomster', p_function, p_count;
    END IF;
    EXECUTE replace(pg_catalog.pg_get_functiondef(v_oid), p_old, p_new);
    IF (SELECT p.prosrc FROM pg_catalog.pg_proc p WHERE p.oid = v_oid) IS DISTINCT FROM replace(v_src, p_old, p_new) THEN
      RAISE EXCEPTION 'prod_value_constraints_postcondition_failed: %', p_function;
    END IF;
  ELSIF md5(replace(v_src, p_new, p_old)) <> p_md5 THEN
    RAISE EXCEPTION 'prod_value_constraints_unexpected_function: % %', p_function, md5(v_src);
  END IF;
END $f$;

-- 2c. Triggerfunktioner som bara finns i produktionen.
DO $triggers$
BEGIN
  -- Utskick som skapas i SQL (begärd ändring Z09, periodmotorn) bär referenser i payload.
  -- Kunden finns då i customer_id och objektet i metering_point_id. Kundkopian granskas som
  -- förut när den finns. Kravet på mottagaradress för manuell e-post gäller alltid.
  IF to_regprocedure('public.gridex_outbound_requests_guard()') IS NOT NULL THEN
    PERFORM pg_temp.r443_patch_function('public.gridex_outbound_requests_guard()', '005e6c81ac8c7bb5064700465a671c79', $o$  perform public.gridex_validate_outbound_payload(
    new.request_type,
    new.channel_type,
    coalesce(new.payload, '{}'::jsonb),
    new.communication_route_id
  );
$o$, $n$  if coalesce(new.payload, '{}'::jsonb) ? 'customer' then
    perform public.gridex_validate_outbound_payload(
      new.request_type,
      new.channel_type,
      coalesce(new.payload, '{}'::jsonb),
      new.communication_route_id
    );
  elsif new.customer_id is null then
    raise exception 'Outbound request missing customer_id';
  elsif new.request_type in ('supplier_switch', 'meter_values', 'billing_underlay') and new.metering_point_id is null then
    raise exception 'Outbound request missing metering_point_id for request_type=%', new.request_type;
  end if;
  if new.channel_type = 'email_manual' and not exists (
    select 1 from public.communication_routes r
     where r.id = new.communication_route_id and nullif(btrim(r.target_email), '') is not null
  ) then
    raise exception 'Email route requires target_email';
  end if;
$n$, 1);
  END IF;
  -- Exportkön (gridex_queue_billing_export_run) bär radens granskade ögonblicksbild, ingen kundkopia.
  IF to_regprocedure('public.gridex_partner_exports_guard()') IS NOT NULL THEN
    PERFORM pg_temp.r443_patch_function('public.gridex_partner_exports_guard()', '1389e5ff164e1bbf1196ac25ba204b5b', $o$  perform public.gridex_validate_partner_export_payload(
    new.export_kind,
    coalesce(new.payload, '{}'::jsonb)
  );
$o$, $n$  if coalesce(new.payload, '{}'::jsonb) ? 'customer' then
    perform public.gridex_validate_partner_export_payload(
      new.export_kind,
      coalesce(new.payload, '{}'::jsonb)
    );
  elsif new.customer_id is null or (new.export_kind = 'billing_underlay' and new.billing_underlay_id is null) then
    raise exception 'Partner export missing customer_id or billing_underlay_id';
  end if;
$n$, 1);
  END IF;
  -- Kvittensutfallet på ett utgående original (PRODAT, UTILTS) nollades tyst, så en sen positiv
  -- kvittens kunde skriva över en avvisning.
  IF to_regprocedure('public.ediel_messages_set_ack_outcome()') IS NOT NULL THEN
    PERFORM pg_temp.r443_patch_function('public.ediel_messages_set_ack_outcome()', '6af39c3c783779bd08eb043ef5b4792b', $o$  else
    new.ack_outcome := null;
  end if;$o$, $n$  end if;$n$, 1);
  END IF;
END $triggers$;

-- 3. SQL-läsare som bara kände igen 'received'. 'accepted' och 'rejected' är mailmotorns
-- mottagna kvittens innan källkvittensen är bevisad. En avvisning är också ett svar: den
-- stänger bevakningen av utebliven CONTRL och bevisar att originalet nådde mottagaren, så att
-- det inte får sändas om som en förlorad överföring.
DO $readers$
BEGIN
  PERFORM pg_temp.r443_patch_function(
  'gridex_received_sources.assess_recovery_source_v1(uuid,uuid,uuid,uuid,uuid,uuid,text)', '128d23bbed7bc607a0cd3b1e4b1c3920',
  $o$(m.contrl_status='received') IS TRUE OR (m.aperak_status='received') IS TRUE$o$,
  $n$(m.contrl_status IN ('received','accepted','rejected','failed')) IS TRUE OR (m.aperak_status IN ('received','accepted','rejected','failed')) IS TRUE$n$, 1);
  PERFORM pg_temp.r443_patch_function(
  'public.ediel_consume_prodat_retry_authorization_v1(uuid,uuid,uuid,uuid,uuid,uuid)', 'c844032e15cd9710162df9c2fd8dd392',
  $o$(m.contrl_status='received') IS TRUE OR (m.aperak_status='received') IS TRUE$o$,
  $n$(m.contrl_status IN ('received','accepted','rejected','failed')) IS TRUE OR (m.aperak_status IN ('received','accepted','rejected','failed')) IS TRUE$n$, 1);
  PERFORM pg_temp.r443_patch_function(
  'public.ediel_project_accepted_source_state_v1(uuid,text,uuid,uuid,text)', 'e3d3fc5a15434ca849540210b1c8f7e6',
  $o$m.contrl_status IS DISTINCT FROM 'received' THEN$o$,
  $n$(m.contrl_status IN ('received','accepted','rejected')) IS NOT TRUE THEN$n$, 1);
  PERFORM pg_temp.r443_patch_function(
  'public.gridex_escalate_overdue_z01_responses(integer)', 'ad581980dde9d4d883c06ab130c4a85e',
  $o$in ('received','sent')$o$, $n$in ('received','sent','accepted','rejected','failed')$n$, 4);
  -- En importrad som överlappar ett levande underlag ska ge ett begripligt besked per rad.
  PERFORM pg_temp.r443_patch_function(
  'public.gridex_import_billing_underlays_v1(uuid,uuid,jsonb,jsonb)', '30f61ff5db074faef4568a4567539c65',
  $o$'description', sqlerrm$o$,
  $n$'description', case when sqlstate = '23P01' then 'Mätpunkten har redan ett levande underlag för hela eller delar av perioden. Raden importerades inte.' else sqlerrm end$n$, 1);
  -- Z09 om begärd ändring går via Edielrutten; 'smtp' är ingen kanaltyp i outbound_requests.
  PERFORM pg_temp.r443_patch_function(
  'public.ediel_originate_requested_change_before_scope_fence_v1(uuid,uuid,uuid,jsonb)', 'fd9823f60e0ef7d74baa1af9e924abb6',
  $o$'prepared','smtp',$o$, $n$'prepared','ediel_partner',$n$, 1);
END $readers$;

DO $view$
DECLARE
  v text := pg_catalog.pg_get_viewdef('public.ediel_message_ack_state_v'::regclass);
  r record;
  v_old integer := 0;
  v_done integer := 0;
BEGIN
  FOR r IN SELECT * FROM (VALUES
    ($q$(COALESCE(contrl_status, ''::text) = 'failed'::text)$q$,
     $q$(COALESCE(contrl_status, ''::text) = ANY (ARRAY['failed'::text, 'rejected'::text]))$q$),
    ($q$((aperak_status = 'received'::text) AND (ack_outcome = 'negative'::text))$q$,
     $q$((aperak_status = ANY (ARRAY['received'::text, 'rejected'::text])) AND (ack_outcome = 'negative'::text))$q$),
    ($q$((aperak_status = 'received'::text) AND (ack_outcome = 'positive'::text))$q$,
     $q$((aperak_status = ANY (ARRAY['received'::text, 'accepted'::text])) AND (ack_outcome = 'positive'::text))$q$)
  ) x(old, new) LOOP
    IF position(r.old IN v) > 0 THEN v_old := v_old + 1; v := replace(v, r.old, r.new);
    ELSIF position(r.new IN v) > 0 THEN v_done := v_done + 1; END IF;
  END LOOP;
  IF v_done = 3 THEN RETURN; END IF;
  IF v_old <> 3 THEN RAISE EXCEPTION 'prod_value_constraints_unexpected_view: ediel_message_ack_state_v'; END IF;
  EXECUTE 'CREATE OR REPLACE VIEW public.ediel_message_ack_state_v WITH (security_invoker=true) AS ' || v;
END $view$;

DROP FUNCTION pg_temp.r443_patch_function(text, text, text, text, integer);
DROP FUNCTION pg_temp.r443_check_def(text, text[], boolean);
DROP TABLE r443_value_constraints;

RESET lock_timeout;
