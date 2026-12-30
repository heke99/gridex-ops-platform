-- Endast rollval och koppling vid materialisering. Samma klassning som
-- gridex_materialize_company_operational_routes. En familjerad saknar
-- meddelandekod och är sedan tidigare Z01. Den blir aldrig också Z13.
-- Ingen ny kod, referens, attest, delegation eller sändrätt tilldelas.
-- Behåll befintliga vyers rättigheter, kolumnordning och anroparens RLS.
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
    over (partition by company_id, environment, own_reference) as role_count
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
     cs.current_profile and cs.role_count=1 and cs.actor_ediel_id ~ '^[0-9]{5}$'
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
    over (partition by company_id, environment, own_reference) as role_count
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
left join public.ediel_route_profiles rp
  on rp.company_id = g.company_id
 and rp.communication_route_id = cr.id
 and rp.metadata->>'platform_actor_route_id' = r.id::text
left join public.company_market_party_routes cmpr
  on cmpr.company_id = g.company_id
 and cmpr.market_party_id = g.platform_market_actor_id
 and upper(cmpr.message_family) = upper(coalesce(r.message_family, 'PRODAT'))
 and cmpr.active = true
 and coalesce(cmpr.metadata->>'environment', coalesce(r.environment::text, 'production')) = coalesce(r.environment::text, 'production')
 and coalesce(cmpr.metadata->>'message_code', coalesce(r.metadata->>'message_code', '')) = coalesce(r.metadata->>'message_code', coalesce(cmpr.metadata->>'message_code', ''))
left join company_sender eas
  on eas.company_id = g.company_id
 and eas.environment::text = coalesce(r.environment::text, 'production')
 and (r.message_family is distinct from 'PRODAT' or r.environment is distinct from 'production' or (
     eas.current_profile and eas.role_count=1 and eas.actor_ediel_id ~ '^[0-9]{5}$'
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

-- Utgå från den granskade materialiseraren. Ändra bara de angivna
-- styckena och låt PostgreSQL behålla signatur, ägare och rättigheter.
DO $bind$
DECLARE
 target constant regprocedure:='public.gridex_materialize_company_operational_routes(uuid,text,text,uuid,uuid,text,boolean)'::regprocedure;
 definition text:=pg_get_functiondef(target);
BEGIN
 IF (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid=target)
   IS DISTINCT FROM 'e155d56216226b3a44f3f74a88ea193bdac3d2bd51f989ea83480ea162851ba4'
 THEN RAISE EXCEPTION 'production_route_materializer_changed'; END IF;
 definition:=replace(definition, $old$    select * into v_platform
    from public.platform_actor_routes par$old$,
$new$    -- Lås och kontrollera den valda profilen igen efter eventuellt
    -- parallellt rollbyte. Ett andra anrop får inte reparera samma rad.
    if v_env='production' and r.message_family='PRODAT' and not p_dry_run then
      perform 1 from public.ediel_actor_settings a
        where a.company_id=r.company_id and a.environment=v_env and a.is_active
        order by a.id for share;
      perform 1 from public.platform_actor_routes pr where pr.id=r.platform_actor_route_id for update;
      if not exists (
        select from public.gridex_company_route_readiness_v gr
        where gr.company_id=r.company_id and gr.grid_owner_id=r.grid_owner_id
          and gr.platform_actor_route_id=r.platform_actor_route_id and gr.sender_settings_id=r.sender_settings_id
          and gr.message_family=r.message_family and gr.message_code=r.message_code and gr.environment=v_env
          and gr.blocker_code='platform_route_exists_but_not_materialized'
      ) then raise exception 'production_route_selection_changed' using errcode='40001'; end if;
      if exists (select from public.ediel_route_profiles ep where ep.company_id=r.company_id
        and ep.environment=v_env and ep.message_family=r.message_family
        and ep.metadata->>'platform_actor_route_id'=r.platform_actor_route_id::text)
      then raise exception 'production_route_profile_already_exists'; end if;
    end if;

    select * into v_platform
    from public.platform_actor_routes par$new$);
 definition:=replace(definition, $old$        case when v_registry_utilts then r.sender_settings_id end,$old$,
$new$        case when v_registry_utilts or (v_env='production' and r.message_family='PRODAT') then r.sender_settings_id end,$new$);
 definition:=replace(definition, $old$    if not found
       or coalesce(v_post.operational_route_ready, false) is not true$old$,
$new$    if v_env='production' and r.message_family='PRODAT' and (not found
      or v_post.operational_route_ready is not true or v_post.sender_settings_id is distinct from r.sender_settings_id
      or v_post.communication_route_id is distinct from v_comm_route_id or v_post.ediel_route_profile_id is distinct from v_route_profile_id
      or v_post.company_market_party_route_id is distinct from v_company_party_route_id)
    then raise exception 'production_route_binding_changed' using errcode='40001'; end if;

    if not found
       or coalesce(v_post.operational_route_ready, false) is not true$new$);
 definition:=replace(definition, $old$    if not v_registry_utilts then
    -- ---- Repair null-route outbound rows ----$old$,
$new$    if not v_registry_utilts and (v_env<>'production' or r.message_family<>'PRODAT' or v_message_code='Z01') then
    -- ---- Repair null-route outbound rows ----$new$);
 EXECUTE definition;
 IF (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid=target)
   IS DISTINCT FROM 'fd9cd43551377ae9f857f51055ed573356fca2d332d5972595bec19f9e0c4715'
 THEN RAISE EXCEPTION 'production_route_materializer_not_installed'; END IF;
END $bind$;
