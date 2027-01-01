-- PROD-103: en funktion som uttryckligen är avstängd för bolaget förblir avstängd även när webbplatsen har en aktiv nyckel.
-- PROD-102: produktion förbereds först när bolaget är aktivt, samma svar som övriga kontroller ger.
-- PROD-114: valet "esco" i formuläret är databasens energitjänsteföretag.
-- PROD-115: avsändare och svarsadress sparas per miljö. En svarsadress som inte skickats in ändras inte.
BEGIN;

DO $migration$
DECLARE
  definition text := pg_get_functiondef('public.canonical_tenant_operation_decision(uuid,text)'::regprocedure);
  change record;
BEGIN
  FOR change IN SELECT * FROM (VALUES
    ($a$        and c.profile_key = 'tenant_website'
    ) into v_api_bundle_active;
$a$, $b$        and c.profile_key = 'tenant_website'
    ) into v_api_bundle_active;
    v_api_bundle_active := v_api_bundle_active
      and coalesce(v_capability_row.readiness_status, '') <> 'disabled';
$b$),
    ($a$      'company_user.manage',
      'production.prepare',
      'production.pause'
$a$, $b$      'company_user.manage',
      'production.pause'
$b$)
  ) AS changes(anchor, replacement)
  LOOP
    IF cardinality(string_to_array(definition, change.anchor)) <> 2 THEN
      RAISE EXCEPTION 'tenant_operation_decision_prerequisite_changed: %', left(change.anchor, 80);
    END IF;
    definition := replace(definition, change.anchor, change.replacement);
  END LOOP;
  EXECUTE definition;
END
$migration$;

DO $migration$
DECLARE
  definition text := pg_get_functiondef('public.canonical_save_ediel_actor_profile(jsonb)'::regprocedure);
  change record;
BEGIN
  FOR change IN SELECT * FROM (VALUES
    ($a$  v_actor_role := lower(nullif(btrim(p_command->>'actor_role'), ''));
$a$, $b$  v_actor_role := lower(nullif(btrim(p_command->>'actor_role'), ''));
  if v_actor_role = 'esco' then v_actor_role := 'energy_service_company'; end if;
$b$),
    ($a$        'smtp_from_email', v_profile.smtp_from_email
$a$, $b$        v_environment || '_smtp_from_email', v_profile.smtp_from_email,
        v_environment || '_smtp_reply_to_email', v_profile.smtp_reply_to_email
$b$),
    ($a$  v_command := v_defaults || p_command;
$a$, $b$  v_command := v_defaults || p_command;
  -- Den gemensamma avsändaren gäller bara den miljö som formuläret sparar.
  if p_command ? 'smtp_from_email' then
    foreach v_environment in array array['test', 'production'] loop
      if not p_command ? (v_environment || '_smtp_from_email')
         and (
           exists (select 1 from jsonb_object_keys(p_command) field where starts_with(field, v_environment || '_'))
           or not exists (select 1 from jsonb_object_keys(p_command) field
             where starts_with(field, 'test_') or starts_with(field, 'production_'))
         ) then
        v_command := v_command || jsonb_build_object(v_environment || '_smtp_from_email', p_command->'smtp_from_email');
      end if;
    end loop;
  end if;
$b$)
  ) AS changes(anchor, replacement)
  LOOP
    IF cardinality(string_to_array(definition, change.anchor)) <> 2 THEN
      RAISE EXCEPTION 'ediel_actor_profile_prerequisite_changed: %', left(change.anchor, 80);
    END IF;
    definition := replace(definition, change.anchor, change.replacement);
  END LOOP;
  EXECUTE definition;
END
$migration$;

DO $migration$
DECLARE
  definition text := pg_get_functiondef('public.canonical_save_ediel_actor_profile_v1_unchecked(jsonb)'::regprocedure);
  change record;
BEGIN
  FOR change IN SELECT * FROM (VALUES
    ($a$  v_actor_role text := lower(nullif(btrim(p_command->>'actor_role'), ''));
$a$, $b$  v_actor_role text := case lower(nullif(btrim(p_command->>'actor_role'), ''))
    when 'esco' then 'energy_service_company' else lower(nullif(btrim(p_command->>'actor_role'), '')) end;
$b$),
    ($a$        nullif(p_command->>'smtp_from_email', ''),
        nullif(p_command->>'smtp_from_email', ''),
        nullif(p_command->>'brp_name', ''),
$a$, $b$        nullif(case when p_command ? (v_environment || '_smtp_from_email') then p_command->>(v_environment || '_smtp_from_email') else p_command->>'smtp_from_email' end, ''),
        coalesce(nullif(case when p_command ? (v_environment || '_smtp_reply_to_email') then p_command->>(v_environment || '_smtp_reply_to_email') else p_command->>'smtp_from_email' end, ''), nullif(case when p_command ? (v_environment || '_smtp_from_email') then p_command->>(v_environment || '_smtp_from_email') else p_command->>'smtp_from_email' end, '')),
        nullif(p_command->>'brp_name', ''),
$b$),
    ($a$        smtp_from_email = nullif(p_command->>'smtp_from_email', ''),
$a$, $b$        smtp_from_email = nullif(case when p_command ? (v_environment || '_smtp_from_email') then p_command->>(v_environment || '_smtp_from_email') else p_command->>'smtp_from_email' end, ''),
$b$),
    ($a$        smtp_reply_to_email = nullif(p_command->>'smtp_from_email', ''),
$a$, $b$        smtp_reply_to_email = case when p_command ? (v_environment || '_smtp_reply_to_email')
          then nullif(p_command->>(v_environment || '_smtp_reply_to_email'), '') else smtp_reply_to_email end,
$b$)
  ) AS changes(anchor, replacement)
  LOOP
    IF cardinality(string_to_array(definition, change.anchor)) <> 2 THEN
      RAISE EXCEPTION 'ediel_actor_profile_v1_prerequisite_changed: %', left(change.anchor, 80);
    END IF;
    definition := replace(definition, change.anchor, change.replacement);
  END LOOP;
  EXECUTE definition;
END
$migration$;

COMMIT;
