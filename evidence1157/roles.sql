begin read only;set local statement_timeout='5s';
with c as (select id,live_ediel_enabled,ediel_production_enabled from public.companies where production_ediel_id='21660' and is_active),
a as (select * from public.ediel_actor_settings where company_id in(select id from c) and is_active and environment='production'),
p as (select * from public.ediel_route_profiles where company_id in(select id from c) and environment='production')
select clock_timestamp() at time zone 'Europe/Stockholm' as checked_at,(select count(*) from c) as active,(select bool_or(live_ediel_enabled or ediel_production_enabled) from c) as enabled,
(select jsonb_agg(jsonb_build_array(a.actor_role,a.role,a.application_reference,a.default_application_reference,coalesce(to_jsonb(a.market_roles)::text in ('[]','{}','null'),true),a.production_send_lock_enabled,a.first_production_send_approved, (select count(*) from p where p.actor_setting_id=a.id), (select count(*) from p where p.actor_setting_id=a.id and p.is_active and p.is_enabled))) from a) as cards,
(select count(*) from p) as total, (select count(*) from p where application_reference='23-DGI-PRODAT') as dgi, (select count(*) from p where application_reference='23-DDQ-PRODAT') as ddq,
(select jsonb_agg(jsonb_build_array(status,is_stale)) from (select status,is_stale from public.ediel_production_readiness_checks where company_id in(select id from c) order by checked_at desc limit 1) r) as latest;
rollback;
begin read only;set local statement_timeout='5s';
with c as (select id from public.companies where production_ediel_id='21660' and is_active),
r as (select blocking_issues,checked_at from public.ediel_production_readiness_checks where company_id in(select id from c) order by checked_at desc limit 1)
select (select checked_at from r) as latest, (select array_agg(case when (i->>'code')~'^[a-z_]{3,76}$' then i->>'code' else 'other' end) from r cross join lateral jsonb_array_elements(r.blocking_issues) i) as issues, (select count(*) from gridex_ediel_readiness.production_attestations where company_id in(select id from c)) as attest,
(select count(*) from public.ediel_route_profiles where environment='production' and company_id in(select id from c) and is_active and is_enabled and counterparty_ediel_id is not null and actor_setting_id is not null) as specific_bound;
rollback;
begin read only;select n.nspname, p.proname,encode(sha256(convert_to(p.prosrc,'UTF8')),'hex') in ('60d57bfc84f5f370cca45ec8bb8d659ee2d47f30f27aea40f9be3cc22672e73f','e9e622ecaa778ad3663ddf041ea7abf23962c244011434135cbf75c7d755e879') as same_body from pg_proc p join pg_namespace n on n.oid=p.pronamespace where p.proname in ('ediel_production_activation_options_v1','current_portal_identity_v1');rollback;
begin read only; set local statement_timeout='5s';
with target as materialized (select id as p_company_id, production_ediel_id as legal_id from public.companies x where production_ediel_id='21660' and ediel_id='21660' and is_active and not exists(select from gridex_ediel_readiness.production_attestations a where a.company_id=x.id)), scope as materialized (
select *,split_part(gridex_ediel_readiness.current_portal_identity_v1(p_company_id,f.role,f.family)#>>'{unbEdielIds,0}',':',1) unb_id
from target cross join (values('supplier','PRODAT'),('supplier','UTILTS'),('esco','PRODAT'),('esco','UTILTS')) f(role,family) where (select count(*) from target)=1)
select item.role,item.family,(SELECT array_agg(DISTINCT c.message_code ORDER BY c.message_code)  FROM public.tenant_message_capabilities c
  WHERE c.company_id=p_company_id AND c.environment='production' AND c.message_family=item.family AND c.message_code<>'ERR' AND c.direction IN ('outbound','both') AND c.is_enabled
   AND c.valid_from<=now() AND (c.valid_to IS NULL OR c.valid_to>now())
   AND EXISTS(SELECT FROM (SELECT e.catalog FROM gridex_ediel_readiness.source_editions e ORDER BY e.recorded_at DESC,e.source_version LIMIT 1) edition CROSS JOIN LATERAL jsonb_array_elements(edition.catalog) p
    WHERE p->>'family'=item.family AND p->>'code'=c.message_code AND p->>'direction' IN ('outbound','both') AND p->'senderRoles' ?| CASE item.role WHEN 'supplier' THEN ARRAY['supplier'] ELSE ARRAY['esco','energy_service_company'] END
     AND (c.transaction_subtype='*' OR c.transaction_subtype=coalesce(p->>'subtype',''))
     AND EXISTS(SELECT FROM public.ediel_message_profiles mp JOIN public.ediel_rule_packs rp ON rp.id=mp.rule_pack_id WHERE mp.message_code=c.message_code AND mp.is_enabled
      AND mp.direction IN ('outbound','both') AND mp.transaction_subtype=coalesce(p->>'subtype','') AND rp.family=item.family AND rp.market='electricity' AND rp.status='active'
      AND rp.valid_from<=current_date AND (rp.valid_to IS NULL OR rp.valid_to>=current_date)))) permitted,
(select jsonb_build_array(count(*),count(*) filter(where nullif(btrim(r.receiver_ediel_id),'') is null),count(*) filter(where r.metadata ? 'platform_actor_route_id'), count(*) filter(where r.is_production_ready)) 
from public.ediel_route_profiles r join public.communication_routes cr on cr.id=r.communication_route_id and cr.company_id=p_company_id 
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
     AND coalesce(nullif(btrim(registry.party_id),''),nullif(btrim(registry.interchange_party_id),''))=btrim(r.receiver_ediel_id)))) matches from scope item;rollback;
