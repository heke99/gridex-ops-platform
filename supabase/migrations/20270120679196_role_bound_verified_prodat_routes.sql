BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL check_function_bodies=on;
-- Behåll ensamrätt för varje bolag, plattformsrad, miljö och familj.
-- Endast två uttryckliga interna PRODAT-bindningar i produktion kan dela
-- en källa. En okänd eller äldre bindning reserverar båda platserna.
-- Utan kod på DDQ-vägen kan en omappad kod redan finnas. Den reserverar
-- också båda platserna. Befintliga rader och deras tillstånd ändras inte.
LOCK TABLE public.ediel_route_profiles IN ACCESS EXCLUSIVE MODE;
-- Läs elreferenserna för fält 311 ur den publicerade utgåvan i 79144.
-- Roll och process prövas fortfarande separat. Ingen ny sändrätt ges.
-- Kompilera en gång så att indexet och vyerna inte beror på dagsdatum.
DO $bind_references$
DECLARE
  periods CONSTANT jsonb := gridex_ediel_rules.current_edition()
    #> '{regler,PRODAT-MOTT-311-KOD,perioder}';
  supplier_ref CONSTANT text := periods #>> '{0,params,tillatna,0}';
  service_ref CONSTANT text := periods #>> '{0,params,tillatna,1}';
