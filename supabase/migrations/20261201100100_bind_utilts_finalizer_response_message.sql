-- F-DB2: the UTILTS transaction-result finalizer may only record a response
-- message that is an outbound ediel_messages row in the same company and
-- environment as the finalized source (the ledger key binds the source to
-- p_company_id/p_environment). Everything else, including finalized /
-- already_finalized / conflict idempotency and service_role-only EXECUTE, is kept.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

DO $owner$
DECLARE
  owner regprocedure := 'public.gridex_finalize_utilts_transaction_ack_v1(uuid,text,uuid,text,text,uuid,uuid,uuid)'::regprocedure;
  original text;
  definition text;
  metadata jsonb;
  acl aclitem[];
  candidate text;
  marker constant text := E'  -- Take the same graph before obtaining the target ledger row as normalization does.\n';
BEGIN
  SELECT p.prosrc,pg_get_functiondef(p.oid),to_jsonb(p)-'prosrc',p.proacl
    INTO STRICT original,definition,metadata,acl FROM pg_proc p WHERE p.oid=owner;
  IF encode(sha256(convert_to(original,'UTF8')),'hex')<>'88df84745fedea22a54e4aceb9936c97500288624cdb81cec3bc4817d1db3fd1'
    OR strpos(original,marker)=0
  THEN RAISE EXCEPTION 'utilts_finalizer_owner_source_changed'; END IF;

  candidate:=replace(original,marker,
     E'  IF NOT EXISTS (\n'
   ||E'    SELECT FROM public.ediel_messages response\n'
   ||E'    WHERE response.id=p_response_message_id AND response.company_id=p_company_id\n'
   ||E'      AND response.environment=p_environment AND response.direction=''outbound''\n'
   ||E'  ) THEN RAISE EXCEPTION ''utilts_transaction_ack_finalizer_response_invalid'' USING ERRCODE=''22023''; END IF;\n\n'
   ||marker);
  EXECUTE replace(definition,original,candidate);

  IF NOT EXISTS(SELECT FROM pg_proc p WHERE p.oid=owner AND to_jsonb(p)-'prosrc'=metadata
      AND p.prosrc=candidate AND p.proacl IS NOT DISTINCT FROM acl)
  THEN RAISE EXCEPTION 'utilts_finalizer_owner_metadata_changed'; END IF;
END
$owner$;
COMMIT;
