-- P11 (ägarbeslut 2026-12-03, godkänt för borttagning 2026-12-04 efter backup): ta bort oanvända
-- legacy-objekt som bara finns i produktionen. Underlag: docs/database/p11-legacy-objects.md, avsnitt 3.
-- Ersätter utkastet docs/database/p11-drop-dead-legacy-objects.draft.sql.
--
-- Säkerhet:
--   * Förkontroll före varje DROP: typ, ägare, exakt kolumnsignatur, 0 rader (tabeller) och inga
--     beroenden utanför mängden (vyer, FK, policyer, triggrar, funktioner). Avvikelse => RAISE EXCEPTION
--     och ingenting tas bort.
--   * Ingen CASCADE; DROP ... RESTRICT i beroendesäker ordning.
--   * Saknat objekt hoppas över (nyinstallation/omkörning = no-op).
--   * Utanför: platform_tenant_governance_overview (refereras av E2E-tenantkontraktet), de tio tabellerna
--     i 20261204163000, masterdata_audit_log och masterdata-triggrarna (P4).
BEGIN;

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

CREATE TEMP TABLE p11_drop_expected (
  ord integer PRIMARY KEY,
  name text NOT NULL UNIQUE,
  kind "char" NOT NULL,
  cols text NOT NULL
) ON COMMIT DROP;

