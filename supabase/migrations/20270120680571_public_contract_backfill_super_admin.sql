-- Även en reparation av ett enda bolag är en plattformsåtgärd.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL check_function_bodies = on;

DO $migration$
DECLARE
  target constant regprocedure := 'public.gridex_apply_public_contract_backfill_v1(uuid,uuid,uuid,text,uuid)'::regprocedure;
  prior text;
  updated text;
  attrs jsonb;
  anchor constant text := '  for candidate in';
BEGIN
  SELECT p.prosrc, to_jsonb(p)-'prosrc' INTO STRICT prior, attrs
  FROM pg_catalog.pg_proc p WHERE p.oid = target;
  IF encode(sha256(convert_to(prior,'UTF8')),'hex') IS DISTINCT FROM
    '01fe63d3004bebf9d296f08ded5279f4bff81dbd0358933f6b783c4025f317e3'
    OR cardinality(string_to_array(prior,anchor)) <> 2 THEN
    RAISE EXCEPTION 'public_contract_backfill_predecessor_changed';
  END IF;

  -- Behåll det befintliga felet för saknad aktör. Kontrollera rollen före förhandsvisningen.
  updated := replace(prior,anchor,$guard$  if gridex_ediel_readiness.actor_is_super_admin_v1(p_actor_user_id) is not true then
    raise exception using errcode='42501',message='PUBLICATION_BACKFILL_SUPER_ADMIN_REQUIRED';
  end if;
$guard$ || anchor);
  EXECUTE replace(pg_catalog.pg_get_functiondef(target),prior,updated);
  IF NOT EXISTS (SELECT FROM pg_catalog.pg_proc p WHERE p.oid=target
                 AND p.prosrc=updated AND to_jsonb(p)-'prosrc'=attrs) THEN
    RAISE EXCEPTION 'public_contract_backfill_attributes_changed';
  END IF;
END
$migration$;
COMMIT;
