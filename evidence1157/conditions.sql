begin read only;select c.relname as relation, t.tgenabled as enabled, (t.tgtype&2)=2 as before_insert_timing,(t.tgtype&4)=4 as on_insert,encode(sha256(convert_to(p.prosrc,'UTF8')),'hex')='25898c5d8cf5b04f3306479e3ecde3c9dcc2d228c136964a1bead06dc72b3240' as same_body from pg_proc p join pg_namespace n on n.oid=p.pronamespace join pg_trigger t on t.tgfoid=p.oid join pg_class c on c.oid=t.tgrelid where p.proname='gridex_enforce_supplier_utilts_outbound_v1' and n.nspname='public';rollback;
begin read only;set local statement_timeout='5s';with c as (select id from public.companies where production_ediel_id='21660' and is_active) select count(*) as e73_outbound,count(*) filter(where message_sent_at is not null) as e73_sent, count(*) filter(where parsed_payload->>'resolution'='60') as hourly from public.ediel_messages where company_id in(select id from c) and direction='outbound' and environment='production' and message_family='UTILTS' and message_code='E73';rollback;
begin read only; set local statement_timeout='5s';
with target as materialized (select id as p_company_id, production_ediel_id as legal_id from public.companies x where production_ediel_id='21660' and ediel_id='21660' and is_active and not exists(select from gridex_ediel_readiness.production_attestations a where a.company_id=x.id)), scope as materialized (
select *,split_part(gridex_ediel_readiness.current_portal_identity_v1(p_company_id,f.role,f.family)#>>'{unbEdielIds,0}',':',1) unb_id
from target cross join (values('supplier','PRODAT'),('supplier','UTILTS'),('esco','PRODAT'),('esco','UTILTS')) f(role,family) where (select count(*) from target)=1)
select item.role,item.family,count(*) as templates,count(*) filter(where r.application_reference='23-DDQ-PRODAT') as ddq,count(*) filter(where r.actor_setting_id is not null) as actor_bound,count(*) filter(where nullif(btrim(r.message_code),'') is null) as dynamic,count(*) filter(where r.is_production_ready) as ready
from scope item cross join public.ediel_route_profiles r join public.communication_routes cr on cr.id=r.communication_route_id and cr.company_id=p_company_id 
left join public.platform_actor_routes registry on registry.id::text=r.metadata->>'platform_actor_route_id'
cross join (select null::boolean fresh,null::boolean prepared) approval_route
  WHERE r.company_id=p_company_id AND r.environment='production' AND r.is_enabled AND r.is_active IS NOT FALSE AND r.is_test_route IS NOT TRUE
   AND cr.is_active AND coalesce(cr.environment_type::text,'production')='production' AND upper(btrim(r.message_family))=item.family
   AND (approval_route.fresh AND r.production_mode='disabled' AND NOT r.is_production_ready AND r.metadata ? 'platform_actor_route_id'
      AND r.metadata ? 'sender_settings_id' AND cr.auth_config->>'materialized_from' IN ('gridex_materialize_company_operational_routes','platform_actor_routes')) IS NOT TRUE
   AND (r.metadata->'preparedForApproval'='true' AND approval_route.prepared IS NOT TRUE AND NOT EXISTS(
      SELECT FROM public.ediel_production_state st WHERE st.company_id=p_company_id AND st.state IN ('live','paused'))) IS NOT TRUE
   AND (r.application_reference LIKE '23-DDQ-%' AND item.role='esco' OR r.application_reference LIKE '23-DGI-%' AND item.role='supplier') IS NOT TRUE
   AND (nullif(btrim(r.sender_ediel_id),'') IS NULL OR btrim(r.sender_ediel_id) IN (legal_id,unb_id))
   AND NOT EXISTS(SELECT FROM public.ediel_certificates c WHERE c.company_id=p_company_id AND c.id IN (r.certificate_id,r.receiver_certificate_id)
     AND (c.certificate_valid_from>now() OR c.certificate_valid_to<=now()))
   AND (nullif(r.metadata->>'platform_actor_route_id','') IS NULL OR (registry.environment='production' AND registry.is_verified AND registry.status='active' AND registry.auto_send_allowed
     AND upper(registry.message_family)=item.family AND lower(btrim(registry.communication_address))=lower(btrim(cr.target_email))
     AND coalesce(nullif(btrim(registry.party_id),''),nullif(btrim(registry.interchange_party_id),''))=btrim(r.receiver_ediel_id))) and nullif(btrim(r.receiver_ediel_id),'') is null group by item.role,item.family;rollback;
begin read only;set local statement_timeout='5s';select (x.ediel_primary_production_route_profile_id is not null) as chosen,(r.id is not null) as matched,(r.receiver_ediel_id is null) as no_recipient,r.message_family,r.application_reference,(r.message_code is null) as no_code, case when r.receiver_source in ('selected_metering_point_grid_owner','selected_customer_site_grid_owner','selected_supplier_switch_grid_owner','selected_data_request_grid_owner','original_inbound_sender','original_inbound_receiver') then r.receiver_source else 'other' end as receiver_kind,(x.ediel_primary_actor_setting_id is not null) as actor_chosen,(a.actor_role='supplier') as supplier, (r.actor_setting_id=a.id) as matching_actor,r.is_production_ready,(r.metadata ? 'platform_actor_route_id') as from_registry from public.companies x left join public.ediel_route_profiles r on r.id=x.ediel_primary_production_route_profile_id and r.company_id=x.id and r.environment='production' left join public.ediel_actor_settings a on a.company_id=x.id and a.id=r.actor_setting_id and a.environment='production' where x.is_active and x.production_ediel_id='21660';rollback;
begin read only;set local statement_timeout='5s';
with c as (select id from public.companies where production_ediel_id='21660' and is_active),
ids(eid) as (values ('53100'),('53200'),('35320'))
select eid,
(select count(*) from public.grid_owners where ediel_id=eid and environment='production' and (company_id is null or company_id in(select id from c))) as owners,
(select count(*) from public.platform_actor_routes where party_id=eid and environment='production' and message_family='PRODAT') as routes,
(select count(*) from public.ediel_route_profiles where company_id in(select id from c) and receiver_ediel_id=eid and message_family='PRODAT' and environment='production') as profiles,
(select count(*) from public.ediel_route_profiles where company_id in(select id from c) and receiver_ediel_id=eid and message_family='PRODAT' and environment='production' and production_mode='disabled' and application_reference='23-DDQ-PRODAT') as disabled_ddq,
(select count(*) from public.platform_actor_certificates where ediel_id=eid and environment='production' and now()>=valid_from and now()<valid_to and nullif(raw_certificate_pem,'') is not null) as cert_dates,
(select count(*) from public.ediel_certificates where owner_ediel_id=eid and usage='outbound_recipient' and environment='production' and now()>=certificate_valid_from and now()<certificate_valid_to and (company_id is null or company_id in(select id from c))) as registered_dates
from ids where (select count(*) from c)=1;rollback;
begin read only;with x(nm,h) as (values ('verified_grid_owner_targets_v1','24d3f05a7c86ec751183a3b5ae2f342db8b13fa4b9f2740b479f6ab4cc32d351'),('verified_grid_owner_applications_v1','dafadfde0f21e66d98903052785b723c9a0d1a1253bfc08d7aa029a6aa002f3b'),('guard_prepared_grid_owner_activation_v1','75c56757ef3ed3c9ed5f3a77301e8bb38753f3bdf374d3dc4e550d08eae6f9e9')) select p.proname,encode(sha256(convert_to(p.prosrc,'UTF8')),'hex')=x.h as same_body from pg_proc p join pg_namespace n on n.oid=p.pronamespace join x on x.nm=p.proname where n.nspname='gridex_ediel_readiness';rollback;
begin read only; set local statement_timeout='5s';
with target as materialized (select id as p_company_id, production_ediel_id as legal_id from public.companies x where production_ediel_id='21660' and ediel_id='21660' and is_active and not exists(select from gridex_ediel_readiness.production_attestations a where a.company_id=x.id)), scope as materialized (
select *,split_part(gridex_ediel_readiness.current_portal_identity_v1(p_company_id,f.role,f.family)#>>'{unbEdielIds,0}',':',1) unb_id
from target cross join (values('supplier','PRODAT'),('supplier','UTILTS'),('esco','PRODAT'),('esco','UTILTS')) f(role,family) where (select count(*) from target)=1)
select coalesce(r.message_code,'none') as m,cr.route_scope,count(*) n,count(*) filter(where r.production_mode='disabled') off_n, count(*) filter(where cr.auth_config->>'materialized_from' in ('gridex_materialize_company_operational_routes','platform_actor_routes')) mat,count(*) filter(where r.metadata->'preparedForApproval'='true') prepared,count(*) filter(where r.metadata ? 'sourceSha256') src,count(*) filter(where registry.application_reference is null and nullif(registry.metadata->>'message_code','') is null) gen,count(*) filter(where r.receiver_ediel_id='35320') as pilot
from scope item cross join public.ediel_route_profiles r join public.communication_routes cr on cr.id=r.communication_route_id and cr.company_id=p_company_id 
left join public.platform_actor_routes registry on registry.id::text=r.metadata->>'platform_actor_route_id'
cross join (select null::boolean fresh,null::boolean prepared) approval_route
  WHERE r.company_id=p_company_id AND r.environment='production' AND r.is_enabled AND r.is_active IS NOT FALSE AND r.is_test_route IS NOT TRUE
   AND cr.is_active AND coalesce(cr.environment_type::text,'production')='production' AND upper(btrim(r.message_family))=item.family
   AND (approval_route.fresh AND r.production_mode='disabled' AND NOT r.is_production_ready AND r.metadata ? 'platform_actor_route_id'
      AND r.metadata ? 'sender_settings_id' AND cr.auth_config->>'materialized_from' IN ('gridex_materialize_company_operational_routes','platform_actor_routes')) IS NOT TRUE
   AND (r.metadata->'preparedForApproval'='true' AND approval_route.prepared IS NOT TRUE AND NOT EXISTS(
      SELECT FROM public.ediel_production_state st WHERE st.company_id=p_company_id AND st.state IN ('live','paused'))) IS NOT TRUE
   AND (r.application_reference LIKE '23-DDQ-%' AND item.role='esco' OR r.application_reference LIKE '23-DGI-%' AND item.role='supplier') IS NOT TRUE
   AND (nullif(btrim(r.sender_ediel_id),'') IS NULL OR btrim(r.sender_ediel_id) IN (legal_id,unb_id))
   AND NOT EXISTS(SELECT FROM public.ediel_certificates c WHERE c.company_id=p_company_id AND c.id IN (r.certificate_id,r.receiver_certificate_id)
     AND (c.certificate_valid_from>now() OR c.certificate_valid_to<=now()))
   AND (nullif(r.metadata->>'platform_actor_route_id','') IS NULL OR (registry.environment='production' AND registry.is_verified AND registry.status='active' AND registry.auto_send_allowed
     AND upper(registry.message_family)=item.family AND lower(btrim(registry.communication_address))=lower(btrim(cr.target_email))
     AND coalesce(nullif(btrim(registry.party_id),''),nullif(btrim(registry.interchange_party_id),''))=btrim(r.receiver_ediel_id)))and r.metadata ? 'platform_actor_route_id' and item.role='supplier' and item.family='PRODAT' group by 1,2;rollback;
begin read only; set local statement_timeout='5s';
with target as materialized (select id as p_company_id, production_ediel_id as legal_id from public.companies x where production_ediel_id='21660' and ediel_id='21660' and is_active and not exists(select from gridex_ediel_readiness.production_attestations a where a.company_id=x.id)), scope as materialized (
select *,split_part(gridex_ediel_readiness.current_portal_identity_v1(p_company_id,f.role,f.family)#>>'{unbEdielIds,0}',':',1) unb_id
from target cross join (values('supplier','PRODAT'),('supplier','UTILTS'),('esco','PRODAT'),('esco','UTILTS')) f(role,family) where (select count(*) from target)=1)
select r.ack_mode, count(*) n,count(*) filter(where r.tls_required) tls,count(*) filter(where r.encryption_mode='smime' and not r.allow_unencrypted_production) smime,count(*) filter(where r.application_reference='23-DDQ-PRODAT' and r.is_enabled and r.is_active and not r.is_production_ready) ddq, count(*) filter(where r.receiver_ediel_id='35320') as pilot
from scope item cross join public.ediel_route_profiles r join public.communication_routes cr on cr.id=r.communication_route_id and cr.company_id=p_company_id 
left join public.platform_actor_routes registry on registry.id::text=r.metadata->>'platform_actor_route_id'
cross join (select null::boolean fresh,null::boolean prepared) approval_route
  WHERE r.company_id=p_company_id AND r.environment='production' AND r.is_enabled AND r.is_active IS NOT FALSE AND r.is_test_route IS NOT TRUE
   AND cr.is_active AND coalesce(cr.environment_type::text,'production')='production' AND upper(btrim(r.message_family))=item.family
   AND (approval_route.fresh AND r.production_mode='disabled' AND NOT r.is_production_ready AND r.metadata ? 'platform_actor_route_id'
      AND r.metadata ? 'sender_settings_id' AND cr.auth_config->>'materialized_from' IN ('gridex_materialize_company_operational_routes','platform_actor_routes')) IS NOT TRUE
   AND (r.metadata->'preparedForApproval'='true' AND approval_route.prepared IS NOT TRUE AND NOT EXISTS(
      SELECT FROM public.ediel_production_state st WHERE st.company_id=p_company_id AND st.state IN ('live','paused'))) IS NOT TRUE
   AND (r.application_reference LIKE '23-DDQ-%' AND item.role='esco' OR r.application_reference LIKE '23-DGI-%' AND item.role='supplier') IS NOT TRUE
   AND (nullif(btrim(r.sender_ediel_id),'') IS NULL OR btrim(r.sender_ediel_id) IN (legal_id,unb_id))
   AND NOT EXISTS(SELECT FROM public.ediel_certificates c WHERE c.company_id=p_company_id AND c.id IN (r.certificate_id,r.receiver_certificate_id)
     AND (c.certificate_valid_from>now() OR c.certificate_valid_to<=now()))
   AND (nullif(r.metadata->>'platform_actor_route_id','') IS NULL OR (registry.environment='production' AND registry.is_verified AND registry.status='active' AND registry.auto_send_allowed
     AND upper(registry.message_family)=item.family AND lower(btrim(registry.communication_address))=lower(btrim(cr.target_email))
     AND coalesce(nullif(btrim(registry.party_id),''),nullif(btrim(registry.interchange_party_id),''))=btrim(r.receiver_ediel_id)))and r.metadata ? 'platform_actor_route_id' and item.role='supplier' and item.family='PRODAT' group by 1;rollback;
begin read only;set local statement_timeout='5s';with tenant as (select id from public.companies where production_ediel_id='21660' and is_active),
profiles as (select * from public.ediel_route_profiles where company_id in(select id from tenant) and environment='production' and message_family='UTILTS'),
routes as (select * from public.platform_actor_routes where environment='production' and message_family='UTILTS' and is_verified and status='active' and auto_send_allowed)
select (select count(*) from public.ediel_actor_settings where environment='production' and company_id in(select id from tenant) and is_active and (valid_from is null or valid_from<=current_date) and (valid_to is null or valid_to>=current_date) and actor_role in ('supplier','electricity_supplier','energy_service_company')) as cards, (select count(*) from profiles) profiles,(select count(*) from profiles where is_active and is_enabled) as available,(select count(*) from profiles where production_mode='disabled') as disabled,(select count(*) from profiles where metadata ? 'quarantineReason') as held,(select count(*) from profiles where application_reference is not null) as fixed_profiles, (select count(*) from routes) as shared_pool,(select count(*) from routes where application_reference is null) as no_ref,(select count(*) from routes where registry_market='EL') as market_el,(select count(*) from profiles p join routes r on p.metadata->>'platform_actor_route_id'=r.id::text and r.application_reference is null) as paired_no_ref;rollback;
