-- A website application that matches several customers waits for a decision.
--
-- gridex_onboard_customer_graph_quote_commit_v2 raised
-- website_onboarding_graph_not_committed whenever the core did not commit. For a
-- website application matching several customers that rolled back the customer
-- match review case the core had just opened: the website got an internal error
-- and staff had nothing to decide. The ambiguous result is now returned with the
-- case kept, the quote unused and the application waiting (manual_review). Any
-- other uncommitted result still raises, and a committed one works as before.
--
-- Fail closed: the predecessor body must be exactly 14eefb36, the anchor must
-- occur once and the result must be exactly b25af606. Owner, SECURITY DEFINER,
-- search_path and grants are kept.
BEGIN;

DO $qb25_quote_commit$
DECLARE
  v_oid oid := to_regprocedure('public.gridex_onboard_customer_graph_quote_commit_v2(jsonb)');
  v_before_profile jsonb;
  v_body text;
  c_before constant text := $needle$  v_result := public.gridex_onboard_customer_graph_core(p_command);
  if not coalesce((v_result->>'ok')::boolean, false) then
    raise exception using$needle$;
  c_after constant text := $needle$  v_result := public.gridex_onboard_customer_graph_core(p_command);
  -- Several customers match: the core has opened a customer match review case and
  -- created nothing else. Keep the case, leave the quote unused and let the
  -- application wait for the decision under "Kontrollera kund".
  if v_result->>'ok' = 'false' and v_result->>'code' = 'ambiguous_customer_match' then
    update public.website_customer_applications
       set status = 'manual_review',
           error_stage = 'customer_lookup',
           error_code = 'ambiguous_customer_match',
           updated_at = now()
     where id = v_application_id
       and company_id = v_company_id;
    return v_result;
  end if;
  if not coalesce((v_result->>'ok')::boolean, false) then
    raise exception using$needle$;
BEGIN
  IF v_oid IS NULL THEN
    RAISE EXCEPTION 'website_quote_commit_missing' USING ERRCODE = '42883';
  END IF;
  SELECT prosrc, to_jsonb(p) - 'prosrc' INTO STRICT v_body, v_before_profile FROM pg_proc p WHERE p.oid = v_oid;
  IF encode(sha256(convert_to(v_body, 'UTF8')), 'hex') <> '14eefb36d7a955d34761612ee8aa6fef0b7f771ffbc287673eddc9a45ef24fd1'
     OR NOT (SELECT prosecdef FROM pg_proc WHERE oid = v_oid)
     OR (SELECT proconfig FROM pg_proc WHERE oid = v_oid) IS DISTINCT FROM ARRAY['search_path=public, pg_catalog, pg_temp'] THEN
    RAISE EXCEPTION 'website_quote_commit_exact_predecessor_required' USING ERRCODE = '42501';
  END IF;
  IF (length(v_body) - length(replace(v_body, c_before, ''))) <> length(c_before) THEN
    RAISE EXCEPTION 'website_quote_commit_anchor_required' USING ERRCODE = '42501';
  END IF;
  v_body := replace(v_body, c_before, c_after);
  IF encode(sha256(convert_to(v_body, 'UTF8')), 'hex') <> 'b25af60640473b0cb972d3fe78065c962aa0486eaded1de3b1a652100d1e8eff' THEN
    RAISE EXCEPTION 'website_quote_commit_unexpected_result' USING ERRCODE = '42501';
  END IF;
  EXECUTE format(
    'CREATE OR REPLACE FUNCTION public.gridex_onboard_customer_graph_quote_commit_v2(p_command jsonb) RETURNS jsonb '
    'LANGUAGE plpgsql SECURITY DEFINER SET search_path TO ''public'', ''pg_catalog'', ''pg_temp'' AS %L',
    v_body);
  IF (SELECT to_jsonb(p) - 'prosrc' FROM pg_proc p WHERE p.oid = v_oid) IS DISTINCT FROM v_before_profile
     OR (SELECT encode(sha256(convert_to(prosrc, 'UTF8')), 'hex') FROM pg_proc WHERE oid = v_oid)
        <> 'b25af60640473b0cb972d3fe78065c962aa0486eaded1de3b1a652100d1e8eff' THEN
    RAISE EXCEPTION 'website_quote_commit_metadata_must_be_preserved' USING ERRCODE = '42501';
  END IF;
END
$qb25_quote_commit$;

COMMIT;
