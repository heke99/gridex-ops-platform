-- Den smala rätten att begära underskrift gäller endast under ett pågående medlemskap.
-- Samma låsta rad kontrolleras vid köläggning, omtag och förberedelse.
BEGIN;
SET LOCAL lock_timeout = '5s';

DO $change$
DECLARE
  target record;
  body text;
  definition text;
  original constant text := $old$AND cm.is_active AND cm.status='active' AND cm.accepted_at IS NOT NULL$old$;
  gate constant text := $new$AND cm.is_active AND cm.status='active' AND cm.accepted_at <= statement_timestamp()
        AND cm.disabled_at IS NULL AND cm.removed_at IS NULL AND cm.suspended_at IS NULL$new$;
BEGIN
  FOR target IN SELECT * FROM (VALUES
    ('public.gridex_queue_customer_contract_signature_command_v1(uuid,uuid,uuid,uuid,text,text,double precision,uuid,uuid,jsonb)'::regprocedure,
     'be8d3ddd4f119d7413067ec00fa5ce794d30c49a05ba39b8799c8f3f322ed325'),
    ('public.gridex_prepare_signature_before_record_retention_v1(uuid,uuid,uuid,text,text,timestamptz,uuid,text)'::regprocedure,
     '5b792301c8bb6fe2c736a5cf403fe52e1a9f29ee522bc48eef67d82230436cb9')
  ) AS expected(fn, digest)
  LOOP
    SELECT prosrc, pg_get_functiondef(oid) INTO STRICT body, definition FROM pg_proc WHERE oid=target.fn;
    IF encode(sha256(convert_to(body,'UTF8')),'hex') <> target.digest
      OR array_length(string_to_array(body,original),1) IS DISTINCT FROM 2 THEN
      RAISE EXCEPTION 'signature_permission_source_changed: %', target.fn;
    END IF;
    EXECUTE replace(definition,original,gate);
  END LOOP;
END
$change$;
COMMIT;
