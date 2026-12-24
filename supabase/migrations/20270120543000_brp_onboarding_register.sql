-- r4456: 14.4, NY.53, G2-BRP-ANSVAR
BEGIN;
SET LOCAL check_function_bodies = on;
SET LOCAL lock_timeout = '5s';

-- Egen kontroll bara för bolagets register. Behåll samtliga lås, kontroller
-- av medlemskap och behörigheter samt spärrar i den installerade versionen.
DO $migration$
DECLARE
  definition text;
  previous constant text := 'gridex_brp_declaration_intake.actor_v1';
  local_actor constant text := 'gridex_brp_declaration_intake.company_register_actor_v1';
  scope constant text := $s$FROM public.companies WHERE id=c AND status='active'$s$;
  target regprocedure;
BEGIN
  definition := pg_get_functiondef('gridex_brp_declaration_intake.actor_v1(uuid,uuid,text,boolean)'::regprocedure);
  IF strpos(definition,scope)=0 OR strpos(definition,'CREATE OR REPLACE FUNCTION '||previous||'(')=0
     OR to_regprocedure(local_actor||'(uuid,uuid,text,boolean)') IS NOT NULL THEN
    RAISE EXCEPTION 'unexpected_brp_register_actor';
  END IF;
  EXECUTE replace(replace(definition,previous,local_actor),scope,
    $s$FROM public.companies WHERE id=c AND (status='active' OR (status='onboarding' AND mode IN ('archive','read','review')))$s$);
  REVOKE ALL ON FUNCTION gridex_brp_declaration_intake.company_register_actor_v1(uuid,uuid,text,boolean)
    FROM PUBLIC, anon, authenticated, service_role;
  FOREACH target IN ARRAY ARRAY[
    'public.ediel_register_company_brp_v1(uuid,uuid,jsonb)'::regprocedure,
    'public.ediel_review_company_brp_v1(uuid,uuid,uuid,text,text,text)'::regprocedure,
    'public.ediel_list_company_brp_v1(uuid,uuid)'::regprocedure,
    'public.ediel_read_company_brp_original_v1(uuid,uuid,uuid)'::regprocedure
  ] LOOP
    definition := pg_get_functiondef(target);
    IF strpos(definition,previous||'(p_company_id, p_actor_user_id,')=0 THEN
      RAISE EXCEPTION 'unexpected_brp_register_function %', target;
    END IF;
    EXECUTE replace(definition,previous,local_actor);
  END LOOP;
END $migration$;
COMMIT;
