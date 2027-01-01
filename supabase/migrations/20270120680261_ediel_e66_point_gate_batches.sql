-- SIM-65: en E66 med flera serier bedömde varje kvart i ett eget anrop, som prövade serien, avtalet och leveransen på nytt.
-- Flera värden bedöms nu i samma transaktion och delar prövningen. Skrivaren för varje värde är densamma som förut.
BEGIN;
SET LOCAL lock_timeout='5s';

-- Svarar för varje värde i ordning: {"saved": kvittot} eller {"refused": {code,message,details,hint}}.
-- Bara skrivarens egna avslag (23514) hör till ett enskilt värde. Alla andra fel stoppar hela omgången, och inget i den är sparat.
CREATE FUNCTION public.gridex_set_metering_billing_gates_v1(p_company_id uuid,p_values jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE item jsonb; answers jsonb[]:='{}'; answer jsonb; ids uuid[]; periods integer; period uuid; eligible integer; amount integer; e_detail text; e_hint text;
BEGIN
 IF coalesce(current_setting('role',true),'')<>'service_role' AND session_user<>'service_role' THEN RAISE EXCEPTION 'service_role_required' USING ERRCODE='42501'; END IF;
 IF p_company_id IS NULL OR jsonb_typeof(p_values) IS DISTINCT FROM 'array' THEN RAISE EXCEPTION 'billing_gate_scope_required' USING ERRCODE='22023'; END IF;
 amount:=jsonb_array_length(p_values);
 IF amount NOT BETWEEN 1 AND 64 THEN RAISE EXCEPTION 'billing_gate_batch_limit' USING ERRCODE='22023'; END IF;
 SELECT array_agg((v->>'normalizedId')::uuid ORDER BY n),count(DISTINCT coalesce(v#>>'{gate,supply_period_id}','')),min(v#>>'{gate,supply_period_id}')::uuid,
  count(*) FILTER (WHERE v#>>'{gate,billing_status}'='billable' OR v#>>'{gate,billing_gate_status}'='eligible')
  INTO ids,periods,period,eligible FROM jsonb_array_elements(p_values) WITH ORDINALITY x(v,n);
 IF array_position(ids,NULL) IS NOT NULL OR (SELECT count(DISTINCT id) FROM unnest(ids) id)<>amount THEN RAISE EXCEPTION 'billing_gate_scope_required' USING ERRCODE='22023'; END IF;
 -- Värden i flera leveransperioder, eller både godkända och stoppade, skulle ta låsen i en annan ordning än ett ensamt värde.
 IF periods<>1 OR eligible NOT IN (0,amount) THEN RAISE EXCEPTION 'billing_gate_batch_mixed' USING ERRCODE='22023'; END IF;
 PERFORM gridex_ediel_ack_replay.lock_current_graph_v2();
 IF eligible>0 THEN
  PERFORM gridex_bilateral_prodat.lock_supply_v1();
  PERFORM gridex_regulated_supply.lock_graph_v1();
  PERFORM gridex_billing_source.remember_bases_v1(p_company_id,ids,period);
 ELSE
  PERFORM gridex_billing_source.lock_values_v1(p_company_id,ids,period);
 END IF;
 FOR item IN SELECT v FROM jsonb_array_elements(p_values) WITH ORDINALITY x(v,n) ORDER BY n LOOP
  BEGIN
   answer:=jsonb_build_object('saved',public.gridex_set_metering_billing_gate(p_company_id,(item->>'meteringId')::uuid,(item->>'normalizedId')::uuid,item->'gate'));
  EXCEPTION WHEN SQLSTATE '23514' THEN
   GET STACKED DIAGNOSTICS e_detail=PG_EXCEPTION_DETAIL,e_hint=PG_EXCEPTION_HINT;
   answer:=jsonb_build_object('refused',jsonb_build_object('code',SQLSTATE,'message',SQLERRM,'details',nullif(e_detail,''),'hint',nullif(e_hint,'')));
  END;
  answers:=answers||answer;
 END LOOP;
 RETURN to_jsonb(answers);
END $$;
REVOKE ALL ON FUNCTION public.gridex_set_metering_billing_gates_v1(uuid,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.gridex_set_metering_billing_gates_v1(uuid,jsonb) TO service_role;
COMMIT;
