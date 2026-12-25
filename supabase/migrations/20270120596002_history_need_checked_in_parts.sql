-- r4456: 13.7f, PM.10, NY.54, NY.63
BEGIN;
SET LOCAL check_function_bodies=on;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='120s';

-- The proof for a Swedish calendar month takes 10 to 30 ms per supply. One receipt
-- with hundreds of such needs does not fit in one statement. The same full check now
-- also runs in parts before the receipt. The receipt accepts only an identical need
-- checked for the same company, actor, key and scope, and repeats every other check.

CREATE INDEX ediel_messages_grid_owner_data_request_idx ON public.ediel_messages (company_id,grid_owner_data_request_id)
  WHERE grid_owner_data_request_id IS NOT NULL;
CREATE INDEX grid_owner_data_requests_automation_key_idx ON public.grid_owner_data_requests (company_id,automation_key)
  WHERE automation_key IS NOT NULL;

CREATE TABLE gridex_underlay_generation.checked_history_needs (
  company_id uuid NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  actor_user_id uuid NOT NULL,
  intent_key text NOT NULL,
  supply_period_id uuid NOT NULL,
  request_scope jsonb NOT NULL,
  need jsonb NOT NULL,
  market_state_version bigint NOT NULL,
  checked_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (company_id,actor_user_id,intent_key,supply_period_id)
);
CREATE INDEX checked_history_needs_age_idx ON gridex_underlay_generation.checked_history_needs (company_id,checked_at);
ALTER TABLE gridex_underlay_generation.checked_history_needs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE gridex_underlay_generation.checked_history_needs FROM PUBLIC,anon,authenticated,service_role;

