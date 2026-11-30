-- Bind the compact protected functional facet by both original IDE keys.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='60s';

CREATE FUNCTION gridex_e66_intake.mixed_e50_functional_member_v1(
  p_facts jsonb,p_transaction_id text,p_transaction_index integer
) RETURNS jsonb LANGUAGE sql IMMUTABLE STRICT SET search_path=pg_catalog AS $member$
  SELECT jsonb_agg(item)->0
  FROM jsonb_array_elements(CASE WHEN jsonb_typeof(p_facts->'transactions')='array'
    THEN p_facts->'transactions' ELSE '[]'::jsonb END) AS member(item)
  WHERE item->>'transactionId'=p_transaction_id OR item->>'transactionIndex'=p_transaction_index::text
  -- One matching ID and another matching index is conflicting evidence, even
  -- if a third entry has both keys. Never use physical ordinal as array offset.
  HAVING count(*)=1 AND bool_and(item->>'transactionId'=p_transaction_id
    AND item->'transactionIndex'=to_jsonb(p_transaction_index))
$member$;
REVOKE ALL ON FUNCTION gridex_e66_intake.mixed_e50_functional_member_v1(jsonb,text,integer)
  FROM PUBLIC,anon,authenticated,service_role;

DO $owner$
DECLARE
  owner CONSTANT regprocedure:='gridex_e66_intake.mixed_e50_candidates_v1(gridex_e66_intake.work,uuid)'::regprocedure;
  pin CONSTANT text:='7268744a859a70697c7c3266efdc2cbd3dd83147ce762b5b426212b9beb0dce1';
  original text;
  definition text;
  candidate text;
  metadata jsonb;
  old CONSTANT text:=$old$facts.functional_facts_text::jsonb #> ARRAY['transactions',(member.ordinality-1)::text] AS error$old$;
  replacement CONSTANT text:=$new$gridex_e66_intake.mixed_e50_functional_member_v1(
      facts.functional_facts_text::jsonb,member.id,(member.ordinality-1)::integer) AS error$new$;
BEGIN
  SELECT p.prosrc,pg_get_functiondef(p.oid),to_jsonb(p)-'prosrc'
    INTO STRICT original,definition,metadata FROM pg_proc p WHERE p.oid=owner;
  IF encode(sha256(convert_to(original,'UTF8')),'hex')<>pin OR strpos(original,old)=0
  THEN RAISE EXCEPTION 'mixed_e50_functional_member_owner_source_changed'; END IF;
  candidate:=replace(original,old,replacement);
  EXECUTE replace(definition,original,candidate);
  IF NOT EXISTS(SELECT FROM pg_proc p WHERE p.oid=owner AND to_jsonb(p)-'prosrc'=metadata AND p.prosrc=candidate)
  THEN RAISE EXCEPTION 'mixed_e50_functional_member_owner_metadata_changed'; END IF;
END
$owner$;
COMMIT;
