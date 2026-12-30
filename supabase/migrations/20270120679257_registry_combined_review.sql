-- Underlag för en gemensam granskning. Varken visning eller bekräftelse
-- får öppna någon väg, ändra bolagsintyg eller skriva i aktörsregistret.
-- Bara servern kan anropa funktionerna. Den ska återskapa plan och poster
-- från det privata originalet för den inloggade superadministratören.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL check_function_bodies=on;

CREATE OR REPLACE FUNCTION gridex_registry_import.review_effects_v1(
 p_actor uuid,p_preview uuid,p_plan jsonb,p_records jsonb,p_mode text,p_binding text
) RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE
 effects jsonb; receipt jsonb;
BEGIN
 PERFORM gridex_registry_import.require_preview_admin_v1(p_actor);
 IF (p_mode='preview' AND p_binding IS NULL OR
     p_mode IN('confirm','require') AND p_binding ~ '^[0-9a-f]{64}$') IS NOT TRUE
 THEN RAISE EXCEPTION 'ediel_registry_review_binding_required'; END IF;

 -- Beräkna alltid konsekvenserna i databasen. Inga ändringslistor kan
 -- lämnas av anroparen. Simuleringens lås ligger kvar till transaktionens slut.
 effects:=gridex_registry_import.simulate_registry_write_v2(p_actor,p_preview,p_plan,p_records);
 -- Ett äldre underlag som endast visar aktörer kan aldrig ersätta
 -- resultatet från den gemensamma simuleringen, inte heller vid omprov.
 IF (jsonb_typeof(effects)='array' AND jsonb_array_length(effects)=1
     AND effects#>'{0,version}'='2'::jsonb AND jsonb_typeof(effects#>'{0,actors}')='array'
     AND jsonb_array_length(effects#>'{0,actors}')>0
     AND effects#>>'{0,ownerResults,baseline}' ~ '^[0-9a-f]{64}$'
     AND jsonb_typeof(effects#>'{0,ownerResults,owners}')='object'
     AND effects#>'{0,ownerResults,owners}'<>'{}'::jsonb) IS NOT TRUE
 THEN RAISE EXCEPTION 'ediel_registry_combined_review_required'; END IF;
 receipt:=gridex_registry_import.write_preview_v1(
   p_actor,p_preview,p_plan,p_records,effects,p_mode,p_binding);
 IF (receipt->>'previewId'=p_preview::text AND receipt->'published'='false'::jsonb
    AND receipt->>'bindingSha256' ~ '^[0-9a-f]{64}$'
    AND receipt->>'recordsSha256'=encode(sha256(convert_to(p_records::text,'UTF8')),'hex')
    AND ((p_mode='preview' AND receipt->'decisionId'='null'::jsonb)
      OR (p_mode IN('confirm','require') AND receipt->>'bindingSha256'=p_binding
          AND jsonb_typeof(receipt->'decisionId')='string' AND (receipt->>'decisionId')::uuid IS NOT NULL))
    AND jsonb_typeof(effects)='array' AND effects<>'[]'::jsonb) IS NOT TRUE
 THEN RAISE EXCEPTION 'ediel_registry_review_receipt_mismatch'; END IF;
 RETURN receipt||jsonb_build_object('effects',effects);
END $$;
REVOKE ALL ON FUNCTION gridex_registry_import.review_effects_v1(uuid,uuid,jsonb,jsonb,text,text)
 FROM PUBLIC,anon,authenticated,service_role;

-- Befintlig publik funktion har bara visningsläge. Ingen ny RPC,
-- behörighet, registerändring eller aktivering följer av installationen.
COMMIT;
