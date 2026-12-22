-- Vägen för leverantörsbytet (Z03) till varje nätägare.
-- 1. Aktörsregistret har en väg per meddelandefamilj och säger inte vilken kod den gäller. Vyn antog Z01, så ingen väg för
--    Z03 kunde skapas. Nu visas båda, och bolagets väg skapas för den kod som valts.
-- 2. Godkännandet av den första skarpa sändningen låste aldrig upp bolagets avsändare: låset lästes ur en kolumn som inget
--    skrev, och ur en gammal kopia på vägen. Nu skrivs beslutet dit när plattformsadministratören fattar det.
--    Bolag som redan är i drift med ett sparat godkännande får det skrivet en gång, sist i filen.
--    Efter en ny inläsning av registerfilen finns nätägaren två gånger, med och utan källa. Då gäller bara vägen med källa.
-- 3. En nätägare utan underadress stoppades för gott. En plattformsadministratör kan nu bekräfta det, med källa.

-- Bolagets väg är en per kod. Indexet tillät bara en per familj, så Z03 kunde inte finnas bredvid Z01.
drop index public.ediel_route_profiles_platform_actor_route_uidx;
create unique index ediel_route_profiles_platform_actor_route_uidx on public.ediel_route_profiles
  (company_id, (metadata ->> 'platform_actor_route_id'), environment, coalesce(message_family, ''), coalesce(message_code, ''))
  where metadata ? 'platform_actor_route_id';

create or replace view public.gridex_company_route_readiness_v with (security_invoker = true) as
 WITH company_sender AS (
         SELECT eas.id AS sender_settings_id,
            eas.company_id,
            eas.environment,
            eas.ediel_id,
            eas.actor_ediel_id,
            eas.role,
            eas.actor_role,
            eas.market_roles,
            eas.production_send_lock_enabled,
            eas.first_production_send_approved,
            eas.is_active
           FROM public.ediel_actor_settings eas
          WHERE eas.is_active = true
        ), grid_owner_actor AS (
         SELECT go.id AS grid_owner_id,
            go.name AS grid_owner_name,
            go.ediel_id AS grid_owner_ediel_id,
            go.platform_market_actor_id,
            pma.id AS platform_market_actor_id_resolved,
            pma.name AS platform_actor_name,
            pma.status AS platform_actor_status,
            pma.match_status
           FROM public.grid_owners go
             LEFT JOIN public.platform_market_actors pma ON pma.id = go.platform_market_actor_id
          WHERE COALESCE(go.is_active, true) = true
        ), platform_routes AS (
         SELECT par.id AS platform_actor_route_id,
            par.actor_id,
            par.message_family,
            code.message_code,
            par.environment,
            par.communication_address,
            par.party_id,
            par.interchange_party_id,
            par.status,
            par.is_verified,
            par.auto_send_allowed
           FROM public.platform_actor_routes par
             CROSS JOIN LATERAL unnest(CASE
                 WHEN par.metadata ->> 'message_code'::text IS NOT NULL THEN ARRAY[par.metadata ->> 'message_code'::text]
                 WHEN par.message_family = 'PRODAT'::text THEN ARRAY['Z01'::text, 'Z03'::text]
                 ELSE ARRAY[NULL::text]
             END) code(message_code)
          WHERE par.status = 'active'::text
            AND NOT (par.registry_market IS NULL AND EXISTS (
                SELECT 1 FROM public.platform_actor_routes qualified
                 WHERE qualified.actor_id = par.actor_id AND qualified.message_family = par.message_family AND qualified.environment = par.environment
                   AND qualified.registry_market = 'EL'::text AND qualified.status = 'active'::text AND qualified.is_verified))
        ), matrix AS (
         SELECT cs.company_id,
            goa.grid_owner_id,
            goa.grid_owner_name,
            goa.grid_owner_ediel_id,
            goa.platform_market_actor_id,
            pr.platform_actor_route_id,
            pr.message_family,
            pr.message_code,
            pr.environment,
            cs.sender_settings_id,
            cs.production_send_lock_enabled,
            cs.first_production_send_approved,
            cmpr.id AS company_market_party_route_id,
            cmpr.communication_route_id AS cmpr_communication_route_id,
            cmpr.route_profile_id AS cmpr_route_profile_id
           FROM company_sender cs
             JOIN grid_owner_actor goa ON goa.platform_market_actor_id IS NOT NULL
             JOIN platform_routes pr ON pr.actor_id = goa.platform_market_actor_id AND pr.environment = cs.environment AND (pr.message_family = ANY (ARRAY['PRODAT'::text, 'UTILTS'::text]))
             LEFT JOIN public.company_market_party_routes cmpr ON cmpr.company_id = cs.company_id AND cmpr.market_party_id = pr.actor_id AND cmpr.message_family = pr.message_family AND COALESCE(cmpr.environment, cmpr.metadata ->> 'environment'::text) = pr.environment AND COALESCE(NULLIF(cmpr.message_code, ''::text), NULLIF(cmpr.metadata ->> 'message_code'::text, ''::text),
                CASE
                    WHEN pr.message_family = 'PRODAT'::text THEN 'Z01'::text
                    ELSE ''::text
                END) = COALESCE(pr.message_code, ''::text) AND COALESCE(cmpr.platform_actor_route_id::text, cmpr.metadata ->> 'platform_actor_route_id'::text) = pr.platform_actor_route_id::text AND cmpr.active = true
          WHERE cs.environment = ANY (ARRAY['test'::text, 'production'::text])
        ), resolved AS (
         SELECT m.company_id,
            m.grid_owner_id,
            m.grid_owner_name,
            m.grid_owner_ediel_id,
            m.platform_market_actor_id,
            m.platform_actor_route_id,
            m.message_family,
            m.message_code,
            m.environment,
            m.sender_settings_id,
            m.production_send_lock_enabled,
            m.first_production_send_approved,
            m.company_market_party_route_id,
            m.cmpr_communication_route_id,
            m.cmpr_route_profile_id,
            cr.id AS communication_route_id,
            erp.id AS ediel_route_profile_id,
            COALESCE(cr.is_active, false) AS communication_route_active,
            COALESCE(erp.is_active, false) AS profile_active,
            COALESCE(erp.is_enabled, false) AS profile_enabled,
            COALESCE(erp.receiver_ediel_id, cr.counterparty_ediel_id, m.grid_owner_ediel_id) AS receiver_ediel_id,
            erp.receiver_certificate_id,
            erp.security_policy_status
           FROM matrix m
             LEFT JOIN public.communication_routes cr ON cr.id = m.cmpr_communication_route_id
             LEFT JOIN public.ediel_route_profiles erp ON erp.id = m.cmpr_route_profile_id
        )
 SELECT company_id,
    grid_owner_id,
    grid_owner_name,
    grid_owner_ediel_id,
    platform_market_actor_id,
    platform_actor_route_id,
    message_family,
    message_code,
    environment,
    true AS actor_registry_ready,
    true AS platform_route_ready,
    company_market_party_route_id IS NOT NULL AND communication_route_active AND profile_active AND profile_enabled AS operational_route_ready,
    company_market_party_route_id IS NOT NULL AND communication_route_active AND profile_active AND profile_enabled AND NOT (environment = 'production'::text AND COALESCE(production_send_lock_enabled, false) = true AND COALESCE(first_production_send_approved, false) = false) AND receiver_ediel_id IS NOT NULL AS send_ready,
        CASE
            WHEN company_market_party_route_id IS NULL THEN 'platform_route_exists_but_not_materialized'::text
            WHEN NOT communication_route_active THEN 'communication_route_inactive'::text
            WHEN NOT (profile_active AND profile_enabled) THEN 'ediel_route_profile_inactive'::text
            WHEN environment = 'production'::text AND COALESCE(production_send_lock_enabled, false) = true AND COALESCE(first_production_send_approved, false) = false THEN 'production_send_locked'::text
            WHEN receiver_ediel_id IS NULL THEN 'receiver_ediel_id_missing'::text
            ELSE NULL::text
        END AS blocker_code,
        CASE
            WHEN company_market_party_route_id IS NULL THEN 'Nätägaren är verifierad i aktörsregistret, men bolagets operativa route är inte materialiserad.'::text
            WHEN environment = 'production'::text AND COALESCE(production_send_lock_enabled, false) = true AND COALESCE(first_production_send_approved, false) = false THEN 'Första produktionssändningen kräver platform-admins godkännande.'::text
            WHEN receiver_ediel_id IS NULL THEN 'Operativ route saknar mottagande Ediel-ID.'::text
            WHEN NOT communication_route_active THEN 'Communication route är inaktiv.'::text
            WHEN NOT (profile_active AND profile_enabled) THEN 'Ediel route profile är inaktiv.'::text
            ELSE 'Route är operativ och redo enligt grundkontroller.'::text
        END AS readiness_message,
    communication_route_id,
    ediel_route_profile_id,
    company_market_party_route_id,
    sender_settings_id,
        CASE
            WHEN environment = 'production'::text AND COALESCE(production_send_lock_enabled, false) = true AND COALESCE(first_production_send_approved, false) = false THEN 'locked'::text
            WHEN environment = 'production'::text THEN 'approved'::text
            ELSE 'not_applicable'::text
        END AS production_send_lock_status
   FROM resolved;

