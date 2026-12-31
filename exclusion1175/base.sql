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
