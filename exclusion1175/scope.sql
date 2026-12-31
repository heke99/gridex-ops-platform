-- Private test only. Run inside a single transaction with both verified SQL routines.
SET LOCAL lock_timeout='5s';
SET LOCAL check_function_bodies=on;
-- Behåll ensamrätt för varje bolag, plattformsrad, miljö och familj.
-- Endast styrkt Z01 och separat Z03 kan dela leverantörens utrymme för
-- en källa. En oklar roll reserverar alla platser.
-- Utan kod på DDQ-vägen kan en omappad kod redan finnas. Den reserverar
-- alla platser. Befintliga rader och deras tillstånd ändras inte.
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
ALTER TABLE public.ediel_route_profiles DROP CONSTRAINT ediel_route_profiles_platform_actor_role_excl;
ALTER TABLE public.ediel_route_profiles ADD CONSTRAINT ediel_route_profiles_platform_actor_role_excl
 EXCLUDE USING gist (
   company_id WITH =, (metadata->>'platform_actor_route_id') WITH =,
   environment WITH =, (coalesce(message_family,'')) WITH =,
   (CASE WHEN environment='production' AND message_family='PRODAT'
       AND actor_setting_id::text=metadata->>'sender_settings_id'
       AND metadata->>'platform_market_actor_id' IS NOT NULL AND metadata->>'sourceSha256' ~ '^[0-9a-f]{64}$'
     THEN CASE
       WHEN application_reference=@supplier_ref@ AND message_code='Z01'
        AND ack_policy='contrl_only' AND ack_mode='contrl_only'
        AND NOT (metadata ?| ARRAY['siblingZ01','siblingDGI']) THEN int4range(0,1)
       WHEN application_reference=@supplier_ref@ AND message_code='Z03'
        AND ack_policy='contrl_and_aperak' AND ack_mode='contrl_and_aperak'
        AND metadata->>'message_code'='Z03' AND metadata->>'materialized_from'='platform_actor_routes'
        AND metadata->>'environment'='production'
        AND jsonb_typeof((metadata->'siblingZ01'))='object'
        AND (metadata->'siblingZ01')-ARRAY['profile','mapping','channel','version']='{}'::jsonb
        AND jsonb_typeof((metadata->'siblingZ01')->'version')='number' AND (metadata->'siblingZ01')->>'version' ~ '^[1-9][0-9]*$'
        AND (metadata->'siblingZ01')->>'profile' ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
        AND (metadata->'siblingZ01')->>'channel' ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
        AND (metadata->'siblingZ01')->>'mapping' ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
        AND jsonb_typeof((metadata->'siblingDGI'))='object'
        AND (metadata->'siblingDGI')-ARRAY['profile','mapping','channel','version']='{}'::jsonb
        AND jsonb_typeof((metadata->'siblingDGI')->'version')='number' AND (metadata->'siblingDGI')->>'version' ~ '^[1-9][0-9]*$'
        AND (metadata->'siblingDGI')->>'profile' ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
        AND (metadata->'siblingDGI')->>'channel' ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
        AND (metadata->'siblingDGI')->>'mapping' ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
        THEN int4range(1,2)
       WHEN application_reference=@supplier_ref@ AND message_code IN ('Z01','Z03') THEN int4range(0,2)
       WHEN application_reference=@service_ref@ AND (message_code IS NULL OR message_code IN ('Z13','Z18')) THEN int4range(2,3)
       ELSE int4range(0,3) END
     ELSE int4range(0,3) END) WITH &&
 ) WHERE (metadata ? 'platform_actor_route_id');
$route_ddl$, '@supplier_ref@', quote_literal(supplier_ref)), '@service_ref@', quote_literal(service_ref));
END $bind_references$;
