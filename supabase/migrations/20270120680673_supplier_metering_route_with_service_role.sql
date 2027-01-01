-- Ett bolag kan vara både elhandlare och energitjänst. En registerrad utan applikationsreferens
-- gav då ingen mätvärdesväg alls. Nu blir vägen elhandlarens. En nätägare har högst en mätvärdesväg
-- per bolag, och vägen är bunden till en avsändarprofil. Två elhandlarprofiler stoppar som förut.
-- Energitjänsten får inte räkna elhandlarens väg som sin egen, och tvärtom.
BEGIN;
SET LOCAL lock_timeout='5s';
DO $patch$
DECLARE
  item record;
  body text;
BEGIN
  FOR item IN SELECT * FROM (VALUES
    ('gridex_ediel_readiness.verified_grid_owner_targets_v1(uuid,uuid,text,uuid,uuid)',
     '6a814f189a200d4476e4facb22e29893f7a76479ff517b80f7e33c0f65d90d56',
     $s$AND (r.application_reference IS NOT NULL OR NOT EXISTS($s$,
     $s$AND (r.application_reference IS NOT NULL OR role_key='supplier' OR NOT EXISTS($s$),
    ('gridex_ediel_readiness.legacy_utilts_setting_v1(uuid,text)',
     '0716e1ed3adc34c6df89b3e4a1d06874ffa89cef776918f3be6340523264c78c',
     $s$AND (p_application IS NULL OR gridex_ediel_readiness.new_business_role_v1(a.actor_role)=role_key)$s$,
     $s$AND (gridex_ediel_readiness.new_business_role_v1(a.actor_role)=role_key
    OR (p_application IS NULL AND (gridex_ediel_readiness.new_business_role_v1(a.actor_role)='supplier' OR NOT EXISTS(
     SELECT FROM public.ediel_actor_settings o WHERE o.company_id=p_company AND o.environment='production' AND o.is_active
      AND (o.valid_from IS NULL OR o.valid_from<=current_date) AND (o.valid_to IS NULL OR o.valid_to>=current_date)
      AND gridex_ediel_readiness.new_business_role_v1(o.actor_role)='supplier'))))$s$),
    ('public.ediel_production_activation_options_v1(uuid,uuid,text)',
     '60d57bfc84f5f370cca45ec8bb8d659ee2d47f30f27aea40f9be3cc22672e73f',
     $s$AND (nullif(btrim(r.sender_ediel_id),'') IS NULL OR btrim(r.sender_ediel_id) IN (legal_id,unb_id))$s$,
     $s$AND NOT (item.family='UTILTS' AND nullif(btrim(r.application_reference),'') IS NULL AND EXISTS(
      SELECT FROM public.ediel_actor_settings bound WHERE bound.company_id=p_company_id
       AND bound.id::text=coalesce(r.actor_setting_id::text,r.metadata->>'sender_settings_id')
       AND gridex_ediel_readiness.new_business_role_v1(bound.actor_role)<>item.role))
   AND (nullif(btrim(r.sender_ediel_id),'') IS NULL OR btrim(r.sender_ediel_id) IN (legal_id,unb_id))$s$)
  ) AS change(signature,digest,old_text,new_text) LOOP
    body := pg_get_functiondef(item.signature::regprocedure);
    IF (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid=item.signature::regprocedure)
      IS DISTINCT FROM item.digest
      OR (length(body)-length(replace(body,item.old_text,'')))<>length(item.old_text) THEN
      RAISE EXCEPTION 'metering_route_role_source_changed: %', item.signature;
    END IF;
    EXECUTE replace(body,item.old_text,item.new_text);
  END LOOP;
END
$patch$;
COMMIT;