DO $parts$
DECLARE
 source constant regprocedure:='gridex_underlay_generation.require_history_needs_v1(uuid,jsonb,jsonb)'::regprocedure;
 receipt constant regprocedure:='public.gridex_store_underlay_generation_receipt_v1(uuid,uuid,text,jsonb,integer,jsonb,jsonb,jsonb,jsonb)'::regprocedure;
 pairs constant text[][]:=ARRAY[
  ['gridex_underlay_generation.require_history_needs_v1(p_company_id uuid, p_scope jsonb, p_results jsonb)',
   'gridex_underlay_generation.require_history_needs_v2(p_company_id uuid, p_scope jsonb, p_results jsonb, p_actor_user_id uuid, p_intent_key text)'],
  ['AND EXISTS (SELECT FROM public.gridex_read_billing_civil_month_authority_v1(p_company_id,month_day,ARRAY[supply.id]) a
            WHERE a.period_id=supply.id AND a.source_message_id=supply.source_message_id AND a.market_start_at=supply.market_start_at) THEN',
   'AND ((EXISTS (SELECT FROM gridex_underlay_generation.checked_history_needs k
              WHERE k.company_id=p_company_id AND k.actor_user_id=p_actor_user_id AND k.intent_key=p_intent_key AND k.supply_period_id=supply.id
                AND k.request_scope=p_scope AND k.need=result_row->''historyNeed'' AND k.market_state_version=supply.market_state_version
                AND k.checked_at>clock_timestamp()-interval ''10 minutes'')
            AND (SELECT count(*) FROM public.grid_owner_data_requests r WHERE r.company_id=p_company_id AND r.status IN (''sent'',''received'')
              AND r.automation_key=''meter-values:''||p_company_id::text||'':''||supply.metering_point_id::text||'':''||(p_scope->>''billingMonth''))=1)
          OR EXISTS (SELECT FROM public.gridex_read_billing_civil_month_authority_v1(p_company_id,month_day,ARRAY[supply.id]) a
            WHERE a.period_id=supply.id AND a.source_message_id=supply.source_message_id AND a.market_start_at=supply.market_start_at)) THEN']];
 receipt_pairs constant text[][]:=ARRAY[
  ['PERFORM gridex_underlay_generation.require_history_needs_v1(p_company_id,p_scope,p_before||p_after);',
   'PERFORM gridex_underlay_generation.require_history_needs_v2(p_company_id,p_scope,p_before||p_after,p_actor_user_id,p_intent_key);'],
  ['    VALUES(p_company_id,p_actor_user_id,p_intent_key,p_scope,receipt);
',
   '    VALUES(p_company_id,p_actor_user_id,p_intent_key,p_scope,receipt);
  DELETE FROM gridex_underlay_generation.checked_history_needs WHERE company_id=p_company_id AND actor_user_id=p_actor_user_id AND intent_key=p_intent_key;
']];
 definition text;
 before_body text;
 after_body text;
 attributes jsonb;
BEGIN
 definition:=pg_get_functiondef(source);
 FOR i IN 1..array_length(pairs,1) LOOP
   IF cardinality(string_to_array(definition,pairs[i][1]))<>2 THEN RAISE EXCEPTION 'history_need_parts_predecessor_changed'; END IF;
   definition:=replace(definition,pairs[i][1],pairs[i][2]);
 END LOOP;
 EXECUTE definition;

 SELECT p.prosrc,to_jsonb(p)-'prosrc' INTO STRICT before_body,attributes FROM pg_proc p WHERE oid=receipt;
 after_body:=before_body;
 FOR i IN 1..array_length(receipt_pairs,1) LOOP
   IF cardinality(string_to_array(after_body,receipt_pairs[i][1]))<>2 THEN RAISE EXCEPTION 'history_need_parts_predecessor_changed'; END IF;
   after_body:=replace(after_body,receipt_pairs[i][1],receipt_pairs[i][2]);
 END LOOP;
 EXECUTE replace(pg_get_functiondef(receipt),before_body,after_body);
 IF NOT EXISTS (SELECT FROM pg_proc p WHERE oid=receipt AND p.prosrc=after_body AND to_jsonb(p)-'prosrc'=attributes)
 THEN RAISE EXCEPTION 'history_need_parts_attributes_changed'; END IF;
END $parts$;
REVOKE ALL ON FUNCTION gridex_underlay_generation.require_history_needs_v2(uuid,jsonb,jsonb,uuid,text) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION public.gridex_check_underlay_history_needs_v1(
 p_company_id uuid,p_actor_user_id uuid,p_intent_key text,p_scope jsonb,p_results jsonb
) RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
DECLARE checked integer;
BEGIN
  PERFORM gridex_underlay_generation.require_request_v1(p_company_id,p_actor_user_id,p_intent_key,p_scope);
  IF jsonb_typeof(p_results) IS DISTINCT FROM 'array' OR jsonb_array_length(p_results) NOT BETWEEN 1 AND 32
    OR EXISTS (SELECT FROM jsonb_array_elements(p_results) WHERE NOT value ? 'historyNeed') THEN
    RAISE EXCEPTION 'billing_underlay_intent_result_invalid' USING ERRCODE='22023';
  END IF;
  -- Always the full check against the current sources, never an earlier part.
  PERFORM gridex_underlay_generation.require_history_needs_v1(p_company_id,p_scope,p_results);
  DELETE FROM gridex_underlay_generation.checked_history_needs WHERE company_id=p_company_id AND checked_at<clock_timestamp()-interval '1 day';
  INSERT INTO gridex_underlay_generation.checked_history_needs AS k(company_id,actor_user_id,intent_key,supply_period_id,request_scope,need,market_state_version)
    SELECT DISTINCT ON (s.id) p_company_id,p_actor_user_id,p_intent_key,s.id,p_scope,value->'historyNeed',s.market_state_version
    FROM jsonb_array_elements(p_results) JOIN public.customer_supply_periods s
      ON s.company_id=p_company_id AND s.id=(value#>>'{historyNeed,supplyPeriodId}')::uuid
    ORDER BY s.id
  ON CONFLICT (company_id,actor_user_id,intent_key,supply_period_id) DO UPDATE
    SET request_scope=excluded.request_scope,need=excluded.need,market_state_version=excluded.market_state_version,checked_at=excluded.checked_at;
  GET DIAGNOSTICS checked=ROW_COUNT;
  RETURN checked;
END $$;
REVOKE ALL ON FUNCTION public.gridex_check_underlay_history_needs_v1(uuid,uuid,text,jsonb,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_check_underlay_history_needs_v1(uuid,uuid,text,jsonb,jsonb) TO service_role;
COMMIT;
