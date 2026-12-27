-- OPS 1a. Keep the existing quote locks, commercial checks, audit, ACL and
-- non-website routes. Even older callers request link_unique + update_existing.
-- Do not modify the shared onboarding core or the portal account trigger.
BEGIN;
DO $install$
DECLARE
  target regprocedure := 'public.gridex_onboard_customer_graph_quote_commit_v2(jsonb)'::regprocedure;
  body text;
  definition text;
  route_anchor constant text := $a$  if v_channel <> 'website' then$a$;
  route_guard constant text := $g$  -- Match the core's channel normalization without bypassing the quote path.
  if lower(btrim(v_channel)) = 'website' and v_channel <> 'website' then
    raise exception 'unsupported_onboarding_channel' using errcode = '22023';
  end if;
$g$;
  prepare_anchor constant text := $a$  v_application_id := (v_quote_command->>'application_id')::uuid;$a$;
  prepare_guard constant text := $g$
  if (p_command->>'idempotency_key') is distinct from ('website:' || v_application_id::text) then
    raise exception 'website_application_reservation_invalid' using errcode = '23514';
  end if;
  -- Keep the optional selected ID so the core verifies its tenant and identity.
  -- With create_only even a single selected match must go to review.
  p_command := p_command || jsonb_build_object('matching_policy','create_only','update_existing',false);
$g$;
  core_call constant text := $a$v_result := public.gridex_onboard_customer_graph_core(p_command);$a$;
  result_guard constant text := $g$
  -- The core persists the case before returning. Raising the generic error
  -- below would roll it back. Never consume a quote or set customer_id here.
  if v_result->'ok' = 'false'::jsonb and v_result->>'code' = 'ambiguous_customer_match' then
    return v_result || jsonb_build_object('candidate_customer_ids','[]'::jsonb);
  end if;
  -- A staff resolution or a historical replay can override create_only.
  -- Roll back the entire call before any such link can reach the portal.
  if v_result->'created_new_customer' is distinct from 'true'::jsonb then
    raise exception 'website_existing_customer_link_forbidden' using errcode = '23514';
  end if;
$g$;
BEGIN
  SELECT p.prosrc, pg_get_functiondef(p.oid) INTO STRICT body, definition FROM pg_proc p WHERE oid=target;
  IF encode(sha256(convert_to(body,'UTF8')),'hex') <> '14eefb36d7a955d34761612ee8aa6fef0b7f771ffbc287673eddc9a45ef24fd1'
     OR cardinality(string_to_array(body,route_anchor)) <> 2
     OR cardinality(string_to_array(body,prepare_anchor)) <> 2
     OR cardinality(string_to_array(body,core_call)) <> 3 THEN
    RAISE EXCEPTION 'website_quote_review_predecessor_changed';
  END IF;
  definition := replace(definition,route_anchor,route_guard || route_anchor);
  definition := replace(definition,prepare_anchor,prepare_anchor || prepare_guard);
  -- Both the active quote path and the consumed quote replay call the core.
  EXECUTE replace(definition,core_call,core_call || result_guard);
END
$install$;
COMMIT;
