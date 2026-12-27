-- OPS 1a. Patch only the outer website adapter. Preserve the audited inner
-- quote transaction, the shared onboarding core and all non-website routes.
BEGIN;
DO $install$
DECLARE
  target regprocedure := 'public.gridex_onboard_customer_graph(jsonb)'::regprocedure;
  body text;
  definition text;
  route_anchor constant text := $a$  if v_channel<>'website' then$a$;
  route_guard constant text := $g$  if lower(btrim(v_channel)) = 'website' and v_channel <> 'website' then
    raise exception 'unsupported_onboarding_channel' using errcode = '22023';
  end if;
$g$;
  final_call constant text := $a$  return public.gridex_onboard_customer_graph_quote_commit_v2(p_command);
end$a$;
  guarded_call constant text := $g$  declare
    result jsonb;
    identity_key text;
    stored public.customers%rowtype;
    application_id uuid := (v_quote_command->>'application_id')::uuid;
  begin
    if (p_command->>'idempotency_key') is distinct from ('website:' || application_id::text) then
      raise exception 'website_application_reservation_invalid' using errcode = '23514';
    end if;
    -- The core compares digit strings. Use the existing representation for
    -- matching only when the company's canonical identity agrees. Preserve
    -- the original application payload and the core's selected-ID checks.
    identity_key := public.gridex_swedish_legal_identity_v1(
      p_command#>>'{customer,org_number}',p_command#>>'{customer,personal_number}',
      (statement_timestamp() at time zone 'Europe/Stockholm')::date);
    select c.* into stored from public.customers c
      where c.company_id=v_company_id and c.legal_identity_key=identity_key
        and (nullif(p_command->>'existing_customer_id','') is null
          or c.id=(p_command->>'existing_customer_id')::uuid) for share;
    if found then
      if nullif(btrim(p_command#>>'{customer,org_number}'),'') is not null then
        p_command := jsonb_set(p_command,'{customer,org_number}',to_jsonb(stored.normalized_org_number));
      else
        p_command := jsonb_set(p_command,'{customer,personal_number}',to_jsonb(stored.normalized_personal_number));
      end if;
    end if;
    p_command := p_command || jsonb_build_object('matching_policy','create_only','update_existing',false);
    begin
      result := public.gridex_onboard_customer_graph_quote_commit_v2(p_command);
    exception when check_violation then
      -- The inner function validates the entire quote and reservation first.
      -- Its exception rolls back the case too. Re-run only the core and
      -- commit ONLY a review case. Every other outcome rolls back.
      if sqlerrm <> 'website_onboarding_graph_not_committed' then raise; end if;
      result := public.gridex_onboard_customer_graph_core(p_command);
      if result->'ok' is distinct from 'false'::jsonb
         or result->>'code' is distinct from 'ambiguous_customer_match' then raise; end if;
    end;
    if result->'ok' = 'false'::jsonb and result->>'code' = 'ambiguous_customer_match' then
      return result || jsonb_build_object('candidate_customer_ids','[]'::jsonb);
    end if;
    -- A historical replay or resolved staff link must not become a public write.
    if result->'created_new_customer' is distinct from 'true'::jsonb then
      raise exception 'website_existing_customer_link_forbidden' using errcode = '23514';
    end if;
    return result;
  end;
end$g$;
BEGIN
  SELECT p.prosrc, pg_get_functiondef(p.oid) INTO STRICT body, definition FROM pg_proc p WHERE oid=target;
  IF encode(sha256(convert_to(body,'UTF8')),'hex') <> '459c53286459fdfbe1f7c442a6408d0d410b67551c2e1d3519f9081ed02fa2ce'
     OR cardinality(string_to_array(body,route_anchor)) <> 2
     OR cardinality(string_to_array(body,final_call)) <> 2 THEN
    RAISE EXCEPTION 'website_quote_review_predecessor_changed';
  END IF;
  definition := replace(definition,route_anchor,route_guard || route_anchor);
  EXECUTE replace(definition,final_call,guarded_call);
END
$install$;
COMMIT;