BEGIN
  -- Båda publicerade perioderna måste ha samma, granskade ordning.
  IF jsonb_array_length(periods) IS DISTINCT FROM 2
     OR (periods #> '{0,params,tillatna}') IS DISTINCT FROM (periods #> '{1,params,tillatna}')
     OR encode(sha256(convert_to(supplier_ref || '|' || service_ref, 'UTF8')), 'hex')
        IS DISTINCT FROM 'dc922d332e11b124ad8e9aaadea2be70170cf46c6d286fa0cf2ee80018bb1cb9'
  THEN RAISE EXCEPTION 'prodat_role_references_changed'; END IF;
  EXECUTE replace(replace($route_ddl$
ALTER TABLE public.ediel_route_profiles ADD CONSTRAINT ediel_route_profiles_platform_actor_role_excl
 EXCLUDE USING gist (
   company_id WITH =, (metadata->>'platform_actor_route_id') WITH =,
   environment WITH =, (coalesce(message_family,'')) WITH =,
   (CASE WHEN environment='production' AND message_family='PRODAT'
       AND actor_setting_id::text=metadata->>'sender_settings_id'
       AND metadata->>'platform_market_actor_id' IS NOT NULL AND metadata->>'sourceSha256' ~ '^[0-9a-f]{64}$'
     THEN CASE
       WHEN application_reference=@supplier_ref@ AND message_code IN ('Z01','Z03') THEN int4range(0,1)
       WHEN application_reference=@service_ref@ AND (message_code IS NULL OR message_code IN ('Z13','Z18')) THEN int4range(1,2)
       ELSE int4range(0,2) END
     ELSE int4range(0,2) END) WITH &&
 ) WHERE (metadata ? 'platform_actor_route_id');
DROP INDEX public.ediel_route_profiles_platform_actor_route_uidx;

-- Ett godkänt intyg gäller fortfarande endast den egna rollen. Vid
-- kontrollen av konkurrerande poster får bara en fullständigt verifierad
-- koppling för den andra rollen räknas bort, aldrig en lös adress.
$route_ddl$, '@supplier_ref@', quote_literal(supplier_ref)), '@service_ref@', quote_literal(service_ref));
  EXECUTE replace(replace($route_ddl$
DO $guard$
DECLARE
 body text := pg_get_functiondef('gridex_ediel_readiness.verified_grid_owner_targets_v1(uuid,uuid,text,uuid,uuid)'::regprocedure);
 anchor text;
BEGIN
 anchor:='    LEFT JOIN public.ediel_route_profiles own ON own.company_id=company.id AND own.environment=''production''';
 IF cardinality(string_to_array(body,anchor))<>2 THEN RAISE EXCEPTION 'prodat_role_source_changed'; END IF;
 body:=replace(body,anchor,$peer$
    LEFT JOIN LATERAL (
     SELECT p.id AS profile_id,cr.id AS channel_id,m.id AS mapping_id
     FROM public.ediel_route_profiles p
     JOIN public.ediel_actor_settings st ON st.company_id=p.company_id AND st.id=p.actor_setting_id
      AND st.id<>setting.id AND st.environment='production' AND st.is_active
      AND st.actor_ediel_id=company.production_ediel_id AND st.ediel_id=st.actor_ediel_id
      AND (st.valid_from IS NULL OR st.valid_from<=current_date) AND (st.valid_to IS NULL OR st.valid_to>=current_date)
      AND st.application_reference=p.application_reference AND st.default_application_reference=p.application_reference
      AND gridex_ediel_readiness.new_business_role_v1(coalesce(st.role,st.actor_role))=gridex_ediel_readiness.new_business_role_v1(st.actor_role)
     JOIN public.canonical_ediel_profile_identities i ON i.company_id=st.company_id AND i.profile_id=st.id AND i.environment='production'
      AND gridex_ediel_readiness.new_business_role_v1(i.actor_role)=gridex_ediel_readiness.new_business_role_v1(st.actor_role)
     JOIN public.communication_routes cr ON cr.company_id=p.company_id AND cr.id=p.communication_route_id
      AND cr.environment_type='production' AND cr.is_active AND cr.route_type='ediel_partner' AND cr.grid_owner_id=g.id
      AND cr.counterparty_ediel_id=r.party_id AND cr.target_email=r.communication_address AND cr.endpoint=cr.target_email
      AND cr.target_system='production_ediel' AND cr.market_party_role='grid_owner' AND cr.route_group='grid_owner'
      AND cr.supported_payload_version='PRODAT' AND cr.supported_message_families='["PRODAT"]'::jsonb
      AND cr.supported_message_codes=CASE WHEN p.message_code IS NULL THEN '[]'::jsonb ELSE jsonb_build_array(p.message_code) END
      AND cr.auth_config->>'platform_actor_route_id'=r.id::text AND cr.auth_config->>'platform_market_actor_id'=r.actor_id::text
      AND cr.auth_config->>'materialized_from' IN ('gridex_materialize_company_operational_routes','platform_actor_routes')
     JOIN public.company_market_party_routes m ON m.company_id=p.company_id AND m.route_profile_id=p.id AND m.communication_route_id=cr.id
      AND m.environment='production' AND m.message_family='PRODAT' AND m.active AND m.market_party_id=r.actor_id AND m.platform_actor_route_id=r.id
      AND m.message_code IS NOT DISTINCT FROM p.message_code AND m.metadata->>'sender_settings_id'=st.id::text
     WHERE family='PRODAT' AND r.application_reference IS NULL AND nullif(r.metadata->>'message_code','') IS NULL
      AND p.company_id=company.id AND p.environment='production' AND p.message_family='PRODAT'
      AND p.sender_ediel_id=company.production_ediel_id AND p.own_ediel_id=p.sender_ediel_id
      AND p.receiver_ediel_id=r.party_id AND p.counterparty_ediel_id=r.party_id
      AND p.receiver_subaddress IS NOT DISTINCT FROM nullif(r.subaddress,'') AND p.receiver_sub_address IS NOT DISTINCT FROM p.receiver_subaddress
      AND p.receiver_source='fixed_counterparty' AND p.receiver_email=r.communication_address AND p.smtp_to=p.receiver_email
      AND p.metadata->>'platform_actor_route_id'=r.id::text AND p.metadata->>'platform_market_actor_id'=r.actor_id::text
      AND p.metadata->>'sender_settings_id'=st.id::text AND coalesce(p.metadata->>'actor_setting_id',st.id::text)=st.id::text
      AND p.metadata->>'sourceSha256'=src.source_sha256 AND NOT p.metadata ? 'quarantineReason'
      AND NOT EXISTS(SELECT FROM unnest(ARRAY[cr.auth_config,m.metadata,p.metadata]) d
       WHERE coalesce(d->>'actor_setting_id',st.id::text)<>st.id::text
        OR coalesce(d->>'sender_settings_id',st.id::text)<>st.id::text
        OR coalesce(d->>'platform_actor_route_id',r.id::text)<>r.id::text
        OR coalesce(d->>'platform_market_actor_id',r.actor_id::text)<>r.actor_id::text
        OR coalesce(d->>'sourceSha256',src.source_sha256)<>src.source_sha256
        OR coalesce(d->>'application_reference',p.application_reference)<>p.application_reference
        OR coalesce(d->>'applicationReference',p.application_reference)<>p.application_reference
        OR (nullif(d->>'message_code','') IS NOT NULL AND d->>'message_code' IS DISTINCT FROM p.message_code))
      AND p.is_active AND p.is_enabled AND NOT p.is_test_route AND p.default_test_flag=0
      AND (p.valid_from IS NULL OR p.valid_from<=now()) AND (p.valid_to IS NULL OR p.valid_to>now())
      AND coalesce(p.business_code,p.message_code) IS NOT DISTINCT FROM p.message_code
      AND p.ack_policy=p.ack_mode AND p.message_standard='edifact' AND p.payload_format='edifact'
      AND (p.direction IS NULL OR p.direction IN ('outbound','both'))
      AND ((p.production_mode='live' AND p.is_production_ready) OR
       (p.production_mode='shadow' AND NOT p.is_production_ready AND p.metadata->'preparedForApproval'='true'))
      AND p.tls_required AND p.transport_type='smtp' AND p.encryption_mode='smime' AND p.transport_security_mode='required_encrypted'
      AND p.certificate_required AND NOT p.allow_unencrypted_production AND p.security_policy_status='approved'
      AND p.receiver_certificate_id IN (SELECT * FROM gridex_certificate_trust.valid_recipient_certificates_v1(company.id,'production',r.party_id))
      AND EXISTS(SELECT FROM public.ediel_certificates c WHERE c.id=p.receiver_certificate_id AND gridex_ediel_readiness.certificate_is_fetched_v1(c))
      AND EXISTS(SELECT FROM public.audit_logs al WHERE al.company_id=company.id AND al.entity_type='ediel_route_profile'
       AND al.entity_id=p.id::text AND al.metadata->>'communicationRouteId'=cr.id::text AND al.metadata->>'mappingId'=m.id::text
       AND al.metadata->>'receiverCertificateId'=p.receiver_certificate_id::text AND al.metadata->>'platformActorRouteId'=r.id::text
       AND (al.action='verified_grid_owner_route_opened' AND p.production_mode='live' OR
        al.action='verified_grid_owner_route_prepared' AND al.metadata->>'preparedVersion'=p.route_version::text
         AND al.metadata->'preparation'=coalesce(p.metadata->'verifiedGridOwnerProof',p.metadata-'preparedForApproval')
         AND al.metadata->>'relatedEvidence'=encode(sha256(convert_to(jsonb_build_array(cr.auth_config,m.metadata)::text,'UTF8')),'hex')))
      AND ((role_key='esco' AND gridex_ediel_readiness.new_business_role_v1(st.actor_role)='supplier'
        AND p.application_reference=@supplier_ref@ AND (
         (p.message_code='Z03' AND cr.route_scope='supplier_switch' AND p.ack_mode='contrl_and_aperak') OR
         (p.message_code='Z01' AND cr.route_scope='customer_masterdata' AND p.ack_mode='contrl_only')))
       OR (role_key='supplier' AND gridex_ediel_readiness.new_business_role_v1(st.actor_role)='esco'
        AND p.application_reference=@service_ref@ AND cr.route_scope='metering_access'
        AND (p.message_code IS NULL OR p.message_code IN ('Z13','Z18')) AND p.ack_mode='contrl_and_aperak'))
    ) peer ON true
$peer$||anchor||' AND own.id IS DISTINCT FROM peer.profile_id');
 anchor:='    WHERE (p_route_id IS NULL OR r.id=p_route_id) AND r.matches=1 AND r.auto_send_allowed';
 IF cardinality(string_to_array(body,anchor))<>2 THEN RAISE EXCEPTION 'prodat_role_target_changed'; END IF;
 body:=replace(body,anchor,anchor||$proof$
     AND (family<>'PRODAT' OR (
       coalesce(nullif(setting.application_reference,''),CASE role_key WHEN 'supplier' THEN @supplier_ref@ WHEN 'esco' THEN @service_ref@ END)
        =CASE role_key WHEN 'supplier' THEN @supplier_ref@ WHEN 'esco' THEN @service_ref@ END
       AND coalesce(nullif(setting.default_application_reference,''),CASE role_key WHEN 'supplier' THEN @supplier_ref@ WHEN 'esco' THEN @service_ref@ END)
        =CASE role_key WHEN 'supplier' THEN @supplier_ref@ WHEN 'esco' THEN @service_ref@ END
       AND (NOT EXISTS(SELECT FROM public.ediel_actor_settings st WHERE st.company_id=company.id AND st.environment='production'
           AND st.id<>setting.id AND st.is_active AND gridex_ediel_readiness.new_business_role_v1(st.actor_role) IN ('supplier','esco')
           AND (st.valid_from IS NULL OR st.valid_from<=current_date) AND (st.valid_to IS NULL OR st.valid_to>=current_date))
         OR (setting.application_reference=CASE role_key WHEN 'supplier' THEN @supplier_ref@ WHEN 'esco' THEN @service_ref@ END
           AND setting.default_application_reference=setting.application_reference))
       AND (own.id IS NULL OR (
         (role_key<>'esco' OR own.production_mode='disabled' OR
           coalesce(own.metadata->'verifiedGridOwnerProof',own.metadata)->>'sourceSha256'=src.source_sha256)
         AND own.application_reference=CASE role_key WHEN 'supplier' THEN @supplier_ref@ WHEN 'esco' THEN @service_ref@ END
         AND coalesce(own.metadata->>'actor_setting_id',setting.id::text)=setting.id::text
         AND own.metadata->>'sender_settings_id'=setting.id::text))
       AND (role_key<>'esco' OR (
        CASE WHEN coalesce(nullif(r.metadata->>'message_code',''),own.message_code) IS NOT NULL
         THEN coalesce(nullif(r.metadata->>'message_code',''),own.message_code) IN ('Z13','Z18')
         ELSE cap->'codes' <@ '["Z13","Z18"]'::jsonb AND NOT EXISTS(
          SELECT FROM jsonb_array_elements_text(cap->'codes') z(code) WHERE (applications->z.code ? @service_ref@) IS NOT TRUE)
        END))
       AND (peer.profile_id IS NULL OR role_key='esco' OR own.message_code IN ('Z01','Z03')
        OR (own.id IS NULL AND cap->'codes' ? 'Z03'))))
$proof$);
 anchor:='x.id IS DISTINCT FROM own.id)';
 IF cardinality(string_to_array(body,anchor))<>2 THEN RAISE EXCEPTION 'prodat_role_profile_changed'; END IF;
 body:=replace(body,anchor,'x.id IS DISTINCT FROM own.id AND x.id IS DISTINCT FROM peer.profile_id)');
 anchor:='x.id IS DISTINCT FROM own.communication_route_id';
 IF cardinality(string_to_array(body,anchor))<>2 THEN RAISE EXCEPTION 'prodat_role_channel_changed'; END IF;
 body:=replace(body,anchor,anchor||' AND x.id IS DISTINCT FROM peer.channel_id');
 anchor:='x.market_party_id=r.actor_id AND (x.route_profile_id IS DISTINCT FROM own.id OR NOT x.active)';
 IF cardinality(string_to_array(body,anchor))<>2 THEN RAISE EXCEPTION 'prodat_role_mapping_changed'; END IF;
 EXECUTE replace(body,anchor,anchor||' AND x.id IS DISTINCT FROM peer.mapping_id');

 -- Bevara samma process, referens och kvittens som i de kanoniska
 -- projektionerna. Lås även syskonets underlag före det befintliga
 -- exakta återuppslaget. Inget profilval på enbart mottagarens id.
 body:=pg_get_functiondef('public.ediel_open_verified_grid_owner_route_v1(uuid,uuid,text,jsonb,uuid,text,jsonb)'::regprocedure);
 anchor:=' v_source:=gridex_registry_import.route_source_v1(v_registry);';
 IF cardinality(string_to_array(body,anchor))<>2 THEN RAISE EXCEPTION 'prodat_role_write_source_changed'; END IF;
 body:=replace(body,anchor,$projection$
 IF v_family='PRODAT' AND (CASE p_candidate->>'role'
   WHEN 'esco' THEN v_scope='metering_access' AND v_app=@service_ref@ AND v_ack='contrl_and_aperak'
     AND (v_code IS NULL OR v_code IN ('Z13','Z18'))
   WHEN 'supplier' THEN v_scope IN ('supplier_switch','customer_masterdata') AND v_app=@supplier_ref@
   END) IS NOT TRUE THEN RETURN held; END IF;
$projection$||anchor);
 anchor:=' IF NOT EXISTS(SELECT FROM gridex_ediel_readiness.verified_grid_owner_targets_v1(p_company_id,p_actor_user_id,p_capability_fingerprint,v_registry) x';
 IF cardinality(string_to_array(body,anchor))<>2 THEN RAISE EXCEPTION 'prodat_role_write_target_changed'; END IF;
 EXECUTE replace(body,anchor,$lock$
 IF v_family='PRODAT' THEN
  PERFORM 1 FROM public.ediel_route_profiles p
   JOIN public.ediel_actor_settings st ON st.company_id=p.company_id AND st.id=p.actor_setting_id
   JOIN public.communication_routes cr ON cr.company_id=p.company_id AND cr.id=p.communication_route_id
   JOIN public.company_market_party_routes m ON m.company_id=p.company_id AND m.route_profile_id=p.id
   JOIN public.ediel_certificates c ON c.id=p.receiver_certificate_id
   WHERE p.company_id=p_company_id AND p.environment='production' AND p.message_family='PRODAT'
    AND p.metadata->>'platform_actor_route_id'=v_registry::text AND p.actor_setting_id<>v_setting
   ORDER BY p.id FOR SHARE OF p,st,cr,m,c;
 END IF;
$lock$||anchor);
END
$guard$;
$route_ddl$, '@supplier_ref@', quote_literal(supplier_ref)), '@service_ref@', quote_literal(service_ref));
  EXECUTE replace(replace($route_ddl$
-- Vyerna i 79195 behåller standardprocessen Z01. Bara entydiga
-- träffar på aktuell avsändare och den egna länken får räknas med.
create or replace view public.gridex_company_route_readiness_v
with (security_invoker = true) as
with current_profiles as (
  select a.id, a.company_id, a.environment, a.is_active, a.production_send_lock_enabled,
    a.first_production_send_approved, a.actor_ediel_id, a.ediel_id, a.role,
    a.application_reference, a.default_application_reference,
    case when a.actor_role in ('supplier','electricity_supplier') then @supplier_ref@
         when a.actor_role='energy_service_company' then @service_ref@ end as own_reference,
    a.is_active and (a.valid_from is null or a.valid_from <= current_date)
      and (a.valid_to is null or a.valid_to >= current_date) as current_profile
  from public.ediel_actor_settings a
  where coalesce(a.is_active,true)
), company_sender as (
  select p.*, count(*) filter (where current_profile)
    over (partition by company_id, environment, own_reference) as role_count,
    count(*) filter (where current_profile and own_reference is not null)
    over (partition by company_id, environment) as active_profiles
  from current_profiles p
), grid_owner_actor as (
  select
    go.id as grid_owner_id, go.company_id, go.environment,
    go.name as grid_owner_name,
    go.ediel_id as grid_owner_ediel_id,
    go.platform_market_actor_id,
    pma.id as platform_market_actor_id_resolved,
    pma.name as platform_actor_name,
    pma.status as platform_actor_status,
    pma.match_status
  from public.grid_owners go
  left join public.platform_market_actors pma on pma.id = go.platform_market_actor_id
  where coalesce(go.is_active, true) = true
), platform_routes as (
  select
    par.id as platform_actor_route_id, par.application_reference,
    par.actor_id,
    par.message_family,
    coalesce(par.metadata->>'message_code', case when par.message_family = 'PRODAT' then 'Z01' else null end) as message_code,
    par.environment,
    par.communication_address,
    par.party_id,
    par.interchange_party_id,
    par.status,
    par.is_verified,
    par.auto_send_allowed
  from public.platform_actor_routes par
  where par.status = 'active'
), matrix as (
  select
    cs.company_id,
    goa.grid_owner_id,
    goa.grid_owner_name,
    goa.grid_owner_ediel_id,
    goa.platform_market_actor_id,
    pr.platform_actor_route_id,
    pr.message_family,
    pr.message_code,
    pr.environment,
    cs.id as sender_settings_id, cs.own_reference, cs.actor_ediel_id,
    cs.production_send_lock_enabled,
    cs.first_production_send_approved,
    cmpr.id as company_market_party_route_id,
    cmpr.communication_route_id as cmpr_communication_route_id,
    cmpr.route_profile_id as cmpr_route_profile_id
  from company_sender cs
  join grid_owner_actor goa on goa.platform_market_actor_id is not null
    and goa.environment=cs.environment
    and (goa.company_id=cs.company_id or (goa.company_id is null and not exists (
      -- En avstängd egen nätägare får aldrig ersättas med en delad.
      select from public.grid_owners x where x.company_id=cs.company_id and x.environment=cs.environment
        and (x.platform_market_actor_id=goa.platform_market_actor_id or x.ediel_id=goa.grid_owner_ediel_id)
    )))
    and not exists (
      select from public.grid_owners x where x.company_id is not distinct from goa.company_id
        and x.environment=goa.environment and x.id<>goa.grid_owner_id
        and (x.platform_market_actor_id=goa.platform_market_actor_id or x.ediel_id=goa.grid_owner_ediel_id)
    )
  join platform_routes pr on pr.actor_id = goa.platform_market_actor_id
    and pr.environment = cs.environment
    and pr.message_family in ('PRODAT', 'UTILTS')
    and (pr.message_family is distinct from 'PRODAT' or pr.environment is distinct from 'production' or (
     cs.current_profile and cs.role_count=1
     and (cs.active_profiles=1 or (cs.application_reference=cs.own_reference
       and cs.default_application_reference=cs.own_reference))
     and cs.actor_ediel_id ~ '^[0-9]{5}$'
     and (cs.ediel_id is null or cs.ediel_id=cs.actor_ediel_id)
     and (cs.role is null or (cs.own_reference=@supplier_ref@ and cs.role in ('supplier','electricity_supplier'))
       or (cs.own_reference=@service_ref@ and cs.role='energy_service_company'))
     and cs.own_reference=case when pr.message_code in ('Z13','Z14','Z15','Z18')
       then @service_ref@ else @supplier_ref@ end
     and coalesce(nullif(cs.application_reference,''),cs.own_reference)=cs.own_reference
     and coalesce(nullif(cs.default_application_reference,''),cs.own_reference)=cs.own_reference
     and coalesce(nullif(pr.application_reference,''),cs.own_reference)=cs.own_reference
   ))
  left join public.company_market_party_routes cmpr
    on cmpr.company_id = cs.company_id
   and cmpr.market_party_id = pr.actor_id
   and cmpr.message_family = pr.message_family
   and coalesce(cmpr.environment, cmpr.metadata->>'environment') = pr.environment
   and coalesce(nullif(cmpr.message_code, ''), nullif(cmpr.metadata->>'message_code', ''), case when pr.message_family = 'PRODAT' then 'Z01' else '' end) = coalesce(pr.message_code, '')
   and coalesce(cmpr.platform_actor_route_id::text, cmpr.metadata->>'platform_actor_route_id') = pr.platform_actor_route_id::text
   and (pr.environment<>'production' or pr.message_family<>'PRODAT' or
     coalesce(cmpr.metadata->>'sender_settings_id',cs.id::text)=cs.id::text)
   and cmpr.active = true
  where cs.is_active and cs.environment in ('test', 'production')
), resolved as (
  select
    m.*,
    cr.id as communication_route_id,
    erp.id as ediel_route_profile_id,
    coalesce(cr.is_active, false) as communication_route_active,
    coalesce(erp.is_active, false) as profile_active,
    coalesce(erp.is_enabled, false) as profile_enabled,
    coalesce(erp.receiver_ediel_id, cr.counterparty_ediel_id, m.grid_owner_ediel_id) as receiver_ediel_id,
    erp.receiver_certificate_id,
    erp.security_policy_status
  from matrix m
  left join public.communication_routes cr on cr.id = m.cmpr_communication_route_id and cr.company_id=m.company_id
    and cr.grid_owner_id=m.grid_owner_id
  left join public.ediel_route_profiles erp on erp.id = m.cmpr_route_profile_id and erp.company_id=m.company_id
    and erp.communication_route_id=cr.id and erp.environment=m.environment
    and (m.message_family<>'PRODAT' or m.environment<>'production' or (
      erp.message_family='PRODAT' and erp.sender_ediel_id=m.actor_ediel_id
      and erp.application_reference=m.own_reference
      and coalesce(erp.actor_setting_id::text,erp.metadata->>'sender_settings_id')=m.sender_settings_id::text
      and coalesce(erp.metadata->>'sender_settings_id',m.sender_settings_id::text)=m.sender_settings_id::text
      and coalesce(erp.metadata->>'actor_setting_id',m.sender_settings_id::text)=m.sender_settings_id::text
    ))
)
select
  company_id,
  grid_owner_id,
  grid_owner_name,
  grid_owner_ediel_id,
  platform_market_actor_id,
  platform_actor_route_id,
  message_family,
  message_code,
  environment,
  true as actor_registry_ready,
  true as platform_route_ready,
  (company_market_party_route_id is not null and communication_route_active and profile_active and profile_enabled) as operational_route_ready,
  (
    company_market_party_route_id is not null
    and communication_route_active
    and profile_active
    and profile_enabled
    and not (environment = 'production' and coalesce(production_send_lock_enabled, false) = true and coalesce(first_production_send_approved, false) = false)
    and receiver_ediel_id is not null
  ) as send_ready,
  case
    when company_market_party_route_id is null then 'platform_route_exists_but_not_materialized'
    when not communication_route_active then 'communication_route_inactive'
    when not (profile_active and profile_enabled) then 'ediel_route_profile_inactive'
    when environment = 'production' and coalesce(production_send_lock_enabled, false) = true and coalesce(first_production_send_approved, false) = false then 'production_send_locked'
    when receiver_ediel_id is null then 'receiver_ediel_id_missing'
    else null
  end as blocker_code,
  case
    when company_market_party_route_id is null then 'Nätägaren är verifierad i aktörsregistret, men bolagets operativa route är inte materialiserad.'
    when environment = 'production' and coalesce(production_send_lock_enabled, false) = true and coalesce(first_production_send_approved, false) = false then 'Första produktionssändningen kräver platform-admins godkännande.'
    when receiver_ediel_id is null then 'Operativ route saknar mottagande Ediel-ID.'
    when not communication_route_active then 'Communication route är inaktiv.'
    when not (profile_active and profile_enabled) then 'Ediel route profile är inaktiv.'
    else 'Route är operativ och redo enligt grundkontroller.'
  end as readiness_message,
  communication_route_id,
  ediel_route_profile_id,
  company_market_party_route_id,
  sender_settings_id,
  case
    when environment = 'production' and coalesce(production_send_lock_enabled, false) = true and coalesce(first_production_send_approved, false) = false then 'locked'
    when environment = 'production' then 'approved'
    else 'not_applicable'
  end as production_send_lock_status
from resolved;

create or replace view public.gridex_route_materialization_readiness_v
with (security_invoker = true) as
with current_profiles as (
  select a.id, a.company_id, a.environment, a.is_active, a.production_send_lock_enabled,
    a.first_production_send_approved, a.actor_ediel_id, a.ediel_id, a.role,
    a.application_reference, a.default_application_reference,
    case when a.actor_role in ('supplier','electricity_supplier') then @supplier_ref@
         when a.actor_role='energy_service_company' then @service_ref@ end as own_reference,
    a.is_active and (a.valid_from is null or a.valid_from <= current_date)
      and (a.valid_to is null or a.valid_to >= current_date) as current_profile
  from public.ediel_actor_settings a
  where coalesce(a.is_active,true)
), company_sender as (
  select p.*, count(*) filter (where current_profile)
    over (partition by company_id, environment, own_reference) as role_count,
    count(*) filter (where current_profile and own_reference is not null)
    over (partition by company_id, environment) as active_profiles
  from current_profiles p
)
select
  g.company_id,
  g.id as grid_owner_id,
  g.name as grid_owner_name,
  g.platform_market_actor_id,
  r.id as platform_actor_route_id,
  upper(coalesce(r.message_family, 'PRODAT')) as message_family,
  coalesce(r.metadata->>'message_code', case when upper(coalesce(r.message_family, 'PRODAT')) = 'PRODAT' then 'Z01' else null end) as message_code,
  coalesce(r.environment::text, 'production') as environment,
  (
    g.platform_market_actor_id is not null
    and coalesce(g.verification_status, '') in ('verified','needs_route','needs_certificate','needs_contact','needs_subaddress')
  ) as actor_registry_ready,
  (
    r.id is not null
    and coalesce(r.status, '') = 'active' and g.environment=r.environment
    and coalesce(r.is_verified, false) = true
  ) as platform_route_ready,
  (
    cr.id is not null
    and (r.message_family is distinct from 'PRODAT' or r.environment is distinct from 'production' or eas.id is not null)
    and coalesce(cr.is_active, true) = true
    and rp.id is not null
    and coalesce(rp.is_enabled, true) = true
    and coalesce(rp.is_active, true) = true
    and coalesce(cr.environment_type::text, rp.environment::text, r.environment::text) = coalesce(r.environment::text, 'production')
  ) as operational_route_ready,
  (
    cr.id is not null
    and (r.message_family is distinct from 'PRODAT' or r.environment is distinct from 'production' or eas.id is not null)
    and rp.id is not null
    and nullif(btrim(coalesce(rp.sender_ediel_id, '')), '') is not null
    and nullif(btrim(coalesce(rp.receiver_ediel_id, g.ediel_id, '')), '') is not null
    and nullif(btrim(coalesce(cr.target_email, '')), '') is not null
    and not (
      coalesce(eas.production_send_lock_enabled, false) = true
      and coalesce(eas.first_production_send_approved, false) = false
      and coalesce(r.environment::text, 'production') = 'production'
    )
  ) as send_ready,
  case
    when r.message_family='PRODAT' and r.environment='production' and eas.id is null then 'sender_settings_missing'
    when r.id is not null and cr.id is null then 'platform_route_exists_but_not_materialized'
    when cr.id is null then 'operational_route_missing'
    when rp.id is null then 'operational_route_missing'
    when coalesce(cr.environment_type::text, rp.environment::text, r.environment::text) <> coalesce(r.environment::text, 'production') then 'environment_mismatch'
    when coalesce(eas.production_send_lock_enabled, false) = true
      and coalesce(eas.first_production_send_approved, false) = false
      and coalesce(r.environment::text, 'production') = 'production' then 'production_send_locked'
    else null
  end as blocker_code,
  case
    when r.message_family='PRODAT' and r.environment='production' and eas.id is null then 'Kontrollera avsändarens roll och profil för denna PRODAT-väg.'
    when r.id is not null and cr.id is null then 'Nätägaren är verifierad i aktörsregistret, men operativ route saknas.'
    when cr.id is null or rp.id is null then 'Operativ route eller route profile saknas.'
    when coalesce(cr.environment_type::text, rp.environment::text, r.environment::text) <> coalesce(r.environment::text, 'production') then 'Miljö stämmer inte mellan aktörsregister, communication route och route profile.'
    when coalesce(eas.production_send_lock_enabled, false) = true
      and coalesce(eas.first_production_send_approved, false) = false
      and coalesce(r.environment::text, 'production') = 'production' then 'Första produktionssändningen kräver plattformsadministratörens godkännande.'
    else 'Routekedjan är redo.'
  end as readiness_message,
  cr.id as communication_route_id,
  rp.id as ediel_route_profile_id,
  cmpr.id as company_market_party_route_id,
  eas.id as sender_settings_id
from public.grid_owners g
left join public.platform_actor_routes r
  on r.actor_id = g.platform_market_actor_id
 and coalesce(r.status, '') = 'active' and g.environment=r.environment
 and coalesce(r.is_verified, false) = true
left join public.communication_routes cr
  on cr.company_id = g.company_id
 and cr.grid_owner_id = g.id
 and cr.auth_config->>'platform_actor_route_id' = r.id::text
 and (r.environment<>'production' or r.message_family<>'PRODAT' or
   (cr.route_scope='metering_access') = coalesce(r.metadata->>'message_code' in ('Z13','Z14','Z15','Z18'),false))
left join public.ediel_route_profiles rp
  on rp.company_id = g.company_id
 and rp.communication_route_id = cr.id
 and rp.metadata->>'platform_actor_route_id' = r.id::text
left join public.company_market_party_routes cmpr
  on cmpr.company_id = g.company_id
 and cmpr.market_party_id = g.platform_market_actor_id
 and (r.environment<>'production' or r.message_family<>'PRODAT' or
   (cmpr.route_profile_id=rp.id and cmpr.communication_route_id=cr.id and cmpr.platform_actor_route_id=r.id))
 and upper(cmpr.message_family) = upper(coalesce(r.message_family, 'PRODAT'))
 and cmpr.active = true
 and coalesce(cmpr.metadata->>'environment', coalesce(r.environment::text, 'production')) = coalesce(r.environment::text, 'production')
 and coalesce(cmpr.metadata->>'message_code', coalesce(r.metadata->>'message_code', '')) = coalesce(r.metadata->>'message_code', coalesce(cmpr.metadata->>'message_code', ''))
left join company_sender eas
  on eas.company_id = g.company_id
 and eas.environment::text = coalesce(r.environment::text, 'production')
 and (r.message_family is distinct from 'PRODAT' or r.environment is distinct from 'production' or (
     eas.current_profile and eas.role_count=1
     and (eas.active_profiles=1 or (eas.application_reference=eas.own_reference
       and eas.default_application_reference=eas.own_reference))
     and eas.actor_ediel_id ~ '^[0-9]{5}$'
     and (eas.ediel_id is null or eas.ediel_id=eas.actor_ediel_id)
     and (eas.role is null or (eas.own_reference=@supplier_ref@ and eas.role in ('supplier','electricity_supplier'))
       or (eas.own_reference=@service_ref@ and eas.role='energy_service_company'))
     and eas.own_reference=case when (r.metadata->>'message_code') in ('Z13','Z14','Z15','Z18')
       then @service_ref@ else @supplier_ref@ end
     and coalesce(nullif(eas.application_reference,''),eas.own_reference)=eas.own_reference
     and coalesce(nullif(eas.default_application_reference,''),eas.own_reference)=eas.own_reference
     and coalesce(nullif(r.application_reference,''),eas.own_reference)=eas.own_reference
   ))
 and (r.message_family is distinct from 'PRODAT' or r.environment is distinct from 'production' or rp.id is null or (
   rp.message_family='PRODAT' and rp.environment='production' and rp.sender_ediel_id=eas.actor_ediel_id
   and rp.application_reference=eas.own_reference
   and coalesce(rp.actor_setting_id::text,rp.metadata->>'sender_settings_id')=eas.id::text
   and coalesce(rp.metadata->>'sender_settings_id',eas.id::text)=eas.id::text
   and coalesce(rp.metadata->>'actor_setting_id',eas.id::text)=eas.id::text
 ))
where g.platform_market_actor_id is not null;
$route_ddl$, '@supplier_ref@', quote_literal(supplier_ref)), '@service_ref@', quote_literal(service_ref));
END
$bind_references$;

COMMIT;
