create schema private;create schema extensions;create schema gridex_first_z03;create schema gridex_ediel_readiness;
CREATE FUNCTION public.gridex_new_public_resource_reference(p_prefix text) RETURNS text
    LANGUAGE sql
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
  select lower(regexp_replace(coalesce(p_prefix, 'resource'), '[^a-z0-9_]', '_', 'g'))
    || '_' || replace(gen_random_uuid()::text, '-', '');
$$;
create table public.contract_offers(id uuid,company_id uuid,name text,slug text,status text,contract_type text,campaign_name text,campaign_code text,campaign_version text,price_version text,terms_version text,offer_version text,terms_document_url text,version_snapshot jsonb,max_customers integer,discount_value numeric,discount_unit text,start_fee_sek numeric,admin_fee_sek numeric,break_fee_sek numeric,vat_rate numeric,description text,fixed_price_ore_per_kwh numeric,spot_markup_ore_per_kwh numeric,variable_fee_ore_per_kwh numeric,monthly_fee_sek numeric,green_fee_mode text,green_fee_value numeric,default_binding_months integer,default_notice_months integer,optional_fee_lines jsonb,is_active boolean,valid_from date,valid_to date,created_at timestamp with time zone,updated_at timestamp with time zone,created_by uuid,updated_by uuid,version_number integer,published_at timestamp with time zone,archived_at timestamp with time zone,last_price_change_at timestamp with time zone,pricing_components jsonb,billing_validation_rules jsonb,price_plan_id uuid,price_plan_version_id uuid,price_book_id uuid,commercial_snapshot jsonb,customer_type text,automatic_renewal boolean,power_of_attorney_required boolean,legal_bundle_id uuid,contract_product_id uuid,contract_product_version_id uuid,legal_bundle_version_id uuid,invoice_fee_sek numeric,version_series_id uuid,supersedes_offer_id uuid,superseded_at timestamp with time zone,lifecycle_status text,discount_months integer,discount_calculation_base text,discount_starts_on_mode text,automatic_renewal_term_months integer,power_of_attorney_mode text,closed_at timestamp with time zone,closed_by uuid,close_reason text,energy_direction text,copied_from_contract_offer_id uuid);
create table public.contract_price_options(id uuid,company_id uuid,contract_product_version_id uuid,price_plan_version_id uuid,option_reference text,option_code text,customer_name text,internal_description text,contract_type text,binding_months integer,notice_months integer,auto_renew_enabled boolean,renewal_term_months integer,valid_from date,valid_to date,earliest_start_date date,latest_start_date date,status text,sort_order integer,version_number integer,metadata jsonb,created_at timestamp with time zone,created_by uuid,contract_publication_version_id uuid,customer_type text,is_default boolean,selection_required boolean);
create table public.contract_price_option_area_prices(id uuid,company_id uuid,contract_price_option_id uuid,price_plan_version_id uuid,price_row_reference text,price_area text,amount numeric,unit text,vat_treatment text,valid_from date,valid_to date,metadata jsonb,created_at timestamp with time zone,created_by uuid,status text);
create table public.contract_product_versions(id uuid,contract_product_id uuid,version_number integer,customer_type text,contract_type text,pricing_model text,price_plan_id uuid,price_plan_version_id uuid,binding_months integer,notice_months integer,price_areas text[],start_rules jsonb,campaign_rules jsonb,automatic_renewal boolean,power_of_attorney_required boolean,withdrawal_rules jsonb,required_legal_modules text[],commercial_snapshot jsonb,content_sha256 text,status text,approved_at timestamp with time zone,approved_by uuid,locked_at timestamp with time zone,created_by uuid,created_at timestamp with time zone,energy_direction text,supersedes_contract_product_version_id uuid,correction_reason text,audit_metadata jsonb);
create table public.contract_publication_versions(id uuid,contract_publication_id uuid,version_number integer,contract_product_version_id uuid,price_plan_id uuid,price_plan_version_id uuid,price_book_id uuid,legal_bundle_version_id uuid,legacy_public_contract_offer_id uuid,customer_type text,channel text,valid_from timestamp with time zone,valid_to timestamp with time zone,publication_snapshot jsonb,offer_reference text,content_sha256 text,status text,published_at timestamp with time zone,locked_at timestamp with time zone,created_by uuid,created_at timestamp with time zone,energy_direction text);
create table public.tenant_contract_assignments(id uuid,company_id uuid,contract_product_version_id uuid,internal_sales_allowed boolean,website_publication_allowed boolean,status text,legal_mode text,valid_from date,valid_to date,assigned_by uuid,created_at timestamp with time zone,updated_at timestamp with time zone,api_publication_allowed boolean);
create table public.contract_publications(id uuid,assignment_id uuid,channel text,status text,created_by uuid,created_at timestamp with time zone,updated_at timestamp with time zone);
create table public.customers(id uuid,company_id uuid,customer_type text,status text,first_name text,last_name text,full_name text,company_name text,personal_number text,normalized_personal_number text,org_number text,normalized_org_number text,email text,normalized_email text,phone text,normalized_phone text,preferred_language text,source text,customer_number text,apartment_number text,metadata jsonb,created_at timestamp with time zone,updated_at timestamp with time zone,created_by uuid,updated_by uuid,identity_number text,organization_number text,name text,onboarding_status text,activated_at timestamp with time zone,ended_at timestamp with time zone,acquisition_channel text,campaign_id uuid,sales_agent_id uuid,partner_id uuid,onboarding_issues jsonb,next_action text,ready_for_billing_at timestamp with time zone,intake_status text,intake_missing_fields text[],intake_quality_score integer,intake_warnings text[],is_test_data boolean,archived_at timestamp with time zone,archived_by uuid,archive_reason text,anonymized_at timestamp with time zone,anonymized_by uuid,data_retention_note text,external_customer_id text,customer_reference text,billing_street text,billing_postal_code text,billing_city text,billing_country text,active_sites integer,pending_sites integer,blocked_sites integer,latest_customer_action text,process_summary jsonb,invoice_email text,billing_profile_revision integer,moved_out_at date,lifecycle_closed_at timestamp with time zone,lifecycle_closed_by uuid,lifecycle_status_reason text,legal_hold boolean,legal_hold_reason text,possible_duplicate boolean,duplicate_review_status text,merge_status text,merged_into_customer_id uuid,merged_at timestamp with time zone,merged_by uuid,legal_identity_key text);
create table public.customer_sites(id uuid,company_id uuid,customer_id uuid,site_name text,facility_id text,normalized_facility_id text,site_type text,status text,grid_owner_id uuid,price_area_code text,move_in_date date,move_out_date date,closed_at timestamp with time zone,closed_reason text,annual_consumption_kwh numeric,annual_production_kwh numeric,current_supplier_name text,current_supplier_org_number text,street text,care_of text,postal_code text,city text,country text,moved_from_street text,moved_from_postal_code text,moved_from_city text,moved_from_supplier_name text,internal_notes text,metadata jsonb,created_at timestamp with time zone,updated_at timestamp with time zone,created_by uuid,updated_by uuid,customer_site_id uuid,address text,grid_area_code text,grid_owner_ediel_id text,bidding_zone_code text,municipality text,selected_grid_owner_id uuid,data_quality_status text,missing_data_status text,onboarding_status text,onboarding_issues jsonb,next_action text,resolution_id uuid,resolution_status text,resolution_confidence numeric,latitude numeric,longitude numeric,sweref99_x numeric,sweref99_y numeric,facility_data_verified_at timestamp with time zone,facility_data_status text,facility_data_last_error text,facility_data_last_error_code text,protected_identity boolean,is_test_data boolean,archived_at timestamp with time zone,archived_by uuid,archive_reason text,customer_number text,external_customer_id text,apartment_number text,address_normalized text,address_hash text,address_source text,address_source_reference text,address_received_at timestamp with time zone,address_verified_at timestamp with time zone,address_verified_by uuid,address_verification_method text,address_confidence numeric,address_status text,address_quality_warnings jsonb,address_quality_status text,current_supplier_ediel_id text,facility_reference text,is_active boolean,current_supplier_id uuid,current_supplier_unknown boolean,current_supplier_contract_status text,current_supplier_contract_end_date date,current_supplier_notice_period text,current_supplier_termination_fee numeric,current_supplier_response_status text);
create table public.metering_points(id uuid,company_id uuid,customer_id uuid,site_id uuid,meter_point_id text,metering_point_id text,normalized_metering_point_id text,site_facility_id text,ediel_reference text,status text,measurement_type text,reading_frequency text,grid_owner_id uuid,price_area_code text,start_date date,end_date date,closed_at timestamp with time zone,closed_reason text,is_settlement_relevant boolean,metadata jsonb,created_at timestamp with time zone,updated_at timestamp with time zone,created_by uuid,updated_by uuid,customer_site_id uuid,grid_area_code text,grid_owner_ediel_id text,meter_number text,settlement_method text,product_direction text,bidding_zone_code text,metering_method text,estimated_annual_consumption_kwh numeric,consumption_profile_id uuid,data_quality_status text,verification_status text,onboarding_status text,onboarding_issues jsonb,next_action text,facility_data_verified_at timestamp with time zone,facility_data_status text,facility_data_last_error text,facility_data_last_error_code text,is_test_data boolean,archived_at timestamp with time zone,archived_by uuid,archive_reason text,ediel_metering_point_id text,customer_number text,external_customer_id text,anlage_id text,grid_owner_name text,price_area text,energy_resolution_id uuid,resolution_source text,resolution_confidence numeric,resolution_status text,resolved_at timestamp with time zone,geodata_version text,metering_type text,installation_date date,consumption_point_reference text,consumption_metering_point_id uuid);
create table public.price_components(id uuid,company_id uuid,price_plan_version_id uuid,campaign_version_id uuid,contract_price_snapshot_id uuid,component_type text,name text,description text,calculation_type text,amount numeric,unit text,vat_applicable boolean,invoice_line_visible boolean,periodization_mode text,priority integer,valid_from date,valid_to date,status text,metadata jsonb,created_at timestamp with time zone,created_by uuid,unit_display_label text,unit_conversion_basis text,external_component_code text,updated_at timestamp with time zone,website_card_visible boolean,calculation_base text,calculation_inclusion text,website_summary_visible boolean,component_reference text,component_code text,customer_name text,internal_name text,selection_policy text,default_selected boolean,customer_can_deselect boolean,admin_must_select boolean,informational_only boolean,lifecycle text,periodization_rule text,invoice_line_name text,accounting_classification text,vat_treatment text,website_published boolean,conditions jsonb);
create table public.legal_bundle_versions(id uuid,company_id uuid,contract_product_version_id uuid,legacy_legal_bundle_id uuid,version_number integer,legal_mode text,rendered_snapshot jsonb,unresolved_variables text[],content_sha256 text,status text,published_at timestamp with time zone,locked_at timestamp with time zone,created_by uuid,created_at timestamp with time zone,tenant_legal_profile_snapshot jsonb,tenant_legal_profile_sha256 text);
create table public.companies(id uuid,name text,slug text,company_slug text,org_number text,normalized_org_number text,status text,is_active boolean,is_paused boolean,paused_at timestamp with time zone,paused_by uuid,pause_reason text,ediel_id text,default_environment text,metadata jsonb,created_at timestamp with time zone,updated_at timestamp with time zone,created_by uuid,updated_by uuid,primary_contact_email text,primary_contact_name text,phone text,website text,status_reason text,suspended_at timestamp with time zone,suspended_by uuid,archived_at timestamp with time zone,archived_by uuid,deletion_requested_at timestamp with time zone,deletion_requested_by uuid,reactivated_at timestamp with time zone,reactivated_by uuid,billing_contact_email text,support_email text,address_line_1 text,address_line_2 text,postal_code text,city text,country_code text,actor_role text,sender_sub_address text,ediel_mailbox text,operating_environment text,branding jsonb,billing_settings jsonb,production_status text,live_ediel_enabled boolean,live_approved_by uuid,live_approved_at timestamp with time zone,live_blocked_reason text,contact_person jsonb,technical_contact jsonb,operations_contact jsonb,billing_contact jsonb,test_readiness_status text,production_readiness_status text,ediel_production_status text,ediel_production_enabled boolean,ediel_production_enabled_at timestamp with time zone,ediel_production_enabled_by uuid,ediel_production_paused_at timestamp with time zone,ediel_production_paused_by uuid,ediel_production_pause_reason text,ediel_first_live_send_approved_at timestamp with time zone,ediel_first_live_send_approved_by uuid,ediel_primary_actor_setting_id uuid,ediel_primary_production_route_profile_id uuid,ediel_primary_test_route_profile_id uuid,external_tenant_reference text,organization_number text,ediel_production_shadow_mode boolean,ediel_production_shadow_enabled_at timestamp with time zone,ediel_production_shadow_enabled_by uuid,contract_number_prefix text,application_number_prefix text,customer_number_prefix text,production_ediel_id text,production_sender_sub_address text,production_application_reference text,production_mailbox text,production_counterparty_ediel_id text,ediel_route_resolution_mode text,ediel_shared_transport_mode text,ediel_customer_intake_edifact_mode text,ediel_manual_receiver_locked boolean,ediel_go_live_notes text,billing_automation_enabled boolean,invoice_export_enabled boolean,invoice_export_target_system text,invoice_export_format text,outbound_frozen boolean,outbound_frozen_at timestamp with time zone,outbound_freeze_reason text,outbound_frozen_channels text[],legal_name text,vat_number text,customer_service_hours text,complaints_contact_name text,complaints_email text,complaints_phone text,complaints_address_line_1 text,complaints_address_line_2 text,complaints_postal_code text,complaints_city text,complaints_country_code text,complaints_description text,data_protection_contact_name text,data_protection_email text,data_protection_phone text,data_protection_address_line_1 text,data_protection_address_line_2 text,data_protection_postal_code text,data_protection_city text,data_protection_country_code text,billing_contact_phone text,billing_address_line_1 text,billing_address_line_2 text,billing_postal_code text,billing_city text,billing_country_code text,billing_terms_summary text,dispute_resolution_override jsonb,closed_at timestamp with time zone,closed_by uuid,closure_reason text,lifecycle_state_version bigint,lifecycle_last_transition_at timestamp with time zone,lifecycle_last_transition_by uuid,lifecycle_last_idempotency_key text,customer_portal_url text,test_ediel_id text,test_sender_sub_address text,test_mailbox text,test_application_reference text,test_counterparty_ediel_id text,lifecycle_status text,industry text,brp_ediel_id text,billing_provider_environment text,market_role text,brp_name text,brp_status text,esett_status text,technical_contact_name text,technical_contact_email text,white_label_platform_id uuid,legal_company_id uuid);
create table public.ediel_production_state(company_id uuid,state text,configuration_snapshot_id uuid,readiness_check_id uuid,dry_run_id uuid,state_version bigint,approved_by uuid,approved_at timestamp with time zone,paused_by uuid,paused_at timestamp with time zone,pause_reason text,blocked_reason text,first_live_send_approved_by uuid,first_live_send_approved_at timestamp with time zone,last_idempotency_key text,created_at timestamp with time zone,updated_at timestamp with time zone);
CREATE TABLE public.customer_contracts (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    company_id uuid NOT NULL,
    customer_id uuid NOT NULL,
    site_id uuid,
    metering_point_id uuid,
    customer_site_id uuid,
    contract_offer_id uuid,
    source_type text DEFAULT 'manual_override'::text NOT NULL,
    status text DEFAULT 'draft'::text NOT NULL,
    contract_name text DEFAULT 'Elavtal'::text NOT NULL,
    contract_type text DEFAULT 'variable_monthly'::text NOT NULL,
    campaign_name text,
    campaign_code text,
    campaign_version text,
    price_version text,
    terms_version text,
    contract_version text DEFAULT 'v1'::text NOT NULL,
    signed_version text,
    terms_signed_version text,
    version_snapshot jsonb DEFAULT '{}'::jsonb NOT NULL,
    start_status text DEFAULT 'start_date_missing'::text NOT NULL,
    old_supplier_start_at date,
    grid_owner_confirmed_start_at date,
    ediel_confirmed_start_at date,
    export_blocked boolean DEFAULT false NOT NULL,
    export_block_reason text,
    price_snapshot jsonb DEFAULT '{}'::jsonb,
    campaign_snapshot jsonb DEFAULT '{}'::jsonb,
    billing_ready_status text,
    billing_blocker_reasons jsonb DEFAULT '[]'::jsonb,
    withdrawal_requested_at timestamp with time zone,
    rejected_reason text,
    fixed_price_ore_per_kwh numeric,
    spot_markup_ore_per_kwh numeric,
    variable_fee_ore_per_kwh numeric,
    monthly_fee_sek numeric,
    green_fee_mode text DEFAULT 'none'::text NOT NULL,
    green_fee_value numeric,
    binding_months integer,
    notice_months integer,
    optional_fee_lines jsonb DEFAULT '[]'::jsonb NOT NULL,
    starts_at date,
    expected_start_at date,
    confirmed_start_at date,
    actual_start_at date,
    start_date_source text,
    ends_at date,
    signed_at timestamp with time zone,
    termination_notice_date date,
    termination_reason text,
    auto_renew_enabled boolean DEFAULT false NOT NULL,
    auto_renew_term_months integer,
    override_reason text,
    invoice_recipient text,
    invoice_email text,
    invoice_reference text,
    billing_street text,
    billing_postal_code text,
    billing_city text,
    billing_country text DEFAULT 'SE'::text NOT NULL,
    billing_address_same_as_site boolean DEFAULT true NOT NULL,
    billing_level text DEFAULT 'customer'::text NOT NULL,
    consolidated_invoice boolean DEFAULT false NOT NULL,
    metadata jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    created_by uuid,
    updated_by uuid,
    requested_start_mode text DEFAULT 'earliest_possible'::text NOT NULL,
    calculated_earliest_start_date date,
    price_area_used text,
    grid_area_code_used text,
    resolution_status text,
    onboarding_status text,
    onboarding_issues jsonb DEFAULT '[]'::jsonb NOT NULL,
    requested_start_date date,
    confirmed_start_date date,
    actual_start_date date,
    agreement_channel text,
    contract_number text,
    price_plan_id uuid,
    price_plan_version_id uuid,
    invoice_fee_sek numeric,
    markup_ore_per_kwh numeric,
    contract_price_snapshot_id uuid,
    legal_acceptance_snapshot jsonb DEFAULT '{}'::jsonb NOT NULL,
    legal_readiness_status text DEFAULT 'pending'::text NOT NULL,
    legal_readiness_reasons jsonb DEFAULT '[]'::jsonb NOT NULL,
    application_snapshot jsonb DEFAULT '{}'::jsonb NOT NULL,
    website_application_id uuid,
    legal_bundle_id uuid,
    price_book_id uuid,
    snapshot_quality text,
    snapshot_hash text,
    billing_blocked_reason text,
    customer_number text,
    external_customer_id text,
    public_contract_offer_id uuid,
    offer_reference text,
    legal_versions_snapshot jsonb DEFAULT '[]'::jsonb NOT NULL,
    signature_snapshot jsonb DEFAULT '{}'::jsonb NOT NULL,
    signature_snapshot_sha256 text,
    signed_ip_hash text,
    signed_user_agent text,
    contract_product_id uuid,
    contract_product_version_id uuid,
    contract_publication_version_id uuid,
    legal_bundle_version_id uuid,
    commercial_snapshot jsonb DEFAULT '{}'::jsonb NOT NULL,
    legal_snapshot jsonb DEFAULT '{}'::jsonb NOT NULL,
    document_sha256 text,
    locked_at timestamp with time zone,
    tenant_communication_snapshot jsonb DEFAULT '{}'::jsonb NOT NULL,
    tenant_communication_snapshot_sha256 text,
    tenant_legal_party_snapshot jsonb DEFAULT '{}'::jsonb NOT NULL,
    lifecycle_stage text DEFAULT 'agreement_ready'::text NOT NULL,
    billing_eligible_at timestamp with time zone,
    billing_eligibility_source text,
    quote_reference text,
    energy_direction text DEFAULT 'consumption'::text NOT NULL,
    ended_at timestamp with time zone,
    status_reason_code text,
    customer_contract_reference text DEFAULT public.gridex_new_public_resource_reference('contract'::text) NOT NULL,
    discount_value numeric,
    discount_unit text,
    start_fee_sek numeric,
    admin_fee_sek numeric,
    break_fee_sek numeric,
    vat_rate numeric DEFAULT 0.25,
    is_distance_agreement boolean DEFAULT false NOT NULL,
    withdrawal_information_sent_at timestamp with time zone,
    withdrawal_deadline_at timestamp with time zone,
    billing_blocked_by_case_id uuid,
    termination_notice_received_at timestamp with time zone,
    CONSTRAINT customer_contracts_billing_identity_check CHECK (((billing_eligible_at IS NULL) OR ((contract_price_snapshot_id IS NOT NULL) AND (contract_product_version_id IS NOT NULL) AND (contract_publication_version_id IS NOT NULL) AND (price_area_used = ANY (ARRAY['SE1'::text, 'SE2'::text, 'SE3'::text, 'SE4'::text])) AND (NULLIF(snapshot_hash, ''::text) IS NOT NULL)))),
    CONSTRAINT customer_contracts_contract_type_check CHECK ((contract_type = ANY (ARRAY['fixed'::text, 'variable'::text, 'variable_spot'::text, 'variable_monthly'::text, 'variable_hourly'::text, 'variable_quarterly'::text, 'hourly_spot'::text, 'spot'::text, 'portfolio'::text, 'mixed'::text, 'manual_override'::text]))),
    CONSTRAINT customer_contracts_energy_direction_check CHECK ((energy_direction = ANY (ARRAY['consumption'::text, 'production'::text]))),
    CONSTRAINT customer_contracts_green_fee_mode_check CHECK ((green_fee_mode = ANY (ARRAY['none'::text, 'sek_month'::text, 'ore_per_kwh'::text]))),
    CONSTRAINT customer_contracts_invoice_fee_nonnegative CHECK (((invoice_fee_sek IS NULL) OR (invoice_fee_sek >= (0)::numeric))),
    CONSTRAINT customer_contracts_lifecycle_stage_check CHECK ((lifecycle_stage = ANY (ARRAY['agreement_ready'::text, 'agreement_signed'::text, 'facility_data_ready'::text, 'switch_data_ready'::text, 'switch_ready'::text, 'billing_ready'::text, 'active'::text]))),
    CONSTRAINT customer_contracts_requested_start_mode_check CHECK ((requested_start_mode = ANY (ARRAY['earliest_possible'::text, 'specific_date'::text]))),
    CONSTRAINT customer_contracts_source_type_check CHECK (((source_type IS NULL) OR (source_type = ANY (ARRAY['catalog'::text, 'manual_override'::text, 'manual'::text, 'admin'::text, 'api'::text, 'external_website'::text, 'website_application'::text, 'website_application_review'::text, 'customer_portal'::text, 'import'::text, 'migration'::text, 'system'::text])))),
    CONSTRAINT customer_contracts_status_check CHECK ((status = ANY (ARRAY['draft'::text, 'pending_signature'::text, 'signature_failed'::text, 'signed'::text, 'active'::text, 'terminated'::text, 'cancelled'::text, 'expired'::text]))),
    CONSTRAINT customer_contracts_termination_reason_check CHECK (((termination_reason IS NULL) OR (termination_reason = ANY (ARRAY['switch_supplier'::text, 'stop_supply'::text, 'move_out'::text, 'manual_override'::text, 'other'::text, 'supplier_switch'::text, 'supply_end'::text, 'customer_withdrawal'::text, 'customer_request'::text]))))
);
CREATE TABLE public.contract_price_snapshots (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    company_id uuid NOT NULL,
    contract_id uuid NOT NULL,
    customer_id uuid,
    price_plan_version_id uuid,
    campaign_version_id uuid,
    pricing_model text DEFAULT 'spot'::text NOT NULL,
    base_price_components_snapshot jsonb DEFAULT '[]'::jsonb NOT NULL,
    price_components_snapshot jsonb DEFAULT '[]'::jsonb NOT NULL,
    snapshot_json jsonb DEFAULT '{}'::jsonb NOT NULL,
    valid_from date,
    valid_to date,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    contract_number text,
    customer_number text,
    source text DEFAULT 'pricing_engine'::text NOT NULL,
    public_contract_offer_id uuid,
    public_price_text text,
    terms_url text,
    spot_weight_percent numeric,
    portfolio_weight_percent numeric,
    fixed_weight_percent numeric,
    price_book_id uuid,
    price_plan_id uuid,
    legal_bundle_id uuid,
    snapshot_hash text NOT NULL,
    snapshot_quality text,
    price_book_hash text,
    accepted_request_id text,
    accepted_trace_id text,
    snapshot_schema_version text,
    quote_reference text,
    quote_hash text,
    price_option_reference text,
    area_price_reference text,
    invoice_delivery_method text,
    selected_component_references text[] DEFAULT '{}'::text[] NOT NULL,
    CONSTRAINT contract_price_snapshots_snapshot_hash_sha256_check CHECK ((snapshot_hash ~ '^[0-9a-f]{64}$'::text))
);
alter table public.contract_publications add unique(assignment_id,channel);
create function extensions.digest(bytea,text) returns bytea language sql as $$select sha256($1) where $2='sha256'$$;
create function public.gridex_contract_actor_has_permission(uuid,text) returns boolean language sql as $$select $1='00000000-0000-4000-8000-000000000003'::uuid and $2='contracts.create'$$;
create or replace function private.gridex_normalize_fixed_area_snapshot_v1(p_snapshot jsonb)
returns jsonb
language sql
immutable
security invoker
set search_path to 'pg_catalog'
as $$
with input as (
  select coalesce(p_snapshot,'{}'::jsonb) s,
         upper(nullif(coalesce(p_snapshot->>'price_area',p_snapshot->>'priceArea'),'')) selected_area
), arrays as (
  select s,selected_area,
         case
           when jsonb_typeof(s->'base_price_components_snapshot')='array' then s->'base_price_components_snapshot'
           when jsonb_typeof(s->'base_components')='array' then s->'base_components'
           else null
         end arr
  from input
), elems as (
  select a.s,a.selected_area,e.value,e.ord,
         lower(coalesce(e.value->>'source_type',e.value->>'sourceType','')) source_type,
         upper(nullif(coalesce(e.value->>'price_area',e.value->>'priceArea'),'')) component_area
  from arrays a
  left join lateral jsonb_array_elements(coalesce(a.arr,'[]'::jsonb)) with ordinality e(value,ord) on true
), selected_fixed as (
  select min(ord) ord
  from elems
  where source_type='fixed'
    and component_area=selected_area
    and selected_area in ('SE1','SE2','SE3','SE4')
), kept as (
  select e.*
  from elems e cross join selected_fixed f
  where e.value is not null
    and (
      e.source_type<>'fixed'
      or e.component_area is null
      or (e.component_area=e.selected_area and e.ord=f.ord)
    )
), rebuilt as (
  select coalesce(jsonb_agg(value order by ord),'[]'::jsonb) arr
  from kept
)
select case
  when p_snapshot is null then '{}'::jsonb
  when coalesce((select selected_area from arrays),'') not in ('SE1','SE2','SE3','SE4')
       or (select arr from arrays) is null then p_snapshot
  else
    (p_snapshot || jsonb_build_object('base_price_components_snapshot',(select arr from rebuilt)))
    || case when p_snapshot ? 'base_components'
            then jsonb_build_object('base_components',(select arr from rebuilt))
            else '{}'::jsonb end
