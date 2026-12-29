BEGIN;
-- En juridisk ägare av varje aktivt Ediel-id i produktion. Två profiler
-- får dela id endast när de uttryckligen avser samma bolag och var sin
-- operativ roll. Inga data, mandat, godkännanden eller rutter läggs upp.
-- Båda skydden installeras innan det gamla släpps. Även konkurrerande
-- transaktioner kontrolleras av databasen, utan en läsning före skrivning.
LOCK TABLE public.ediel_actor_settings IN ACCESS EXCLUSIVE MODE;

-- Äldre profiler kan sakna ediel_id. Om båda fälten finns får de
-- aldrig ange olika juridiska identiteter i en aktuell produktionsprofil.
ALTER TABLE public.ediel_actor_settings
  ADD CONSTRAINT ediel_active_production_id_consistent CHECK (
    environment <> 'production' OR NOT coalesce(is_active, true) OR ediel_id IS NULL
    OR upper(btrim(ediel_id)) = upper(btrim(actor_ediel_id))
  ),
  ADD CONSTRAINT ediel_active_production_id_one_owner
  EXCLUDE USING gist (
    (upper(btrim(coalesce(nullif(btrim(ediel_id), ''), actor_ediel_id)))) WITH =,
    (CASE
      WHEN company_id IS NOT NULL AND actor_ediel_id = ediel_id
        AND ediel_id = btrim(ediel_id) AND ediel_id <> ''
        AND ((actor_role IN ('supplier', 'electricity_supplier')
            AND (role IS NULL OR role IN ('supplier', 'electricity_supplier')))
          OR (actor_role = 'energy_service_company'
            AND (role IS NULL OR role = 'energy_service_company')))
      THEN company_id::text || ':' || ediel_id
      ELSE 'single:' || id::text
    END) WITH <>
  ) WHERE (environment = 'production' AND coalesce(is_active, true)
    AND (coalesce(ediel_id, '') <> '' OR actor_ediel_id <> ''));

CREATE UNIQUE INDEX ediel_active_production_id_one_profile_per_role
  ON public.ediel_actor_settings (
    company_id,
    upper(btrim(coalesce(nullif(btrim(ediel_id), ''), actor_ediel_id))),
    (CASE WHEN actor_role = 'energy_service_company' THEN 'energy_service_company' ELSE 'supplier' END)
  ) WHERE environment = 'production' AND coalesce(is_active, true)
    AND (coalesce(ediel_id, '') <> '' OR actor_ediel_id <> '');

DROP INDEX public.ediel_actor_settings_unique_active_production_ediel_idx;

-- Den gamla diagnostikfunktionen har inget rollbundet vägval i sin
-- signatur. Vid flera möjliga profiler får senaste ändring inte avgöra
-- vilken uppsättning av avsändare, brevlåda och rutt som visas som klar.
DO $guard$
DECLARE
  target regprocedure := 'public.gridex_resolve_ediel_route_for_process(uuid,text,text,text,text)'::regprocedure;
  original text := pg_get_functiondef(target);
  marker text := '  select * into v_actor' || chr(10) || '  from public.ediel_actor_settings a';
BEGIN
  IF cardinality(string_to_array(original, marker)) <> 2 THEN
    RAISE EXCEPTION 'production_actor_lookup_changed';
  END IF;
  EXECUTE replace(original, marker, $code$
  if (select count(*) from public.ediel_actor_settings a
      where a.company_id = p_company_id and a.environment = 'production'
        and coalesce(a.is_active,true)) > 1 then
    return jsonb_build_object('status','blocked','blockers',jsonb_build_array('production_profile_identity_ambiguous'));
  end if;
$code$ || marker);
END
$guard$;

-- Onboarding bygger samma grundpar som vid inrättandet av första
-- profilen. Finns båda rollerna väljs leverantörens profil. Inga
-- rättigheter skapas och den andra profilens vägar får inte återanvändas.
DO $guard$
DECLARE
  target regprocedure := 'public.gridex_prepare_onboarding_routes_v1(uuid,uuid,uuid[])'::regprocedure;
  original text := pg_get_functiondef(target);
  marker text := 'AND gridex_ediel_readiness.new_business_role_v1(a.actor_role)=ANY(roles) FOR SHARE;';
BEGIN
  IF cardinality(string_to_array(original, marker)) <> 2 THEN
    RAISE EXCEPTION 'production_actor_onboarding_changed';
  END IF;
  EXECUTE replace(original, marker, $code$AND gridex_ediel_readiness.new_business_role_v1(a.actor_role)=ANY(roles)
    AND (NOT EXISTS (
      SELECT FROM public.ediel_actor_settings other WHERE other.company_id=c.id
        AND other.environment='production' AND other.is_active AND other.ediel_id=c.production_ediel_id AND other.id<>a.id
    ) OR ('supplier'=ANY(roles) AND 'esco'=ANY(roles) AND a.actor_role IN ('supplier','electricity_supplier')))
    FOR SHARE;$code$);
END
$guard$;
COMMIT;