INSERT INTO p11_drop_expected (ord, name, kind, cols) VALUES
    (1, 'gridex_db3_final_readiness_v', 'v', 'check_key:text,issue_count:integer,description:text'),
    (2, 'billing_readiness_flags', 'v', 'billing_underlay_id:uuid,company_id:uuid,customer_id:uuid,site_id:uuid,metering_point_id:uuid,underlay_year:integer,underlay_month:integer,underlay_status:text,readiness_status:text,readiness_issues:jsonb,updated_at:timestamp with time zone'),
    (3, 'company_billing_volume_overview', 'v', 'company_id:uuid,company_name:text,org_number:text,status:text,active_user_count:integer,customer_count:integer,site_count:integer,metering_point_count:integer,ediel_message_count:integer,metering_value_count:integer,authorization_count:integer,billing_underlay_count:integer,partner_export_count:integer,generated_at:timestamp with time zone'),
    (4, 'customer_timeline_events', 'v', 'company_id:uuid,customer_id:uuid,id:uuid,event_type:text,aggregate_type:text,aggregate_id:text,source:text,payload:jsonb,occurred_at:timestamp with time zone,actor_user_id:uuid'),
    (5, 'ediel_instruction_runtime_scope_v', 'v', 'message_family:text,message_code:text,message_standard:text,direction:text,version_code:text,requires_contrl:boolean,requires_aperak:boolean,supports_negative_response:boolean,is_active:boolean,valid_from:date,valid_to:date,scope_status:text,notes:text,created_at:timestamp with time zone,updated_at:timestamp with time zone'),
    (6, 'ediel_retry_candidates_v', 'v', 'ediel_message_id:uuid,message_family:text,message_code:text,status:text,failure_reason:text,outbound_request_id:uuid,switch_request_id:uuid,grid_owner_data_request_id:uuid,partner_export_id:uuid,environment:text,updated_at:timestamp with time zone,retry_window_open:boolean'),
    (7, 'gridex_batch7a_foundation_readiness_v', 'v', 'table_name:text,exists_in_database:boolean'),
    (8, 'gridex_batch_2b_rls_status_v', 'v', 'schema_name:name,table_name:name,rls_enabled:boolean,rls_forced:boolean,has_company_id:boolean,policy_count:integer'),
    (9, 'gridex_db3_rbac_snapshot_v', 'v', 'source_table:text,user_id:uuid,company_id:uuid,company_name:text,role:text,is_active:boolean,created_at:timestamp with time zone,details:jsonb'),
    (10, 'gridex_db3_tenant_data_gaps_v', 'v', 'table_name:text,rows_without_company_id:integer'),
    (11, 'gridex_db3_tenant_policy_gaps_v', 'v', 'table_name:text,has_select_policy:boolean,has_insert_policy:boolean,has_update_policy:boolean,has_delete_policy:boolean,has_legacy_admin_access_policy:boolean'),
    (12, 'gridex_db4b_customer_registry_visibility_v', 'v', 'id:uuid,company_id:uuid,company_name:text,customer_number:text,full_name:text,email:text,phone:text,personal_number:text,source:text,status:text,created_at:timestamp with time zone,registry_visibility:text'),
    (13, 'gridex_debug_batch2_tenant_policy_gaps_v', 'v', 'table_name:text,rls_status:text,missing_select_policy:boolean,missing_insert_policy:boolean,missing_update_policy:boolean'),
    (14, 'gridex_debug_step1_2_schema_alignment_v', 'v', 'table_name:text,exists_in_db:boolean,rls_enabled:boolean,check_status:text'),
    (15, 'gridex_rbac_tenant_audit_summary', 'v', 'area:text,total_rows:bigint,blocked_rows:bigint'),
    (16, 'gridex_runtime_capabilities_v', 'v', 'is_ready:boolean,evaluated_at:timestamp with time zone'),
    (17, 'gridex_sensitive_action_audit_coverage_v', 'v', 'action_area:text,audited_table:text,audit_required:boolean'),
    (18, 'gridex_tenant_runtime_readiness', 'v', 'company_id:uuid,company_name:text,org_number:text,company_status:text,tenant_ediel_id:text,operating_environment:text,has_active_actor_profile:boolean,has_active_route:boolean,readiness_status:text'),
    (19, 'gridex_user_auth_integrity_v', 'v', 'company_id:uuid,user_id:uuid,email:text,has_auth_user:boolean,has_user_profile:boolean,has_company_membership:boolean,has_user_role:boolean,membership_status:text,user_role_status:text,user_role_is_active:boolean,latest_seen_at:timestamp with time zone'),
    (20, 'metering_billing_audit_overview', 'v', 'company_id:uuid,company_name:text,company_status:text,total_metering_values:integer,current_metering_values:integer,replaced_metering_values:integer,total_billing_underlays:integer,ready_underlays:integer,blocked_underlays:integer,total_partner_exports:integer,latest_activity_at:timestamp with time zone'),
    (21, 'platform_grid_owner_readiness_v', 'v', 'grid_owner_id:uuid,grid_owner_name:text,grid_owner_ediel_id:text,grid_owner_svk_id:text,market_actor_id:uuid,actor_name:text,actor_status:text,actor_match_status:text,actor_ediel_id:text,actor_eic:text,actor_svk_id:text,active_grid_area_count:bigint,has_grid_owner_role:boolean,has_prodat_route:boolean,has_utilts_route:boolean,has_active_prodat_route:boolean,has_active_utilts_route:boolean,readiness_status:text'),
    (22, 'access_logs', 'r', 'id:uuid!,user_id:uuid,route:text,action:text,metadata:jsonb,created_at:timestamp with time zone!,company_id:uuid'),
    (23, 'billing_disputes', 'r', 'id:uuid!,company_id:uuid!,customer_id:uuid,customer_number:text,invoice_export_item_id:uuid,provider:text!,provider_invoice_id:text,provider_debtor_id:text,status:text!,reason:text,amount_ex_vat:numeric,vat_amount:numeric,amount_inc_vat:numeric,evidence_snapshot:jsonb!,metadata:jsonb!,received_at:timestamp with time zone!,resolved_at:timestamp with time zone,created_at:timestamp with time zone!,updated_at:timestamp with time zone!'),
    (24, 'customer_external_auth_links', 'r', 'id:uuid!,company_id:uuid!,customer_id:uuid!,provider:text!,external_auth_user_id:uuid!,external_email:text,customer_number:text,is_active:boolean!,verified_at:timestamp with time zone,match_method:text!,metadata:jsonb!,created_at:timestamp with time zone!,updated_at:timestamp with time zone!'),
    (25, 'customer_notes', 'r', 'id:uuid!,customer_id:uuid!,note:text!,is_internal:boolean!,created_by:uuid,created_at:timestamp with time zone!'),
    (26, 'data_quality_findings', 'r', 'id:uuid!,company_id:uuid,entity_type:text!,entity_id:text!,customer_id:uuid,issue_key:text!,severity:text!,status:text!,message:text!,evidence:jsonb!,detected_at:timestamp with time zone!,resolved_at:timestamp with time zone,resolved_by:uuid,metadata:jsonb!,created_at:timestamp with time zone!,updated_at:timestamp with time zone!'),
    (27, 'document_parse_jobs', 'r', 'id:uuid!,company_id:uuid!,customer_id:uuid,document_ai_extraction_id:uuid,storage_path:text,source_file_sha256:text,mime_type:text,parser_vendor:text,parser_version:text,status:text!,review_status:text!,payload:jsonb!,error_message:text,created_at:timestamp with time zone!,updated_at:timestamp with time zone!,created_by:uuid,updated_by:uuid'),
    (28, 'ediel_ai_list_jobs', 'r', 'id:uuid!,list_type:text!,environment:text!,sender_ediel_id:character varying(5)!,receiver_ediel_id:character varying(5)!,from_date:date,to_date:date,status:text!,file_name:text,file_path:text,file_payload:text,validation_report:jsonb!,notes:text,created_at:timestamp with time zone!,updated_at:timestamp with time zone!,created_by:uuid,updated_by:uuid'),
    (29, 'ediel_file_exchange_runs', 'r', 'id:uuid!,direction:text!,exchange_type:text!,status:text!,started_at:timestamp with time zone!,completed_at:timestamp with time zone,message_count:integer!,error_count:integer!,payload:jsonb!,failure_reason:text,created_by:uuid'),
    (30, 'platform_session_revocations', 'r', 'id:uuid!,user_id:uuid!,revoked_by:uuid,reason:text,revoked_at:timestamp with time zone!,metadata:jsonb!');

DO $p11_drop_preflight$
DECLARE
  e record;
  v_oid oid;
  v_kind "char";
  v_owner text;
  v_cols text;
  v_rows bigint;
  v_dep text;
  v_set oid[];