end;
$$;
CREATE FUNCTION public.gridex_assert_contract_permission(p_actor_user_id uuid, p_permission text) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'auth', 'pg_temp'
    AS $$
begin
  if not public.gridex_contract_actor_has_permission(p_actor_user_id,p_permission) then
    raise exception using errcode='42501',message='contract_permission_denied:'||coalesce(p_permission,'unknown');
  end if;
end $$;
CREATE FUNCTION public.gridex_ensure_internal_contract_publication(p_company_id uuid, p_contract_offer_id uuid, p_actor_user_id uuid DEFAULT NULL::uuid) RETURNS uuid
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'extensions', 'pg_temp'
    AS $$
declare
  o public.contract_offers%rowtype; v_assignment_id uuid; v_publication_id uuid; v_version_id uuid;
  v_snapshot jsonb; v_hash text; v_number integer; v_status text; v_offer_reference text;
  v_published public.contract_publication_versions%rowtype;
begin
  select * into o from public.contract_offers
  where id=p_contract_offer_id and company_id=p_company_id for update;
  if not found then raise exception using errcode='P0002',message='internal_contract_offer_not_found'; end if;

  if o.contract_product_version_id is null or o.legal_bundle_version_id is null or o.price_plan_version_id is null then
    perform public.gridex_sync_internal_offer_to_canonical(o.id);
    select * into o from public.contract_offers where id=o.id;
  end if;
  if o.contract_product_version_id is null or o.legal_bundle_version_id is null or o.price_plan_version_id is null then
    raise exception using errcode='23514',message='internal_offer_not_canonical_ready';
  end if;

  v_status:=case when o.is_active and o.status='active' then 'published' else 'draft' end;

  select id into v_assignment_id from public.tenant_contract_assignments
  where company_id=p_company_id and contract_product_version_id=o.contract_product_version_id
  order by created_at desc limit 1;

  if v_assignment_id is null then
    insert into public.tenant_contract_assignments(
      company_id,contract_product_version_id,internal_sales_allowed,website_publication_allowed,status,legal_mode,valid_from,valid_to,assigned_by
    ) values(
      p_company_id,o.contract_product_version_id,true,false,
      case when o.is_active and o.status='active' then 'active' else 'paused' end,
      'ops_standard',o.valid_from,o.valid_to,p_actor_user_id
    ) returning id into v_assignment_id;
  end if;

  insert into public.contract_publications(assignment_id,channel,status,created_by)
  values(v_assignment_id,'internal',case when o.is_active and o.status='active' then 'published' else 'draft' end,p_actor_user_id)
  on conflict(assignment_id,channel) do update
    set status=excluded.status,updated_at=now()
  returning id into v_publication_id;

  -- Reuse an already published internal version (e.g. from
  -- gridex_publish_contract_channel) instead of publishing a second one. The
  -- upsert above holds the publication row lock until commit, so this
  -- read-check-insert is serialized with concurrent ensure and channel-publish
  -- calls; a waiter re-reads the committed published version (READ COMMITTED
  -- takes a fresh snapshot per statement). A mismatch raises and the whole
  -- call, including the upsert, is rolled back.
  if v_status='published' then
    select cpv.* into v_published from public.contract_publication_versions cpv
    where cpv.contract_publication_id=v_publication_id and cpv.status='published'
    order by cpv.version_number desc limit 1;
    if found then
      -- Same offer only: gridex_publish_contract_channel stores the offer as
      -- source_contract_offer_id, this function as legacy_contract_offer_id.
      -- contract_type has no version column; it is compared where the
      -- snapshot carries it (v1) and is otherwise fixed by the same offer id.
      if not (coalesce(v_published.publication_snapshot->>'source_contract_offer_id'=o.id::text,false)
              or coalesce(v_published.publication_snapshot->>'legacy_contract_offer_id'=o.id::text,false))
        or (v_published.publication_snapshot ? 'contract_type'
            and v_published.publication_snapshot->>'contract_type' is distinct from o.contract_type)
        or v_published.contract_product_version_id is distinct from o.contract_product_version_id
        or v_published.price_plan_id is distinct from o.price_plan_id
        or v_published.price_plan_version_id is distinct from o.price_plan_version_id
        or v_published.price_book_id is distinct from o.price_book_id
        or v_published.legal_bundle_version_id is distinct from o.legal_bundle_version_id
        or v_published.customer_type is distinct from coalesce(o.customer_type,'both')
        or v_published.channel is distinct from 'internal'
        or v_published.valid_from is distinct from o.valid_from::timestamptz
        or v_published.valid_to is distinct from o.valid_to::timestamptz then
        raise exception using errcode='P0001',message='internal_publication_republish_required',
          detail='published_version_id='||v_published.id::text;
      end if;
      return v_published.id;
    end if;
  end if;

  v_snapshot:=jsonb_strip_nulls(jsonb_build_object(
    'schema','gridex_internal_publication_v1',
    'company_id',p_company_id,
    'legacy_contract_offer_id',o.id,
    'contract_product_version_id',o.contract_product_version_id,
    'price_plan_id',o.price_plan_id,
    'price_plan_version_id',o.price_plan_version_id,
    'legal_bundle_version_id',o.legal_bundle_version_id,
    'name',o.name,
    'customer_type',o.customer_type,
    'contract_type',o.contract_type,
    'valid_from',o.valid_from,
    'valid_to',o.valid_to
  ));
  v_hash:=encode(digest(v_snapshot::text,'sha256'),'hex');
  select id into v_version_id
  from public.contract_publication_versions
  where contract_publication_id=v_publication_id and content_sha256=v_hash limit 1;

  if v_version_id is null then
    select coalesce(max(version_number),0)+1 into v_number
    from public.contract_publication_versions where contract_publication_id=v_publication_id;
    v_offer_reference:='internal_'||replace(o.id::text,'-','')||'_v'||v_number::text;
    insert into public.contract_publication_versions(
      contract_publication_id,version_number,contract_product_version_id,price_plan_id,price_plan_version_id,
      price_book_id,legal_bundle_version_id,legacy_public_contract_offer_id,customer_type,channel,
      valid_from,valid_to,publication_snapshot,offer_reference,content_sha256,status,
      published_at,locked_at,created_by
    ) values(
      v_publication_id,v_number,o.contract_product_version_id,o.price_plan_id,o.price_plan_version_id,
      o.price_book_id,o.legal_bundle_version_id,null,coalesce(o.customer_type,'both'),'internal',
      o.valid_from::timestamptz,o.valid_to::timestamptz,v_snapshot,v_offer_reference,v_hash,v_status,
      case when v_status='published' then now() end,case when v_status='published' then now() end,p_actor_user_id
    ) returning id into v_version_id;
  elsif v_status='published' then
    perform set_config('gridex.version_transition','on',true);
    update public.contract_publication_versions set status='published',published_at=coalesce(published_at,now()),locked_at=coalesce(locked_at,now())
    where id=v_version_id;
  end if;

  return v_version_id;
