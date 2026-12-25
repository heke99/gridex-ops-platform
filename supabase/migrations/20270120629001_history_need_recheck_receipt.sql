-- r4456: 22.3b, 13.7f, PM.10, NY.54, NY.63
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL check_function_bodies=on;

-- A part still diagnoses individual refusals early. It cannot certify the sources
-- of a later receipt. The request, E73 or supply evidence can change without a
-- new market_state_version. Reuse the full check, including its row locks.
CREATE OR REPLACE FUNCTION gridex_underlay_generation.require_history_needs_v2(
  p_company_id uuid, p_scope jsonb, p_results jsonb, p_actor_user_id uuid, p_intent_key text
) RETURNS void LANGUAGE plpgsql SET search_path TO pg_catalog AS $$
BEGIN
  PERFORM gridex_underlay_generation.require_history_needs_v1(p_company_id,p_scope,p_results);
END $$;

-- Keep the full check within the statement budget. Index only the period ids,
-- leaving the existing company, id and version comparisons on the same object.
CREATE INDEX supply_source_transitions_period_ids_idx
  ON gridex_received_sources.supply_source_transitions
  USING gin (jsonb_path_query_array(resulting_states, '$[*].id'));

DO $change$
DECLARE
  target constant regprocedure :=
    'gridex_received_sources.supply_period_source_basis_v1(uuid,uuid,timestamptz,timestamptz)'::regprocedure;
  anchor constant text := $sql$FROM gridex_received_sources.supply_source_transitions t WHERE t.company_id=p_company_id AND EXISTS(SELECT FROM jsonb_array_elements(t.resulting_states) own WHERE own->>'id'=p.id::text AND (own->>'market_state_version')::bigint=version)$sql$;
  extra constant text := $sql$ AND jsonb_path_query_array(t.resulting_states, '$[*].id') ? p.id::text$sql$;
  definition text;
  attributes jsonb;
BEGIN
  SELECT pg_get_functiondef(p.oid), to_jsonb(p)-'prosrc' INTO STRICT definition,attributes
    FROM pg_proc p WHERE oid=target;
  IF cardinality(string_to_array(definition,anchor))<>2 THEN
    RAISE EXCEPTION 'history_need_supply_transition_predecessor_changed';
  END IF;
  EXECUTE replace(definition,anchor,anchor||extra);
  IF (SELECT to_jsonb(p)-'prosrc' FROM pg_proc p WHERE p.oid=target) IS DISTINCT FROM attributes THEN
    RAISE EXCEPTION 'history_need_supply_transition_attributes_changed';
  END IF;
END $change$;
COMMIT;