BEGIN
  SELECT coalesce(array_agg(to_regclass('public.' || quote_ident(x.name))) FILTER (WHERE to_regclass('public.' || quote_ident(x.name)) IS NOT NULL), ARRAY[]::oid[])
    INTO v_set FROM p11_drop_expected x;

  FOR e IN SELECT * FROM p11_drop_expected ORDER BY ord LOOP
    v_oid := to_regclass('public.' || quote_ident(e.name));
    CONTINUE WHEN v_oid IS NULL;

    SELECT c.relkind, pg_get_userbyid(c.relowner),
           (SELECT string_agg(a.attname || ':' || format_type(a.atttypid, a.atttypmod) || CASE WHEN a.attnotnull THEN '!' ELSE '' END, ',' ORDER BY a.attnum)
              FROM pg_attribute a WHERE a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped)
      INTO v_kind, v_owner, v_cols
      FROM pg_class c WHERE c.oid = v_oid;

    IF v_kind <> e.kind THEN
      RAISE EXCEPTION 'p11_drop_shape_mismatch: % har typ %, väntade %', e.name, v_kind, e.kind;
    END IF;
    IF v_owner <> 'postgres' THEN
      RAISE EXCEPTION 'p11_drop_shape_mismatch: % ägs av %, väntade postgres', e.name, v_owner;
    END IF;
    IF v_cols IS DISTINCT FROM e.cols THEN
      RAISE EXCEPTION 'p11_drop_shape_mismatch: % kolumner [%] väntade [%]', e.name, v_cols, e.cols;
    END IF;

    IF e.kind = 'r' THEN
      EXECUTE format('SELECT count(*) FROM public.%I', e.name) INTO v_rows;
      IF v_rows <> 0 THEN
        RAISE EXCEPTION 'p11_drop_table_not_empty: % (% rader)', e.name, v_rows;
      END IF;
    END IF;

    -- Varje pg_depend-post som pekar på objektet måste ägas av ett objekt i mängden
    -- (egna constraints, index, triggrar, policyer, defaults, radtyp, egen vy-regel).
    SELECT d.classid::regclass::text || ':' || d.objid::text INTO v_dep
      FROM pg_depend d
     WHERE d.refclassid = 'pg_class'::regclass AND d.refobjid = v_oid
       AND d.deptype <> 'i'
       AND NOT coalesce(CASE d.classid
             WHEN 'pg_rewrite'::regclass    THEN (SELECT r.ev_class  FROM pg_rewrite r    WHERE r.oid = d.objid)
             WHEN 'pg_constraint'::regclass THEN (SELECT k.conrelid  FROM pg_constraint k WHERE k.oid = d.objid)
             WHEN 'pg_trigger'::regclass    THEN (SELECT t.tgrelid   FROM pg_trigger t    WHERE t.oid = d.objid)
             WHEN 'pg_policy'::regclass     THEN (SELECT p.polrelid  FROM pg_policy p     WHERE p.oid = d.objid)
             WHEN 'pg_attrdef'::regclass    THEN (SELECT ad.adrelid  FROM pg_attrdef ad   WHERE ad.oid = d.objid)
             WHEN 'pg_class'::regclass      THEN coalesce((SELECT i.indrelid FROM pg_index i WHERE i.indexrelid = d.objid),
                                                   CASE WHEN d.deptype = 'a' THEN v_oid END)
             WHEN 'pg_type'::regclass       THEN (SELECT ty.typrelid FROM pg_type ty      WHERE ty.oid = d.objid)
           END = ANY (v_set), false)
     LIMIT 1;
    IF v_dep IS NOT NULL THEN
      RAISE EXCEPTION 'p11_drop_has_dependent: % (%)', e.name, v_dep;
    END IF;

    -- Funktioner (även dynamisk SQL) som nämner objektet som eget ord.
    SELECT p.oid::regprocedure::text INTO v_dep
      FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
     WHERE n.nspname NOT IN ('pg_catalog', 'information_schema')
       AND p.prosrc ~ ('\m' || e.name || '\M')
     LIMIT 1;
    IF v_dep IS NOT NULL THEN
      RAISE EXCEPTION 'p11_drop_has_dependent: % nämns i funktionen %', e.name, v_dep;
    END IF;
  END LOOP;
END
$p11_drop_preflight$;

DO $p11_drop$
DECLARE
  e record;
BEGIN
  FOR e IN SELECT * FROM p11_drop_expected ORDER BY ord LOOP
    CONTINUE WHEN to_regclass('public.' || quote_ident(e.name)) IS NULL;
    IF e.kind = 'v' THEN
      EXECUTE format('DROP VIEW public.%I RESTRICT', e.name);
    ELSE
      EXECUTE format('DROP TABLE public.%I RESTRICT', e.name);
    END IF;
  END LOOP;

  IF to_regclass('public.platform_table_classification') IS NOT NULL THEN
    DELETE FROM public.platform_table_classification c
     USING p11_drop_expected x
     WHERE x.kind = 'r' AND c.table_name = x.name AND to_regclass('public.' || quote_ident(x.name)) IS NULL;
  END IF;
END
$p11_drop$;

COMMIT;