CREATE OR REPLACE FUNCTION public.gridex_materialize_company_operational_routes(p_company_id uuid, p_environment text DEFAULT NULL::text, p_message_family text DEFAULT NULL::text, p_grid_owner_id uuid DEFAULT NULL::uuid, p_platform_actor_route_id uuid DEFAULT NULL::uuid, p_message_code text DEFAULT NULL::text, p_dry_run boolean DEFAULT true)
 RETURNS TABLE(result_status text, reason_code text, company_id uuid, grid_owner_id uuid, grid_owner_name text, grid_owner_ediel_id text, platform_actor_route_id uuid, message_family text, message_code text, environment text, communication_route_id uuid, ediel_route_profile_id uuid, company_market_party_route_id uuid, repaired_outbound_count integer, repaired_customer_info_count integer, details jsonb)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  r record;
  v_platform record;
  v_sender record;
  v_route_scope text;
  v_message_code text;
  v_env text;
  v_env_type public.ediel_environment_type;
  v_target_system text;
  v_comm_route_id uuid;
  v_route_profile_id uuid;
  v_company_party_route_id uuid;
  v_receiver_ediel_id text;
  v_receiver_subaddress text;
  v_sender_ediel_id text;
  v_sender_subaddress text;
  v_rule_reference text;
  v_rule_process text;
  v_is_customer_data_request boolean;
  v_application_reference text;
  v_existing_id uuid;
  v_post record;
  v_repaired_outbound_count integer;
  v_repaired_customer_info_count integer;
  v_now timestamptz;