end $$;
CREATE FUNCTION public.gridex_create_internal_customer_contract_v1(p_company_id uuid, p_customer_id uuid, p_contract_offer_id uuid, p_site_id uuid, p_metering_point_id uuid, p_selection jsonb, p_contract jsonb, p_actor_user_id uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'private', 'extensions', 'pg_temp'
    AS $$
declare
  v_offer public.contract_offers%rowtype;
  v_option public.contract_price_options%rowtype;
  v_area public.contract_price_option_area_prices%rowtype;
  v_contract public.customer_contracts%rowtype;
  v_snapshot_id uuid;
  v_publication_version_id uuid;
  v_selected_refs text[];
  v_resolved_count integer;
  v_pricing_model text;
  v_snapshot jsonb;
begin
  perform public.gridex_assert_contract_permission(p_actor_user_id,'contracts.create');
  if p_selection->>'snapshot_schema'<>'gridex_contract_pricing_v6_selection'
    or jsonb_typeof(p_selection->'base_price_components_snapshot')<>'array'
    or jsonb_typeof(p_selection->'price_components_snapshot')<>'array'
    or nullif(p_selection->>'price_option_reference','') is null
    or nullif(p_selection->>'invoice_delivery_method','') is null then
    raise exception using errcode='22023',message='internal_contract_commercial_selection_incomplete';
  end if;
  if nullif(p_contract->>'signed_at','') is not null or coalesce(nullif(p_contract->>'status',''),'draft') in ('signed','active') then
    raise exception using errcode='23514',message='internal_contract_raw_signature_state_forbidden';
  end if;

  select offer.* into v_offer from public.contract_offers offer
  where offer.id=p_contract_offer_id and offer.company_id=p_company_id and offer.lifecycle_status='published' and offer.is_active for share;
  if not found then raise exception using errcode='P0002',message='internal_contract_offer_not_sellable'; end if;
  if not exists(select 1 from public.customers customer where customer.id=p_customer_id and customer.company_id=p_company_id) then
    raise exception using errcode='23514',message='internal_contract_customer_tenant_mismatch';
  end if;
  if p_site_id is not null and not exists(select 1 from public.customer_sites site where site.id=p_site_id and site.company_id=p_company_id and site.customer_id=p_customer_id) then
    raise exception using errcode='23514',message='internal_contract_site_tenant_mismatch';
  end if;
  if p_metering_point_id is not null and not exists(select 1 from public.metering_points point where point.id=p_metering_point_id and point.company_id=p_company_id and (p_site_id is null or point.site_id=p_site_id)) then
    raise exception using errcode='23514',message='internal_contract_metering_point_tenant_mismatch';
  end if;

  select option_row.* into v_option from public.contract_price_options option_row
  where option_row.company_id=p_company_id and option_row.contract_product_version_id=v_offer.contract_product_version_id
    and option_row.price_plan_version_id=v_offer.price_plan_version_id and option_row.option_reference=p_selection->>'price_option_reference' and option_row.status='active'
  order by option_row.created_at desc limit 1;
  if not found then raise exception using errcode='23514',message='internal_contract_price_option_not_available'; end if;
  if v_offer.contract_type='fixed' then
    select area_row.* into v_area from public.contract_price_option_area_prices area_row
    where area_row.company_id=p_company_id and area_row.contract_price_option_id=v_option.id
      and area_row.price_row_reference=p_selection->>'area_price_reference' and area_row.price_area=p_selection->>'price_area';
    if not found then raise exception using errcode='23514',message='internal_contract_area_price_not_available'; end if;
  end if;

  v_selected_refs:=array(select value from jsonb_array_elements_text(coalesce(p_selection->'selected_component_references','[]'::jsonb)));
  select count(*) into v_resolved_count from jsonb_array_elements(p_selection->'price_components_snapshot') component
  where coalesce(component->>'componentReference',component->>'component_reference',component#>>'{metadata,component_reference}')=any(v_selected_refs);
  if v_resolved_count<>coalesce(array_length(v_selected_refs,1),0) or exists(
    select 1 from unnest(v_selected_refs) reference where not exists(
      select 1 from public.price_components component where component.company_id=p_company_id
        and component.price_plan_version_id=v_offer.price_plan_version_id and component.component_reference=reference and component.status='active'
    )
  ) then raise exception using errcode='23514',message='internal_contract_component_selection_mismatch'; end if;

  v_publication_version_id:=public.gridex_ensure_internal_contract_publication(p_company_id,v_offer.id,p_actor_user_id);
  if v_publication_version_id is null then raise exception using errcode='23514',message='internal_contract_publication_version_missing'; end if;
  select pricing_model into v_pricing_model from public.contract_product_versions where id=v_offer.contract_product_version_id;
  v_snapshot:=private.gridex_normalize_fixed_area_snapshot_v1(p_selection);

  insert into public.customer_contracts(
    company_id,customer_id,site_id,customer_site_id,metering_point_id,contract_offer_id,contract_product_id,contract_product_version_id,
    contract_publication_version_id,price_plan_id,price_plan_version_id,price_book_id,legal_bundle_version_id,source_type,status,contract_name,contract_type,
    energy_direction,offer_reference,commercial_snapshot,price_snapshot,monthly_fee_sek,invoice_fee_sek,fixed_price_ore_per_kwh,
    binding_months,notice_months,optional_fee_lines,agreement_channel,starts_at,ends_at,signed_at,auto_renew_enabled,auto_renew_term_months,
    override_reason,metadata,created_by,updated_by
  ) values(
    p_company_id,p_customer_id,p_site_id,p_site_id,p_metering_point_id,v_offer.id,v_offer.contract_product_id,v_offer.contract_product_version_id,
    v_publication_version_id,v_offer.price_plan_id,v_offer.price_plan_version_id,v_offer.price_book_id,v_offer.legal_bundle_version_id,'catalog','draft',
    coalesce(nullif(p_contract->>'contract_name',''),v_offer.name),v_offer.contract_type,v_offer.energy_direction,
    (select cpv.offer_reference from public.contract_publication_versions cpv where cpv.id=v_publication_version_id),v_snapshot,v_snapshot,
    (select (component->>'amount')::numeric from jsonb_array_elements(v_snapshot->'price_components_snapshot') component where coalesce(component->>'componentCode',component->>'component_code',component#>>'{metadata,component_code}')='monthly_fee' limit 1),
    (select (component->>'amount')::numeric from jsonb_array_elements(v_snapshot->'price_components_snapshot') component where coalesce(component->>'componentCode',component->>'component_code',component#>>'{metadata,component_code}') in ('invoice_administration_fee','invoice_fee') limit 1),
    case when v_offer.contract_type='fixed' then case when v_area.unit='sek_per_kwh' then v_area.amount*100 else v_area.amount end else null end,
    v_option.binding_months,v_option.notice_months,v_snapshot->'price_components_snapshot','internal',nullif(p_contract->>'starts_at','')::date,
    nullif(p_contract->>'ends_at','')::date,null,v_option.auto_renew_enabled,v_option.renewal_term_months,nullif(p_contract->>'override_reason',''),
    jsonb_build_object('source_of_truth','contract_price_options','price_option_reference',v_option.option_reference,'area_price_reference',v_area.price_row_reference,
      'invoice_delivery_method',p_selection->>'invoice_delivery_method','selected_component_references',to_jsonb(v_selected_refs)),p_actor_user_id,p_actor_user_id
  ) returning * into v_contract;

  insert into public.contract_price_snapshots(
    company_id,contract_id,customer_id,source,price_plan_version_id,pricing_model,base_price_components_snapshot,price_components_snapshot,
    snapshot_json,valid_from,valid_to,snapshot_schema_version,price_option_reference,area_price_reference,invoice_delivery_method,
    selected_component_references,snapshot_hash,snapshot_quality
  ) values(
    p_company_id,v_contract.id,p_customer_id,'internal_customer_contract_selection',v_offer.price_plan_version_id,coalesce(v_pricing_model,'spot'),
    v_snapshot->'base_price_components_snapshot',v_snapshot->'price_components_snapshot',v_snapshot,
    coalesce(nullif(p_contract->>'starts_at','')::date,current_date),nullif(p_contract->>'ends_at','')::date,
    'gridex_contract_pricing_v6_selection',v_option.option_reference,v_area.price_row_reference,p_selection->>'invoice_delivery_method',v_selected_refs,
    encode(extensions.digest(convert_to(v_snapshot::text,'UTF8'),'sha256'),'hex'),'canonical'
  ) returning id into v_snapshot_id;

  update public.customer_contracts set contract_price_snapshot_id=v_snapshot_id,updated_at=now() where id=v_contract.id and company_id=p_company_id returning * into v_contract;
  return jsonb_build_object('ok',true,'contract',to_jsonb(v_contract),'contract_price_snapshot_id',v_snapshot_id,
    'price_option_reference',v_option.option_reference,'area_price_reference',v_area.price_row_reference,'selected_component_references',to_jsonb(v_selected_refs));
end
$$;
CREATE FUNCTION public.gridex_bind_customer_contract_to_exact_publication() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
declare
  v public.contract_publication_versions;
  pv public.contract_product_versions;
begin
  if new.contract_publication_version_id is not null then
    select cpv.*
    into v
    from public.contract_publication_versions cpv
    join public.contract_publications publication
      on publication.id = cpv.contract_publication_id
    join public.tenant_contract_assignments assignment
      on assignment.id = publication.assignment_id
    where cpv.id = new.contract_publication_version_id
      and assignment.company_id = new.company_id
      and assignment.status = 'active'
      and cpv.status = 'published'
      and cpv.locked_at is not null
      and (new.offer_reference is null or new.offer_reference = cpv.offer_reference)
    limit 1;
  elsif new.public_contract_offer_id is not null or new.offer_reference is not null then
    select cpv.*
    into v
    from public.contract_publication_versions cpv
    where cpv.offer_reference = new.offer_reference
      and cpv.legacy_public_contract_offer_id = new.public_contract_offer_id
      and cpv.status = 'published'
      and cpv.locked_at is not null
      and exists (
        select 1
        from public.public_contract_offers offer
        where offer.id = cpv.legacy_public_contract_offer_id
          and offer.company_id = new.company_id
      )
    limit 1;
  else
    return new;
  end if;

  if not found then
    raise exception using errcode='23514', message='exact_published_contract_version_required';
  end if;

  select *
  into pv
  from public.contract_product_versions
  where id = v.contract_product_version_id
    and locked_at is not null
    and status = 'approved';
  if not found then
    raise exception using errcode='23514', message='exact_approved_contract_product_version_required';
  end if;

  new.offer_reference := v.offer_reference;
  new.contract_publication_version_id := v.id;
  new.contract_product_version_id := pv.id;
  new.contract_product_id := pv.contract_product_id;
  new.legal_bundle_version_id := v.legal_bundle_version_id;
  new.price_plan_id := v.price_plan_id;
  new.price_plan_version_id := v.price_plan_version_id;
  new.price_book_id := v.price_book_id;
  new.commercial_snapshot := coalesce(
    v.publication_snapshot->'commercial_snapshot',
    pv.commercial_snapshot,
    '{}'::jsonb
  );
  new.legal_snapshot := coalesce(
    v.publication_snapshot->'legal_snapshot',
    (select rendered_snapshot from public.legal_bundle_versions where id = v.legal_bundle_version_id),
    '{}'::jsonb
  );
  return new;
end
$$;
CREATE TRIGGER customer_contracts_bind_exact_publication BEFORE INSERT OR UPDATE OF public_contract_offer_id, offer_reference ON public.customer_contracts FOR EACH ROW EXECUTE FUNCTION public.gridex_bind_customer_contract_to_exact_publication();
CREATE FUNCTION public.gridex_bind_internal_customer_contract() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
declare
  v_publication_id uuid; v_publication public.contract_publication_versions%rowtype;
  v_product public.contract_product_versions%rowtype;
begin
  if new.contract_offer_id is null or new.contract_publication_version_id is not null then return new; end if;
  v_publication_id:=public.gridex_ensure_internal_contract_publication(new.company_id,new.contract_offer_id,coalesce(new.created_by,new.updated_by));
  select * into v_publication from public.contract_publication_versions where id=v_publication_id;
  select * into v_product from public.contract_product_versions where id=v_publication.contract_product_version_id;
  new.contract_publication_version_id:=v_publication.id;
  new.contract_product_version_id:=v_product.id;
  new.contract_product_id:=v_product.contract_product_id;
  new.legal_bundle_version_id:=v_publication.legal_bundle_version_id;
  new.price_plan_id:=v_publication.price_plan_id;
  new.price_plan_version_id:=v_publication.price_plan_version_id;
  new.price_book_id:=v_publication.price_book_id;
  new.offer_reference:=coalesce(new.offer_reference,v_publication.offer_reference);
  new.commercial_snapshot:=v_product.commercial_snapshot;
  new.legal_snapshot:=(select rendered_snapshot from public.legal_bundle_versions where id=v_publication.legal_bundle_version_id);
  return new;
end $$;
CREATE TRIGGER customer_contracts_bind_internal_publication BEFORE INSERT OR UPDATE OF contract_offer_id ON public.customer_contracts FOR EACH ROW EXECUTE FUNCTION public.gridex_bind_internal_customer_contract();
CREATE FUNCTION public.gridex_partner_contract_event_v1() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'private', 'pg_catalog', 'pg_temp'
    AS $$
declare
  v_event_type text;
  v_data jsonb;
begin
  if coalesce(new.metadata->>'source_channel','') <> 'partner_api' then
    return new;
  end if;

  if tg_op = 'INSERT' then
    v_event_type := 'contract.created';
    v_data := jsonb_build_object(
      'contract_reference',new.customer_contract_reference,
      'status',new.status,
      'offer_reference',new.offer_reference
    );
  elsif new.status is distinct from old.status then
    v_event_type := 'contract.status_changed';
    v_data := jsonb_build_object(
      'contract_reference',new.customer_contract_reference,
      'status',new.status,
      'previous_status',old.status,
      'offer_reference',new.offer_reference
    );
  else
    return new;
  end if;

  perform private.gridex_emit_partner_resource_event_v2(
    new.company_id,
    new.customer_id,
    v_event_type,
    'contract',
    new.customer_contract_reference,
    v_data,
    'partner:' || v_event_type || ':' || new.id::text || ':' || coalesce(new.updated_at::text,new.created_at::text,now()::text)
  );
  return new;
end
$$;
CREATE TRIGGER customer_contracts_partner_api_events_v1 AFTER INSERT OR UPDATE OF status ON public.customer_contracts FOR EACH ROW EXECUTE FUNCTION public.gridex_partner_contract_event_v1();
CREATE FUNCTION gridex_first_z03.before_contract_v1() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$
declare r public.customer_contracts;
begin
  if not exists (select from public.companies t where t.id=new.company_id and
     (t.operating_environment='production' or t.live_ediel_enabled or t.ediel_production_enabled
       or exists (select from public.ediel_production_state s where s.company_id=t.id and s.state='live'))) then
    return new;
  end if;
  if tg_table_name='waiting_new_business' then
    if new.action<>'contract_sign' then return new; end if;
  end if;
  if tg_table_name='customer_contracts' then
    if new.signed_at is null and new.status not in ('signed','active') then return new; end if;
    if new.status in ('terminated','cancelled','expired') then return new; end if;
    -- Leave historical maintenance alone, even for an old active row with no
    -- signed_at. A new customer, changed signing evidence, status entering signed
    -- or an initial acceptance timestamp is never a technical update.
    if tg_op='UPDATE' and old.status in ('signed','active') and
       (new.status=old.status or (old.status='signed' and new.status='active' and old.signed_at is not null))
       and row(new.id,new.company_id,new.customer_id,new.energy_direction,new.signed_at,new.signed_version,
               new.signature_snapshot_sha256,new.signature_snapshot,new.contract_version,new.customer_contract_reference)
           is not distinct from
           row(old.id,old.company_id,old.customer_id,old.energy_direction,old.signed_at,old.signed_version,
               old.signature_snapshot_sha256,old.signature_snapshot,old.contract_version,old.customer_contract_reference)
       then return new; end if;
    r:=new;
  else
    select c.* into r from public.customer_contracts c where c.id=new.customer_contract_id
      and c.company_id=new.company_id and c.customer_id=new.customer_id;
    if not found then raise exception 'first_z03_contract_scope_required'; end if;
  end if;
  if r.energy_direction='consumption' then
    perform 1 from gridex_first_z03.owner_bindings b where b.company_id=r.company_id and b.revoked_at is null for share;
  end if;
  if r.energy_direction='consumption' and not gridex_first_z03.allows_v1(r,null)
    then raise exception 'first_z03_owner_consent_required'; end if;
  return new;
end $$;
CREATE TRIGGER first_z03_before_contract BEFORE INSERT OR UPDATE ON public.customer_contracts FOR EACH ROW EXECUTE FUNCTION gridex_first_z03.before_contract_v1();
CREATE FUNCTION public.gridex_require_customer_contract_canonical_binding() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
declare
  v_requires_binding_check boolean;
begin
  v_requires_binding_check := tg_op='INSERT'
    or old.contract_publication_version_id is not null
    or new.status is distinct from old.status
    or new.signed_at is distinct from old.signed_at
    or new.contract_offer_id is distinct from old.contract_offer_id
    or new.public_contract_offer_id is distinct from old.public_contract_offer_id
    or new.contract_publication_version_id is distinct from old.contract_publication_version_id
    or new.contract_product_version_id is distinct from old.contract_product_version_id
    or new.price_plan_version_id is distinct from old.price_plan_version_id
    or new.legal_bundle_version_id is distinct from old.legal_bundle_version_id;

  if new.status <> 'draft' and v_requires_binding_check then
    if new.contract_publication_version_id is null
       or new.contract_product_version_id is null
       or new.price_plan_version_id is null
       or new.legal_bundle_version_id is null then
      raise exception using errcode='23514',message='customer_contract_canonical_versions_required';
    end if;
  end if;

  if (new.signed_at is not null or new.status in ('signed','active'))
     and (v_requires_binding_check or new.contract_publication_version_id is not null) then
    if coalesce(new.commercial_snapshot,'{}'::jsonb)='{}'::jsonb
       or coalesce(new.legal_snapshot,'{}'::jsonb)='{}'::jsonb then
      raise exception using errcode='23514',message='signed_customer_contract_exact_snapshots_required';
    end if;
    if not exists(
      select 1
      from public.contract_publication_versions cpv
      join public.contract_product_versions ctv on ctv.id=cpv.contract_product_version_id
      join public.price_plan_versions ppv on ppv.id=cpv.price_plan_version_id
      join public.legal_bundle_versions lbv on lbv.id=cpv.legal_bundle_version_id
      join public.contract_publications cp on cp.id=cpv.contract_publication_id
      join public.tenant_contract_assignments ta on ta.id=cp.assignment_id
      where cpv.id=new.contract_publication_version_id
        and ta.company_id=new.company_id
        and cpv.contract_product_version_id=new.contract_product_version_id
        and cpv.price_plan_version_id=new.price_plan_version_id
        and cpv.legal_bundle_version_id=new.legal_bundle_version_id
        and cpv.status='published' and cpv.locked_at is not null
        and ctv.status='approved' and ctv.locked_at is not null
        and ppv.status in('published','approved','active') and ppv.locked_at is not null
        and lbv.status='published' and lbv.locked_at is not null
        and cardinality(lbv.unresolved_variables)=0
    ) then
      raise exception using errcode='23514',message='signed_customer_contract_versions_not_locked';
    end if;
  end if;
  return new;
end $$;
CREATE TRIGGER zz_customer_contracts_require_canonical_binding BEFORE INSERT OR UPDATE OF status, signed_at, contract_offer_id, public_contract_offer_id, contract_publication_version_id, contract_product_version_id, price_plan_version_id, legal_bundle_version_id ON public.customer_contracts FOR EACH ROW EXECUTE FUNCTION public.gridex_require_customer_contract_canonical_binding();
CREATE FUNCTION gridex_ediel_readiness.guard_contract_signing_v1() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$
DECLARE v_hold jsonb;
BEGIN
 IF NEW.status IS NULL OR NEW.status NOT IN ('signed','active') THEN RETURN NEW; END IF;
 -- Ett avtal som redan är tecknat, eller som har varit det, är ingen ny affär.
 IF TG_OP='UPDATE' AND OLD.status NOT IN ('draft','pending_signature','signature_failed') THEN RETURN NEW; END IF;
 v_hold:=gridex_ediel_readiness.new_business_hold_v1(NEW.company_id,NEW.customer_id,'contract_sign');
 IF v_hold IS NOT NULL THEN PERFORM gridex_ediel_readiness.raise_new_business_hold_v1(v_hold); END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER zzz_new_business_gate BEFORE INSERT OR UPDATE ON public.customer_contracts FOR EACH ROW EXECUTE FUNCTION gridex_ediel_readiness.guard_contract_signing_v1();