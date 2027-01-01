-- En mätvärdesväg räknas bara för den roll som avsändarprofilen tillhör.
-- En äldre kopia av actor_setting_id kan motsäga en bindning men inte skapa en.
BEGIN;
SET LOCAL lock_timeout='5s';
DO $patch$
DECLARE
  target regprocedure := 'public.ediel_production_activation_options_v1(uuid,uuid,text)'::regprocedure;
  definition text;
  source_hash text;
  sender_check constant text := $s$AND (nullif(btrim(r.sender_ediel_id),'') IS NULL OR btrim(r.sender_ediel_id) IN (legal_id,unb_id))$s$;
  prior_check text := sender_check;
  binding_check constant text := $s$AND (item.family<>'UTILTS' OR EXISTS(
     SELECT FROM public.ediel_actor_settings bound
     WHERE bound.company_id=p_company_id AND bound.environment='production' AND bound.is_active
       AND (bound.valid_from IS NULL OR bound.valid_from<=current_date)
       AND (bound.valid_to IS NULL OR bound.valid_to>=current_date)
       AND bound.id::text=coalesce(r.actor_setting_id::text,r.metadata->>'sender_settings_id')
       AND coalesce(r.metadata->>'sender_settings_id',bound.id::text)=bound.id::text
       AND coalesce(r.metadata->>'actor_setting_id',bound.id::text)=bound.id::text
       AND ((item.role='supplier' AND bound.actor_role IN ('supplier','electricity_supplier')
             AND (bound.role IS NULL OR bound.role IN ('supplier','electricity_supplier')))
         OR (item.role='esco' AND bound.actor_role='energy_service_company'
             AND (bound.role IS NULL OR bound.role='energy_service_company')))))
   $s$;
BEGIN
  SELECT pg_get_functiondef(oid), encode(sha256(convert_to(prosrc,'UTF8')),'hex')
    INTO STRICT definition, source_hash FROM pg_proc WHERE oid=target AND prosecdef;
  -- Samma slutversion på arbetsgrenen och efter 680673 i samlingen.
  IF source_hash='31b142fb6106005f6ec2f24e5f6aa8a229745974008b748e9cb7c0e6cacfec97' THEN
    prior_check := $s$AND NOT (item.family='UTILTS' AND nullif(btrim(r.application_reference),'') IS NULL AND EXISTS(
      SELECT FROM public.ediel_actor_settings bound WHERE bound.company_id=p_company_id
       AND bound.id::text=coalesce(r.actor_setting_id::text,r.metadata->>'sender_settings_id')
       AND gridex_ediel_readiness.new_business_role_v1(bound.actor_role)<>item.role))
   $s$ || sender_check;
  ELSIF source_hash<>'60d57bfc84f5f370cca45ec8bb8d659ee2d47f30f27aea40f9be3cc22672e73f' THEN
    RAISE EXCEPTION 'metering_overview_source_changed';
  END IF;
  IF array_length(string_to_array(definition,prior_check),1)<>2 THEN
    RAISE EXCEPTION 'metering_overview_anchor_changed';
  END IF;
  EXECUTE replace(definition,prior_check,binding_check || sender_check);
END
$patch$;
COMMIT;