begin
  if p_company_id is null then
    raise exception 'p_company_id is required';
  end if;

  -- Guard: if p_grid_owner_id is provided without p_platform_actor_route_id
  -- or vice-versa (except p_grid_owner_id alone is allowed as filter), both
  -- narrow the candidate set. Wide apply requires both to be null.

  for r in
    select *
    from public.gridex_company_route_readiness_v gr
    where gr.company_id = p_company_id
      and coalesce(gr.operational_route_ready, false) = false
      and coalesce(gr.platform_route_ready, false) = true
      and gr.blocker_code = 'platform_route_exists_but_not_materialized'
      and gr.sender_settings_id is not null
      and gr.platform_actor_route_id is not null
      and gr.grid_owner_id is not null
      and nullif(gr.grid_owner_ediel_id, '') is not null
      and gr.environment in ('test', 'production')
      and (p_environment is null or gr.environment = p_environment)
      and (p_message_family is null or gr.message_family = upper(p_message_family))
      -- Single-route filters (safe: narrows to at most one candidate)
      and (p_grid_owner_id is null or gr.grid_owner_id = p_grid_owner_id)
      and (p_platform_actor_route_id is null or gr.platform_actor_route_id = p_platform_actor_route_id)
      and (p_message_code is null or coalesce(gr.message_code, '') = p_message_code or (p_message_code = 'Z01' and gr.message_code is null and upper(coalesce(gr.message_family, '')) = 'PRODAT'))
    order by gr.environment, gr.grid_owner_name, gr.message_family, gr.message_code nulls first
  loop
    v_comm_route_id := null;
    v_route_profile_id := null;
    v_company_party_route_id := null;
    v_repaired_outbound_count := 0;
    v_repaired_customer_info_count := 0;
    v_now := now();
    v_env := r.environment;
    v_message_code := nullif(r.message_code, '');
    if upper(coalesce(r.message_family, '')) = 'PRODAT' and v_message_code is null then
      v_message_code := 'Z01';
    end if;
    if upper(coalesce(r.message_family, '')) = 'UTILTS' and v_message_code = '' then
      v_message_code := null;
    end if;

    -- Route scope from central matrix
    v_route_scope := case
      when upper(coalesce(r.message_family, '')) = 'PRODAT' then
        case
          when v_message_code in ('Z03','Z04','Z05','Z06','Z09','Z10') then 'supplier_switch'
          when v_message_code in ('Z13','Z14','Z15','Z18')             then 'metering_access'
          else 'customer_masterdata'
        end
      when upper(coalesce(r.message_family, '')) = 'UTILTS' then 'meter_values'
      else 'customer_masterdata'
    end;

    if v_env = 'production' then
      v_env_type := 'production'::public.ediel_environment_type;
      v_target_system := 'production_ediel';
    elsif v_env = 'test' then
      v_env_type := 'agt_test'::public.ediel_environment_type;
      v_target_system := 'ediel';
    else
      result_status := 'skipped';
      reason_code := 'environment_not_resolved';
      company_id := r.company_id;
      grid_owner_id := r.grid_owner_id;
      grid_owner_name := r.grid_owner_name;
      grid_owner_ediel_id := r.grid_owner_ediel_id;
      platform_actor_route_id := r.platform_actor_route_id;
      message_family := r.message_family;
      message_code := v_message_code;
      environment := r.environment;
      communication_route_id := null;
      ediel_route_profile_id := null;
      company_market_party_route_id := null;
      repaired_outbound_count := 0;
      repaired_customer_info_count := 0;
      details := jsonb_build_object('next_required_action', 'Välj test eller production innan materialisering.');
      return next;
      continue;
    end if;

    select * into v_platform
    from public.platform_actor_routes par
    where par.id = r.platform_actor_route_id
      and par.environment = v_env
      and par.status = 'active'
      and par.is_verified = true
    limit 1;

    if not found or nullif(coalesce(v_platform.communication_address, ''), '') is null then
      result_status := 'skipped';
      reason_code := 'platform_route_missing_or_not_verified';
      company_id := r.company_id;
      grid_owner_id := r.grid_owner_id;
      grid_owner_name := r.grid_owner_name;
      grid_owner_ediel_id := r.grid_owner_ediel_id;
      platform_actor_route_id := r.platform_actor_route_id;
      message_family := r.message_family;
      message_code := v_message_code;
      environment := r.environment;
      communication_route_id := null;
      ediel_route_profile_id := null;
      company_market_party_route_id := null;
      repaired_outbound_count := 0;
      repaired_customer_info_count := 0;
      details := jsonb_build_object('next_required_action', 'Verifiera global route och kommunikationsadress.');
      return next;
      continue;
    end if;

    select * into v_sender
    from public.ediel_actor_settings eas
    where eas.id = r.sender_settings_id
      and eas.company_id = r.company_id
      and eas.environment = v_env
      and eas.is_active = true
    limit 1;

    if not found then
      result_status := 'skipped';
      reason_code := 'sender_settings_missing';
      company_id := r.company_id;
      grid_owner_id := r.grid_owner_id;
      grid_owner_name := r.grid_owner_name;
      grid_owner_ediel_id := r.grid_owner_ediel_id;
      platform_actor_route_id := r.platform_actor_route_id;
      message_family := r.message_family;
      message_code := v_message_code;
      environment := r.environment;
      communication_route_id := null;
      ediel_route_profile_id := null;
      company_market_party_route_id := null;
      repaired_outbound_count := 0;
      repaired_customer_info_count := 0;
      details := jsonb_build_object('next_required_action', 'Lägg in aktiv Ediel-aktör för bolag och miljö.');
      return next;
      continue;
    end if;

    v_receiver_ediel_id := coalesce(nullif(v_platform.party_id, ''), nullif(v_platform.interchange_party_id, ''), nullif(r.grid_owner_ediel_id, ''));
    v_receiver_subaddress := nullif(v_platform.subaddress, '');
    v_sender_ediel_id := coalesce(nullif(v_sender.ediel_id, ''), nullif(v_sender.actor_ediel_id, ''));
    v_sender_subaddress := case
      when upper(coalesce(r.message_family, '')) = 'PRODAT'
        then coalesce(nullif(v_sender.sender_subaddress_prodat, ''), nullif(v_sender.sender_subaddress, ''))
      else coalesce(nullif(v_sender.sender_subaddress, ''))
    end;
    -- Referensen hämtas ur regelversionerna för meddelandet. För UTILTS gäller mätvärdenas version, oavsett kod på vägen.
    select nullif(rv.default_application_reference, ''), rv.business_process into v_rule_reference, v_rule_process
    from public.ediel_rule_versions rv
    where rv.message_family = upper(coalesce(r.message_family, ''))
      and rv.message_code = case when upper(coalesce(r.message_family, '')) = 'UTILTS' then 'E66' else v_message_code end
      and rv.status = 'active' and rv.is_active
      and rv.environment in ('both', v_env)
      and rv.valid_from <= current_date and (rv.valid_to is null or rv.valid_to >= current_date)
    order by rv.valid_from desc
    limit 1;
    v_application_reference := coalesce(
      nullif(v_platform.application_reference, ''),
      case when v_route_scope = 'supplier_switch' then v_rule_reference end,
      nullif(v_sender.application_reference, ''),
      nullif(v_sender.default_application_reference, ''),
      v_rule_reference
    );

    if v_application_reference is null or (v_route_scope = 'supplier_switch' and nullif(v_platform.application_reference, '') is null and v_rule_reference is null) then
      result_status := 'skipped';
      reason_code := 'application_reference_rule_missing';
      company_id := r.company_id;
      grid_owner_id := r.grid_owner_id;
      grid_owner_name := r.grid_owner_name;
      grid_owner_ediel_id := r.grid_owner_ediel_id;
      platform_actor_route_id := r.platform_actor_route_id;
      message_family := r.message_family;
      message_code := v_message_code;
      environment := r.environment;
      communication_route_id := null;
      ediel_route_profile_id := null;
      company_market_party_route_id := null;
      repaired_outbound_count := 0;
      repaired_customer_info_count := 0;
      details := jsonb_build_object('next_required_action', 'Ediels regelversion för meddelandet saknar referens. Plattformens administratör lägger in den.');
      return next;
      continue;
    end if;

    if v_sender_ediel_id is null or v_receiver_ediel_id is null then
      result_status := 'skipped';
      reason_code := 'ediel_identity_missing';
      company_id := r.company_id;
      grid_owner_id := r.grid_owner_id;
      grid_owner_name := r.grid_owner_name;
      grid_owner_ediel_id := r.grid_owner_ediel_id;
      platform_actor_route_id := r.platform_actor_route_id;
      message_family := r.message_family;
      message_code := v_message_code;
      environment := r.environment;
      communication_route_id := null;
      ediel_route_profile_id := null;
      company_market_party_route_id := null;
      repaired_outbound_count := 0;
      repaired_customer_info_count := 0;
      details := jsonb_build_object('sender_ediel_id_present', v_sender_ediel_id is not null, 'receiver_ediel_id_present', v_receiver_ediel_id is not null);
      return next;
      continue;
    end if;

    if p_dry_run then
      result_status := 'dry_run';
      reason_code := null;
      company_id := r.company_id;
      grid_owner_id := r.grid_owner_id;
      grid_owner_name := r.grid_owner_name;
      grid_owner_ediel_id := r.grid_owner_ediel_id;
      platform_actor_route_id := r.platform_actor_route_id;
      message_family := r.message_family;
      message_code := v_message_code;
      environment := r.environment;
      communication_route_id := null;
      ediel_route_profile_id := null;
      company_market_party_route_id := null;
      repaired_outbound_count := 0;
      repaired_customer_info_count := 0;
      details := jsonb_build_object(
        'communication_route', jsonb_build_object('route_type', 'ediel_partner', 'route_scope', v_route_scope, 'target_system', v_target_system, 'target_email', v_platform.communication_address, 'environment_type', v_env_type::text),
        'route_profile', jsonb_build_object('sender_ediel_id', v_sender_ediel_id, 'receiver_ediel_id', v_receiver_ediel_id, 'message_family', r.message_family, 'message_code', v_message_code, 'ack_mode', 'contrl_and_aperak'),
        'company_market_party_route', jsonb_build_object('market_party_id', v_platform.actor_id, 'platform_actor_route_id', r.platform_actor_route_id)
      );
      return next;
      continue;
    end if;

    -- ---- communication_routes ----
    select cr.id into v_existing_id
    from public.communication_routes cr
    where cr.company_id = r.company_id
      and cr.grid_owner_id = r.grid_owner_id
      and cr.route_scope = v_route_scope
      and cr.auth_config->>'platform_actor_route_id' = r.platform_actor_route_id::text
    order by cr.updated_at desc nulls last, cr.created_at desc nulls last
    limit 1;

    if v_existing_id is null then
      insert into public.communication_routes (
        company_id, route_name, is_active, route_scope, route_type, route_group,
        grid_owner_id, target_system, endpoint, target_email, auth_config,
        supported_payload_version, supported_message_families, supported_message_codes,
        environment_type, market_party_role, counterparty_ediel_id, notes, created_at, updated_at
      ) values (
        r.company_id,
        coalesce(r.grid_owner_name, 'Nätägare') || ' ' || coalesce(r.message_family, 'PRODAT') || ' ' || v_env,
        true,
        v_route_scope,
        'ediel_partner',
        'grid_owner',
        r.grid_owner_id,
        v_target_system,
        v_platform.communication_address,
        v_platform.communication_address,
        jsonb_build_object(
          'platform_actor_route_id', r.platform_actor_route_id,
          'platform_market_actor_id', v_platform.actor_id,
          'materialized_from', 'gridex_materialize_company_operational_routes',
          'message_family', r.message_family,
          'message_code', v_message_code,
          'environment', v_env,
          'receiver_subaddress_status', v_platform.metadata->>'subaddress_status',
          'blank_subaddress_requires_review', coalesce((v_platform.metadata->>'blank_subaddress_requires_review')::boolean, false)
        ),
        r.message_family,
        jsonb_build_array(r.message_family),
        case when v_message_code is null then '[]'::jsonb else jsonb_build_array(v_message_code) end,
        v_env_type,
        'grid_owner',
        v_receiver_ediel_id,
        'Materialiserad från verifierad aktörsregister-route.',
        v_now,
        v_now
      ) returning id into v_comm_route_id;
    else
      update public.communication_routes
      set
        route_name = coalesce(r.grid_owner_name, 'Nätägare') || ' ' || coalesce(r.message_family, 'PRODAT') || ' ' || v_env,
        is_active = true,
        route_type = 'ediel_partner',
        route_scope = v_route_scope,
        route_group = 'grid_owner',
        target_system = v_target_system,
        endpoint = v_platform.communication_address,
        target_email = v_platform.communication_address,
        auth_config = coalesce(auth_config, '{}'::jsonb) || jsonb_build_object(
          'platform_actor_route_id', r.platform_actor_route_id,
          'platform_market_actor_id', v_platform.actor_id,
          'materialized_from', 'gridex_materialize_company_operational_routes',
          'message_family', r.message_family,
          'message_code', v_message_code,
          'environment', v_env
        ),
        supported_payload_version = r.message_family,
        supported_message_families = jsonb_build_array(r.message_family),
        supported_message_codes = case when v_message_code is null then '[]'::jsonb else jsonb_build_array(v_message_code) end,
        environment_type = v_env_type,
        market_party_role = 'grid_owner',
        counterparty_ediel_id = v_receiver_ediel_id,
        updated_at = v_now
      where id = v_existing_id
      returning id into v_comm_route_id;
    end if;

    -- En väg ur den nya registerfilen ersätter bolagets väg ur det gamla registret. Den gamla saknar källa och kan aldrig skickas på.
    if v_platform.registry_market = 'EL' then
      with replaced as (
        update public.communication_routes cr set is_active = false, updated_at = v_now
        where cr.company_id = r.company_id and cr.grid_owner_id = r.grid_owner_id and cr.route_scope = v_route_scope and cr.id <> v_comm_route_id and cr.is_active
          and exists (select 1 from public.platform_actor_routes legacy
            where legacy.id::text = cr.auth_config->>'platform_actor_route_id' and legacy.actor_id = v_platform.actor_id
              and legacy.message_family = v_platform.message_family and legacy.environment = v_env and legacy.registry_market is null)
        returning cr.id
      ), retired_profiles as (
        update public.ediel_route_profiles erp set is_active = false, is_enabled = false, updated_at = v_now
        where erp.company_id = r.company_id and erp.communication_route_id in (select id from replaced) returning erp.id
      )
      update public.company_market_party_routes cmpr set active = false, updated_at = v_now
      where cmpr.company_id = r.company_id and cmpr.active and cmpr.communication_route_id in (select id from replaced);
    end if;

    -- ---- ediel_route_profiles ----
    select erp.id into v_existing_id
    from public.ediel_route_profiles erp
    where erp.company_id = r.company_id
      and erp.communication_route_id = v_comm_route_id
      and erp.environment = v_env
      and coalesce(erp.metadata->>'platform_actor_route_id', '') = r.platform_actor_route_id::text
    order by erp.updated_at desc nulls last, erp.created_at desc nulls last
    limit 1;

    if v_existing_id is null then
      insert into public.ediel_route_profiles (
        company_id, communication_route_id, environment, environment_type, route_name,
        route_type, payload_format, message_standard, ack_mode, default_test_flag,
        default_timezone, sender_ediel_id, own_ediel_id, sender_sub_address,
        sender_subaddress, own_subaddress, receiver_ediel_id, counterparty_ediel_id,
        receiver_sub_address, receiver_subaddress, counterparty_subaddress,
        receiver_name, application_reference, message_family, message_code,
        default_message_version, mailbox, encryption_mode, transport_type,
        ack_policy, is_active, is_enabled, metadata, created_at, updated_at
      ) values (
        r.company_id,
        v_comm_route_id,
        v_env,
        v_env_type,
        coalesce(r.grid_owner_name, 'Nätägare') || ' ' || coalesce(r.message_family, 'PRODAT'),
        'email',
        'edifact',
        'edifact',
        'contrl_and_aperak',
        case when v_env = 'production' then 0 else 1 end,
        1,
        v_sender_ediel_id,
        v_sender_ediel_id,
        v_sender_subaddress,
        v_sender_subaddress,
        v_sender_subaddress,
        v_receiver_ediel_id,
        v_receiver_ediel_id,
        v_receiver_subaddress,
        v_receiver_subaddress,
        v_receiver_subaddress,
        r.grid_owner_name,
        v_application_reference,
        r.message_family,
        v_message_code,
        case when upper(coalesce(r.message_family, '')) = 'PRODAT' then '26A' else null end,
        null,
        case when upper(coalesce(r.message_family, '')) = 'PRODAT' then 'smime' else 'none' end,
        'smtp',
        'contrl_and_aperak',
        true,
        true,
        jsonb_build_object(
          'platform_actor_route_id', r.platform_actor_route_id,
          'platform_market_actor_id', v_platform.actor_id,
          'sender_settings_id', r.sender_settings_id,
          'production_send_lock_status', r.production_send_lock_status,
          'receiver_subaddress_status', case when v_receiver_subaddress is null then v_platform.metadata->>'subaddress_status' end,
          'blank_subaddress_requires_review', case when v_receiver_subaddress is null then v_platform.metadata->'blank_subaddress_requires_review' end,
          'materialized_from', 'gridex_materialize_company_operational_routes'
        ),
        v_now,
        v_now
      ) returning id into v_route_profile_id;
    else
      update public.ediel_route_profiles
      set
        environment_type = v_env_type,
        route_name = coalesce(r.grid_owner_name, 'Nätägare') || ' ' || coalesce(r.message_family, 'PRODAT'),
        is_active = true,
        is_enabled = true,
        ack_mode = 'contrl_and_aperak',
        ack_policy = 'contrl_and_aperak',
        sender_ediel_id = v_sender_ediel_id,
        own_ediel_id = v_sender_ediel_id,
        sender_sub_address = v_sender_subaddress,
        sender_subaddress = v_sender_subaddress,
        own_subaddress = v_sender_subaddress,
        receiver_ediel_id = v_receiver_ediel_id,
        counterparty_ediel_id = v_receiver_ediel_id,
        receiver_sub_address = v_receiver_subaddress,
        receiver_subaddress = v_receiver_subaddress,
        counterparty_subaddress = v_receiver_subaddress,
        receiver_name = r.grid_owner_name,
        application_reference = v_application_reference,
        message_family = r.message_family,
        message_code = v_message_code,
        transport_type = 'smtp',
        metadata = coalesce(metadata, '{}'::jsonb) || jsonb_build_object(
          'platform_actor_route_id', r.platform_actor_route_id,
          'platform_market_actor_id', v_platform.actor_id,
          'sender_settings_id', r.sender_settings_id,
          'production_send_lock_status', r.production_send_lock_status,
          'receiver_subaddress_status', case when v_receiver_subaddress is null then v_platform.metadata->>'subaddress_status' end,
          'blank_subaddress_requires_review', case when v_receiver_subaddress is null then v_platform.metadata->'blank_subaddress_requires_review' end,
          'materialized_from', 'gridex_materialize_company_operational_routes'
        ),
        updated_at = v_now
      where id = v_existing_id
      returning id into v_route_profile_id;
    end if;

    -- ---- company_market_party_routes ----
    select cmpr.id into v_existing_id
    from public.company_market_party_routes cmpr
    where cmpr.company_id = r.company_id
      and cmpr.market_party_id = v_platform.actor_id
      and cmpr.message_family = r.message_family
      and coalesce(cmpr.environment, cmpr.metadata->>'environment') = v_env
      and coalesce(nullif(cmpr.message_code, ''), nullif(cmpr.metadata->>'message_code', ''), '') = coalesce(v_message_code, '')
      and coalesce(cmpr.platform_actor_route_id::text, cmpr.metadata->>'platform_actor_route_id') = r.platform_actor_route_id::text
      and cmpr.active = true
    order by cmpr.updated_at desc nulls last, cmpr.created_at desc nulls last
    limit 1;

    if v_existing_id is null then
      insert into public.company_market_party_routes (
        company_id, market_party_id, message_family, message_code, environment,
        platform_actor_route_id, communication_route_id, route_profile_id, active,
        metadata, created_by, updated_at
      ) values (
        r.company_id,
        v_platform.actor_id,
        r.message_family,
        v_message_code,
        v_env,
        r.platform_actor_route_id,
        v_comm_route_id,
        v_route_profile_id,
        true,
        jsonb_build_object(
          'platform_actor_route_id', r.platform_actor_route_id,
          'materialized_from', 'gridex_materialize_company_operational_routes',
          'environment', v_env,
          'message_code', v_message_code,
          'communication_route_id', v_comm_route_id,
          'ediel_route_profile_id', v_route_profile_id,
          'sender_settings_id', r.sender_settings_id,
          'receiver_ediel_id', v_receiver_ediel_id,
          'receiver_subaddress', v_receiver_subaddress,
          'target_email', v_platform.communication_address,
          'production_send_lock_status', r.production_send_lock_status
        ),
        null,
        v_now
      ) returning id into v_company_party_route_id;
    else
      update public.company_market_party_routes
      set
        message_code = v_message_code,
        environment = v_env,
        platform_actor_route_id = r.platform_actor_route_id,
        communication_route_id = v_comm_route_id,
        route_profile_id = v_route_profile_id,
        active = true,
        metadata = coalesce(metadata, '{}'::jsonb) || jsonb_build_object(
          'platform_actor_route_id', r.platform_actor_route_id,
          'materialized_from', 'gridex_materialize_company_operational_routes',
          'environment', v_env,
          'message_code', v_message_code,
          'communication_route_id', v_comm_route_id,
          'ediel_route_profile_id', v_route_profile_id,
          'sender_settings_id', r.sender_settings_id,
          'receiver_ediel_id', v_receiver_ediel_id,
          'receiver_subaddress', v_receiver_subaddress,
          'target_email', v_platform.communication_address,
          'production_send_lock_status', r.production_send_lock_status
        ),
        updated_at = v_now
      where id = v_existing_id
      returning id into v_company_party_route_id;
    end if;

    -- ---- Postcheck ----
    select * into v_post
    from public.gridex_company_route_readiness_v gr
    where gr.company_id = r.company_id
      and gr.grid_owner_id = r.grid_owner_id
      and gr.platform_actor_route_id = r.platform_actor_route_id
      and gr.message_family = r.message_family
      and coalesce(gr.message_code, '') = coalesce(v_message_code, '')
      and gr.environment = v_env
    limit 1;

    if not found
       or coalesce(v_post.operational_route_ready, false) is not true
       or v_post.communication_route_id is null
       or v_post.ediel_route_profile_id is null
       or v_post.company_market_party_route_id is null then

      insert into public.audit_logs (company_id, entity_type, entity_id, action, metadata, created_at)
      values (
        r.company_id,
        'platform_actor_routes',
        r.platform_actor_route_id::text,
        'route_readiness.materialize_postcheck_failed',
        jsonb_build_object(
          'companyId', r.company_id,
          'gridOwnerId', r.grid_owner_id,
          'platformActorRouteId', r.platform_actor_route_id,
          'messageFamily', r.message_family,
          'messageCode', v_message_code,
          'environment', v_env,
          'communicationRouteId', v_comm_route_id,
          'edielRouteProfileId', v_route_profile_id,
          'companyMarketPartyRouteId', v_company_party_route_id,
          'postcheck', to_jsonb(v_post)
        ),
        v_now
      );

      result_status := 'blocked';
      reason_code := 'route_materialization_postcheck_failed';
      company_id := r.company_id;
      grid_owner_id := r.grid_owner_id;
      grid_owner_name := r.grid_owner_name;
      grid_owner_ediel_id := r.grid_owner_ediel_id;
      platform_actor_route_id := r.platform_actor_route_id;
      message_family := r.message_family;
      message_code := v_message_code;
      environment := r.environment;
      communication_route_id := v_comm_route_id;
      ediel_route_profile_id := v_route_profile_id;
      company_market_party_route_id := v_company_party_route_id;
      repaired_outbound_count := 0;
      repaired_customer_info_count := 0;
      details := jsonb_build_object('postcheck', to_jsonb(v_post));
      return next;
      continue;
    end if;

    -- Bara vägen för begäran om kunduppgifter (Z01) får laga väntande kunduppgiftsbegäran, och bara i radens egen miljö.
    -- En rad utan känd miljö lämnas orörd: miljön gissas aldrig och ändras aldrig.
    v_is_customer_data_request := v_message_code = 'Z01' and v_rule_process = 'customer_masterdata';

    -- ---- Repair null-route outbound rows ----
    update public.outbound_requests obr
    set
      communication_route_id = v_comm_route_id,
      ediel_route_profile_id = v_route_profile_id,
      channel_type = 'ediel_partner',
      route_decision_payload = coalesce(obr.route_decision_payload, '{}'::jsonb) || jsonb_build_object(
        'decision_status', case when v_env = 'production' and v_post.production_send_lock_status = 'locked' then 'blocked' else 'ready' end,
        'communication_route_id', v_comm_route_id,
        'ediel_route_profile_id', v_route_profile_id,
        'message_family', r.message_family,
        'message_code', v_message_code,
        'environment', v_env,
        'repair_source', 'gridex_materialize_company_operational_routes'
      ),
      payload = coalesce(obr.payload, '{}'::jsonb) || jsonb_build_object(
        'communication_route_id', v_comm_route_id,
        'ediel_route_profile_id', v_route_profile_id,
        'route_materialization_repaired', true,
        'route_materialization_repaired_at', v_now,
        'operation_id', coalesce(obr.operation_id::text, obr.payload->>'operation_id')
      ),
      failure_reason = case
        when v_env = 'production' and v_post.production_send_lock_status = 'locked'
          then 'Första produktionssändning måste godkännas innan meddelandet skickas.'
        else obr.failure_reason
      end,
      updated_at = v_now
    where v_is_customer_data_request
      and obr.payload->>'environment' = v_env
      and obr.company_id = r.company_id
      and obr.grid_owner_id = r.grid_owner_id
      and obr.request_type in ('customer_masterdata', 'customer_masterdata_request')
      and obr.communication_route_id is null
      and obr.status in ('failed', 'queued', 'prepared');
    get diagnostics v_repaired_outbound_count = row_count;

    -- ---- Repair stuck customer_info_requests ----
    update public.customer_info_requests cir
    set
      status = 'blocked',
      blocker_code = case
        when v_env = 'production' and v_post.production_send_lock_status = 'locked' then 'production_send_locked'
        else 'z01_prepared'
      end,
      blocker_reason = case
        when v_env = 'production' and v_post.production_send_lock_status = 'locked'
          then 'Första produktionssändning måste godkännas innan meddelandet skickas.'
        else 'PRODAT Z01 är förberedd efter route-materialisering.'
      end,
      route_resolution_status = 'operational_route_ready',
      route_resolution_reason = 'Operativ route materialiserades och tidigare null-route-flöde reparerades.',
      next_required_action = case
        when v_env = 'production' and v_post.production_send_lock_status = 'locked'
          then 'Första produktionssändning måste godkännas innan meddelandet skickas.'
        else 'Granska och fortsätt dispatchflödet.'
      end,
      grid_owner_data_request_id = coalesce(
        cir.grid_owner_data_request_id,
        (
          select godr.id
          from public.grid_owner_data_requests godr
          where godr.company_id = cir.company_id
            and godr.customer_id = cir.customer_id
            and godr.grid_owner_id = cir.grid_owner_id
            and godr.request_scope = 'customer_masterdata'
          order by godr.updated_at desc nulls last, godr.created_at desc nulls last
          limit 1
        )
      ),
      outbound_request_id = coalesce(
        cir.outbound_request_id,
        (
          select obr.id
          from public.outbound_requests obr
          where obr.company_id = cir.company_id
            and obr.customer_id = cir.customer_id
            and coalesce(obr.site_id::text, '') = coalesce(cir.site_id::text, '')
            and obr.grid_owner_id = cir.grid_owner_id
            and obr.request_type in ('customer_masterdata', 'customer_masterdata_request')
            and obr.payload->>'environment' = v_env
          order by obr.updated_at desc nulls last, obr.created_at desc nulls last
          limit 1
        )
      ),
      updated_at = v_now
    where v_is_customer_data_request
      and coalesce((select linked.payload->>'environment' from public.outbound_requests linked where linked.id = cir.outbound_request_id and linked.company_id = cir.company_id),
        cir.verified_payload->>'dispatchEnvironment') = v_env
      and cir.company_id = r.company_id
      and cir.grid_owner_id = r.grid_owner_id
      and cir.status in ('blocked', 'route_missing', 'missing_authorization', 'manual_review_required', 'z01_prepared')
      and coalesce(cir.blocker_code, '') in ('operational_route_missing', 'platform_route_exists_but_not_materialized', 'environment_not_resolved');
    get diagnostics v_repaired_customer_info_count = row_count;

    -- ---- Audit log success ----
    insert into public.audit_logs (company_id, entity_type, entity_id, action, metadata, created_at)
    values (
      r.company_id,
      'platform_actor_routes',
      r.platform_actor_route_id::text,
      'route_readiness.materialized_and_repaired',
      jsonb_build_object(
        'companyId', r.company_id,
        'gridOwnerId', r.grid_owner_id,
        'platformActorRouteId', r.platform_actor_route_id,
        'messageFamily', r.message_family,
        'messageCode', v_message_code,
        'environment', v_env,
        'communicationRouteId', v_comm_route_id,
        'edielRouteProfileId', v_route_profile_id,
        'companyMarketPartyRouteId', v_company_party_route_id,
        'repairedOutboundCount', v_repaired_outbound_count,
        'repairedCustomerInfoCount', v_repaired_customer_info_count,
        'productionSendLockStatus', v_post.production_send_lock_status
      ),
      v_now
    );

    result_status := 'materialized';
    reason_code := null;
    company_id := r.company_id;
    grid_owner_id := r.grid_owner_id;
    grid_owner_name := r.grid_owner_name;
    grid_owner_ediel_id := r.grid_owner_ediel_id;
    platform_actor_route_id := r.platform_actor_route_id;
    message_family := r.message_family;
    message_code := v_message_code;
    environment := r.environment;
    communication_route_id := v_comm_route_id;
    ediel_route_profile_id := v_route_profile_id;
    company_market_party_route_id := v_company_party_route_id;
    repaired_outbound_count := v_repaired_outbound_count;
    repaired_customer_info_count := v_repaired_customer_info_count;
    details := jsonb_build_object('production_send_lock_status', v_post.production_send_lock_status, 'send_ready', v_post.send_ready);
    return next;
  end loop;
