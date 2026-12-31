-- Only compact support tables. The strict actor checks are taken unmodified from schema.sql.
create role service_role;
create role authenticated;
create role anon;
create schema auth;
create schema gridex_ediel_readiness;
create schema gridex_ediel_ack_replay;
create schema gridex_protected_customers;
create schema gridex_ediel_transport;
create schema gridex_outbound_dispatch;
create schema gridex_switch_cancellations;
create table auth.users(id uuid primary key,email_confirmed_at timestamptz, deleted_at timestamptz,banned_until timestamptz,
 is_anonymous boolean,raw_app_meta_data jsonb);
create table auth.sessions(id uuid primary key,user_id uuid,not_after timestamptz);
create function auth.uid() returns uuid language sql stable as $$ select current_setting('fixture.uid')::uuid $$;
create function auth.role() returns text language sql stable as $$ select current_setting('role') $$;
create function auth.jwt() returns jsonb language sql stable as $$
 select jsonb_build_object('sub',auth.uid(),'session_id',current_setting('fixture.session')) $$;
create table admin_users(user_id uuid,role text,is_active boolean);
create table user_profiles(id uuid,user_status text,must_change_password boolean,disabled_at timestamptz);
create table roles(id uuid,key text,name text,is_active boolean);
create table user_roles(user_id uuid,company_id uuid,role text,role_id uuid,is_active boolean,status text);
create table permissions(id uuid,key text,name text,is_active boolean);
create table role_permissions(role_id uuid,effect text,permission_id uuid);
create table user_permissions(user_id uuid,permission_id uuid,permission_key text,company_id uuid,status text,is_active boolean,effect text);
create table user_permission_overrides(user_id uuid,company_id uuid,permission_key text,effect text,is_active boolean,valid_from timestamptz,valid_to timestamptz);
create table company_memberships(id uuid primary key,company_id uuid,user_id uuid,accepted_at timestamptz,status text,is_active boolean,
 membership_role text,disabled_at timestamptz,suspended_at timestamptz,removed_at timestamptz,metadata jsonb,role_key text,role text,role_id uuid);
create table companies(id uuid primary key,is_active boolean,is_paused boolean,status text,operating_environment text,
 metadata jsonb, outbound_frozen boolean,outbound_frozen_channels text[],live_approved_at timestamptz,
 live_ediel_enabled boolean,ediel_production_enabled boolean,ediel_production_status text);
create table ediel_production_state(company_id uuid primary key,state text,configuration_snapshot_id uuid,
 readiness_check_id uuid,first_live_send_approved_at timestamptz,first_live_send_approved_by uuid);
create table platform_outbound_state(id boolean primary key, globally_frozen boolean,frozen_channels text[]);
create table customers(id uuid primary key,company_id uuid,email text,customer_type text,customer_reference text,
 personal_number text,identity_number text,org_number text,organization_number text,first_name text,last_name text,
 full_name text,name text,company_name text,merged_into_customer_id uuid);
create table customer_sites(id uuid primary key, company_id uuid, customer_id uuid, facility_id text, grid_owner_ediel_id text,
 grid_owner_id uuid, selected_grid_owner_id uuid,protected_identity boolean);
create table customer_protected_identities(company_id uuid,customer_id uuid,revoked_at timestamptz);
create table customer_contracts(id uuid primary key,company_id uuid,customer_id uuid,customer_contract_reference text,
 contract_version integer,energy_direction text,customer_site_id uuid,site_id uuid,metering_point_id uuid,
 status text default 'draft',signed_at timestamptz,signed_version integer,signature_snapshot_sha256 text,signature_snapshot jsonb);
create table customer_contract_signature_requests(company_id uuid, customer_id uuid, customer_contract_id uuid);
create table gridex_tenant_email_dispatch_readiness_v(company_id uuid,event_key text,enabled boolean,
 template_active boolean,can_send boolean,domain_status text,sender_email text);
create table gridex_ediel_readiness.waiting_new_business(company_id uuid, customer_id uuid,customer_contract_id uuid,action text);
create table customer_cases(company_id uuid,customer_id uuid,case_type text,status text,customer_contract_id uuid);
create table communication_logs(id uuid primary key,company_id uuid,customer_id uuid,metadata jsonb,recipient_email text);
create table grid_owner_information_requests(id uuid primary key,company_id uuid,grid_owner_id uuid,customer_id uuid,
 customer_site_id uuid,site_address_hash text,request_type text,poa_id uuid,facility_id text,metering_point_id text,metadata jsonb,channel text);
create table ediel_messages(id uuid,company_id uuid,environment text,message_family text,message_code text,
 switch_request_id uuid,intent_id uuid,direction text,customer_id uuid,site_id uuid,metering_point_id uuid,immutable_payload_hash text);
create table supplier_switch_requests(company_id uuid,id uuid,customer_id uuid,customer_contract_id uuid,contract_id uuid,
 lifecycle_blocked boolean,site_id uuid,metering_point_id uuid);
create table ediel_message_intents(company_id uuid,id uuid,supplier_switch_request_id uuid,created_by uuid,environment text,
 direction text,message_family text,message_code text,customer_id uuid,customer_site_id uuid,validation_status text,ediel_message_id uuid);
create table ediel_outbox(company_id uuid,ediel_message_id uuid,status text,blocked_at timestamptz,blocked_reason text,last_error text,environment text);
create table gridex_switch_cancellations.origins(company_id uuid,message_id uuid,original_message_id uuid,switch_id uuid,intent_id uuid,payload_hash text,original_hash text);
create table gridex_ediel_transport.attempts(id uuid,company_id uuid,message_id uuid,environment text,entered_at timestamptz,classification text,observed_at timestamptz);
create table gridex_outbound_dispatch.attempts(company_id uuid,message_id uuid,environment text);
