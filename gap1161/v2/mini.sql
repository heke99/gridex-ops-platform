create schema gridex_ediel_readiness;
create schema gridex_registry_import;
create table public.tenant_counterparty_relations(id uuid);
create table public.ediel_production_state(company_id uuid,state text);
create table public.ediel_certificates(id uuid,company_id uuid,certificate_valid_from timestamptz,certificate_valid_to timestamptz);
create table public.audit_logs(company_id uuid,actor_user_id uuid,entity_type text,entity_id text,action text,metadata jsonb);
create table gridex_ediel_readiness.production_attestations(id uuid,company_id uuid,actor_role text,message_family text,attested_by uuid,identity jsonb,ended_at timestamptz,settled_at timestamptz);
create table gridex_registry_import.route_market_current(route_id uuid,source_sha256 text);
create table public.platform_actor_routes(id uuid,actor_id uuid,environment text,is_verified boolean,status text,auto_send_allowed boolean,message_family text,communication_address text,party_id text,interchange_party_id text,subaddress text,registry_market text);
create table public.communication_routes(id uuid,company_id uuid,environment_type text,target_email text,is_active boolean,auth_config jsonb,grid_owner_id uuid,route_scope text);
create table public.ediel_route_profiles(id uuid,company_id uuid,communication_route_id uuid,route_name text,route_version int,environment text,is_enabled boolean,is_active boolean,is_test_route boolean,is_production_route boolean,production_mode text,is_production_ready boolean,metadata jsonb,sender_ediel_id text,receiver_ediel_id text,certificate_id uuid,receiver_certificate_id uuid,application_reference text,message_family text,actor_setting_id uuid,receiver_source text,tls_required boolean,certificate_required boolean,encryption_mode text,transport_security_mode text,allow_unencrypted_production boolean,security_policy_status text,receiver_email text,smtp_to text,receiver_subaddress text,message_code text);
create function shortid(k int)returns uuid language sql immutable as $$select ('11610000-0000-4000-8000-'||lpad(k::text,12,'0'))::uuid$$;
create function gridex_ediel_readiness.actor_is_super_admin_v1(p uuid)returns boolean language sql stable as $$select p in(public.shortid(2),public.shortid(3))$$;
insert into gridex_ediel_readiness.production_attestations select shortid(i),shortid(1),case i when 4 then 'supplier' else 'esco' end,'PRODAT',shortid(2),'{"approvalFormVersion":2}'::jsonb,null,null from generate_series(4,5)i;
insert into public.platform_actor_routes values(shortid(6),shortid(7),'production',true,'active',true,'PRODAT','test@example.invalid','12121','12121','SCH','EL');
insert into gridex_registry_import.route_market_current values(shortid(6),repeat('a',64));
insert into public.communication_routes select shortid(i),shortid(1),case when i>11 then 'production' end,case when i>11 then 'test@example.invalid' end,true,
 case when i>11 then '{"materialized_from":"platform_actor_routes"}'::jsonb else '{}'::jsonb end, case when i>11 then shortid(8) end,
 case i when 12 then 'customer_masterdata' when 13 then 'metering_access' when 14 then 'supplier_switch' when 15 then 'customer_masterdata' else '' end
 from generate_series(10,15)i;
with p as (
 select *,row_number() over(order by id)::int+9 i from public.communication_routes
), q as (
 select *,case i when 12 then 'Z01' when 14 then 'Z03' when 15 then 'Z01' end code,case when i=13 then shortid(27) else shortid(28) end setting from p
), proof as (
 select *,jsonb_build_object('platform_actor_route_id',shortid(6),'platform_market_actor_id',shortid(7),'sender_settings_id',setting,'message_code',code,
 'sourceSha256',repeat('a',64),'owner',grid_owner_id,'scope',route_scope,'attestation','intyg:'||shortid(case when i=13 then 5 else 4 end)::text) evidence from q
)
insert into public.ediel_route_profiles select shortid(i+10),company_id,id,i::text,17,'production',true,true,false,true,case when i=12 then 'disabled' else 'shadow' end,false,
 case when i<12 then '{}'::jsonb when i=12 then evidence-array['sourceSha256','attestation'] when i=15 then (evidence-'attestation')||jsonb_build_object('verifiedGridOwnerProof',evidence,'preparedForApproval',true) else evidence||'{"preparedForApproval":true}' end,
 '32222',case when i>11 then '12121' end,null,case when i>=13 then shortid(9) end,
 case when i=13 then '23-DGI-PRODAT' else '23-DDQ-PRODAT' end,'PRODAT',setting,case when i<12 then 'selected_metering_point_grid_owner' else 'fixed_counterparty' end,true,true,'smime','required_encrypted',false,'approved',
 target_email,target_email,case when i>11 then 'SCH' end,code from proof;
insert into public.audit_logs select company_id,shortid(2),'ediel_route_profile',id::text,'verified_grid_owner_route_prepared',
 jsonb_build_object('preparedVersion',route_version,'preparation',coalesce(metadata->'verifiedGridOwnerProof',metadata-'preparedForApproval'))
 from public.ediel_route_profiles where metadata->'preparedForApproval'='true';

alter table public.platform_actor_routes add column application_reference text, add column communication_type text default 'smtp',
 add column party_id_qualifier text, add column party_id_responsible text, add column interchange_id_qualifier text,
 add column edi_charset text, add column edi_syntax text,add column valid_from date, add column valid_to date;
create table gridex_registry_import.route_market_sources(route_id uuid,actor_id uuid,market text,source_sha256 text,wire_tuple jsonb);