end;
$function$;

CREATE OR REPLACE FUNCTION public.canonical_approve_first_live_send_v1_unchecked(p_company_id uuid, p_readiness_check_id uuid, p_actor_user_id uuid, p_idempotency_key text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_company public.companies%rowtype;
  v_state public.ediel_production_state%rowtype;
  v_readiness public.ediel_production_readiness_checks%rowtype;
  v_existing jsonb;
  v_event_id uuid;
  v_result jsonb;
begin
  select result_payload into v_existing from public.canonical_command_results
  where company_id=p_company_id and command_type='ediel.production.first_live_send.approve' and idempotency_key=p_idempotency_key;
  if found then return v_existing; end if;

  select * into v_company from public.companies where id=p_company_id for update;
  select * into v_state from public.ediel_production_state where company_id=p_company_id for update;
  if v_company.status<>'active' then raise exception 'tenant_must_be_active'; end if;
  if v_state.state is distinct from 'live' then raise exception 'ediel_production_must_be_live'; end if;
  select * into v_readiness from public.ediel_production_readiness_checks
  where id=p_readiness_check_id and company_id=p_company_id;
  if not found or v_readiness.status not in ('ready','warning','live')
     or jsonb_array_length(coalesce(v_readiness.blocking_issues,'[]'::jsonb))>0
     or coalesce(v_readiness.is_stale,false)
     or v_readiness.configuration_snapshot_id is distinct from v_state.configuration_snapshot_id then
    raise exception 'valid_current_readiness_check_required';
  end if;

  update public.ediel_production_state
  set first_live_send_approved_by=p_actor_user_id,
      first_live_send_approved_at=coalesce(first_live_send_approved_at,now()),
      updated_at=now()
  where company_id=p_company_id;
  update public.companies
  set ediel_first_live_send_approved_by=p_actor_user_id,
      ediel_first_live_send_approved_at=coalesce(ediel_first_live_send_approved_at,now()),
      updated_at=now()
  where id=p_company_id;

  update public.ediel_actor_settings
     set first_production_send_approved=true, updated_at=now(),
         metadata=coalesce(metadata,'{}'::jsonb)||jsonb_build_object('production_send_approved_by',p_actor_user_id,
           'production_send_approved_at',now(),'production_send_approval_source','canonical_approve_first_live_send')
   where company_id=p_company_id and environment='production' and is_active and not first_production_send_approved;
  update public.ediel_route_profiles
     set metadata=coalesce(metadata,'{}'::jsonb)||jsonb_build_object('production_send_lock_status','approved'), updated_at=now()
   where company_id=p_company_id and environment='production'
     and metadata->>'production_send_lock_status' is distinct from 'approved';

  insert into public.canonical_domain_events(company_id,event_type,aggregate_type,aggregate_id,aggregate_version,idempotency_key,payload,created_by)
  values(p_company_id,'EDIEL_FIRST_LIVE_SEND_APPROVED','ediel_production',p_company_id,v_state.state_version,
    p_idempotency_key,jsonb_build_object('readiness_check_id',p_readiness_check_id),p_actor_user_id)
  returning id into v_event_id;
  insert into public.canonical_event_outbox(company_id,domain_event_id,topic,idempotency_key,payload)
  values(p_company_id,v_event_id,'ediel.production.first_live_send.approved',p_idempotency_key,
    jsonb_build_object('company_id',p_company_id,'readiness_check_id',p_readiness_check_id));
  insert into public.canonical_audit_events(company_id,event_type,aggregate_type,aggregate_id,state_version,actor_user_id,reason,idempotency_key,after_state)
  values(p_company_id,'EDIEL_FIRST_LIVE_SEND_APPROVED','ediel_production',p_company_id,v_state.state_version,
    p_actor_user_id,'Första live-sändning godkänd.',p_idempotency_key,
    jsonb_build_object('approved',true,'readiness_check_id',p_readiness_check_id));

  v_result:=jsonb_build_object('changed',true,'company_id',p_company_id,'approved',true,'domain_event_id',v_event_id);
  insert into public.canonical_command_results(company_id,command_type,idempotency_key,request_payload,result_payload,actor_user_id)
  values(p_company_id,'ediel.production.first_live_send.approve',p_idempotency_key,
    jsonb_build_object('readiness_check_id',p_readiness_check_id),v_result,p_actor_user_id);
  return v_result;
end;
$function$;
revoke all on function public.canonical_approve_first_live_send_v1_unchecked(uuid,uuid,uuid,text) from public, anon, authenticated, service_role;

create or replace function public.gridex_confirm_blank_receiver_subaddress_v1(
  p_platform_actor_route_id uuid, p_actor_user_id uuid, p_source_reference text, p_reason text
) returns jsonb language plpgsql security definer set search_path = pg_catalog, public, pg_temp as $$
declare v_route public.platform_actor_routes%rowtype; v_meta jsonb; v_profiles integer;
begin
  if not coalesce(public.canonical_actor_is_platform_admin(p_actor_user_id), false) then raise exception 'platform_admin_required' using errcode='42501'; end if;
  if length(btrim(coalesce(p_source_reference,''))) < 3 or length(btrim(coalesce(p_reason,''))) < 5 then raise exception 'blank_subaddress_source_required' using errcode='22023'; end if;
  select * into v_route from public.platform_actor_routes where id=p_platform_actor_route_id for update;
  if not found or v_route.status<>'active' or not v_route.is_verified then raise exception 'platform_route_not_verified' using errcode='22023'; end if;
  if nullif(btrim(coalesce(v_route.subaddress,'')),'') is not null then raise exception 'platform_route_has_subaddress' using errcode='22023'; end if;
  v_meta := jsonb_build_object('blank_subaddress_requires_review',false,'blank_subaddress_confirmed_by',p_actor_user_id,
    'blank_subaddress_confirmed_at',now(),'blank_subaddress_source',btrim(p_source_reference),'blank_subaddress_reason',btrim(p_reason));
  update public.platform_actor_routes set metadata=coalesce(metadata,'{}'::jsonb)||v_meta||'{"subaddress_status":"not_required_confirmed"}', updated_at=now() where id=v_route.id;
  update public.ediel_route_profiles set metadata=coalesce(metadata,'{}'::jsonb)||v_meta||'{"receiver_subaddress_status":"not_required_confirmed"}', updated_at=now()
   where metadata->>'platform_actor_route_id'=v_route.id::text and environment=v_route.environment
     and nullif(btrim(coalesce(receiver_sub_address,receiver_subaddress,'')),'') is null;
  get diagnostics v_profiles = row_count;
  insert into public.audit_logs(action,actor_user_id,entity_type,entity_id,metadata,created_at)
  values('route_readiness.blank_subaddress_confirmed',p_actor_user_id,'platform_actor_routes',v_route.id::text,v_meta||jsonb_build_object('profiles',v_profiles),now());
  return jsonb_build_object('route_id',v_route.id,'profiles',v_profiles);
end $$;
revoke all on function public.gridex_confirm_blank_receiver_subaddress_v1(uuid,uuid,text,text) from public, anon, authenticated;
grant execute on function public.gridex_confirm_blank_receiver_subaddress_v1(uuid,uuid,text,text) to service_role;

-- Vägarna för leverantörsbyte i skarp drift som ännu inte är godkända, med det som saknas på varje väg.
create or replace function public.gridex_switch_routes_awaiting_approval_v1() returns table(
  company_id uuid, company_name text, grid_owner_name text, platform_actor_route_id uuid, route_profile_id uuid,
  blank_subaddress_unconfirmed boolean, blockers jsonb
) language sql stable security definer set search_path = pg_catalog, public, pg_temp as $$
  select v.company_id, c.name, v.grid_owner_name, v.platform_actor_route_id, p.id,
    nullif(btrim(coalesce(p.receiver_sub_address,p.receiver_subaddress,'')),'') is null
      and p.metadata->>'receiver_subaddress_status' is distinct from 'not_required_confirmed'
      and p.metadata->>'blank_subaddress_requires_review' is distinct from 'false',
    coalesce(p.metadata->'production_readiness_blockers','[]'::jsonb)
  from public.gridex_company_route_readiness_v v
  join public.companies c on c.id=v.company_id
  join public.ediel_route_profiles p on p.id=v.ediel_route_profile_id and p.company_id=v.company_id
  where v.environment='production' and v.message_family='PRODAT' and v.message_code='Z03' and v.operational_route_ready
    and (p.is_production_ready is not true or coalesce(p.production_mode,'disabled')='disabled')
  order by c.name, v.grid_owner_name limit 300
$$;
revoke all on function public.gridex_switch_routes_awaiting_approval_v1() from public, anon, authenticated;
grant execute on function public.gridex_switch_routes_awaiting_approval_v1() to service_role;

-- Engångsuppdatering. Bolag som redan är i drift med ett sparat godkännande av första sändningen förblev låsta, och ett nytt
-- försök avvisas som redan godkänt. Samma beslut skrivs nu till bolagets avsändare och vägar. Inget annat bolag berörs.
with approved as (
  select company_id, first_live_send_approved_by approved_by, first_live_send_approved_at approved_at
  from public.ediel_production_state where state = 'live' and first_live_send_approved_at is not null
), settings as (
  update public.ediel_actor_settings s
     set first_production_send_approved = true, updated_at = now(),
         metadata = coalesce(s.metadata, '{}'::jsonb) || jsonb_build_object('production_send_approved_by', a.approved_by,
           'production_send_approved_at', a.approved_at, 'production_send_approval_source', 'saved_first_live_send_approval')
    from approved a
   where s.company_id = a.company_id and s.environment = 'production' and s.is_active and not s.first_production_send_approved
  returning s.company_id
), profiles as (
  update public.ediel_route_profiles p
     set metadata = coalesce(p.metadata, '{}'::jsonb) || jsonb_build_object('production_send_lock_status', 'approved'), updated_at = now()
    from approved a
   where p.company_id = a.company_id and p.environment = 'production' and p.metadata->>'production_send_lock_status' is distinct from 'approved'
  returning p.company_id
)
insert into public.audit_logs(company_id, entity_type, entity_id, action, metadata)
select a.company_id, 'ediel_production', a.company_id::text, 'first_live_send_approval.applied_to_send_lock', jsonb_build_object('approvedBy', a.approved_by, 'approvedAt', a.approved_at,
  'senders', (select count(*) from settings s where s.company_id = a.company_id), 'routes', (select count(*) from profiles p where p.company_id = a.company_id))
from approved a where a.company_id in (select company_id from settings union select company_id from profiles);
