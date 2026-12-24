-- r4456: 13.6
BEGIN;
SET LOCAL check_function_bodies=on;
SET LOCAL lock_timeout='5s';

-- Only for paths which already validate the supply proof after taking a
-- contract lock. The evidence and authorization checks are still mandatory.
-- A period is sufficient except at intake, before decoding a signed packet.
CREATE FUNCTION gridex_received_sources.lock_period_switch_v1(
  p_company uuid, p_period uuid, p_contract uuid
) RETURNS void LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $lock$
DECLARE messages uuid[]; switches uuid[];
BEGIN
 IF p_company IS NULL OR num_nonnulls(p_period,p_contract)<>1 THEN RETURN; END IF;
 SELECT array_agg(x.source_message_id)||array_agg(x.original_message_id),array_agg(x.switch_id)
 INTO messages,switches FROM gridex_received_sources.normal_switch_confirmations x
 WHERE x.company_id=p_company AND (x.period_id=p_period OR x.contract_id=p_contract);
 IF switches IS NULL THEN RETURN; END IF;
 PERFORM m.id FROM public.ediel_messages m WHERE m.company_id=p_company AND m.id=ANY(messages)
 ORDER BY m.id FOR UPDATE;
 PERFORM s.id FROM public.supplier_switch_requests s WHERE s.company_id=p_company AND s.id=ANY(switches)
 ORDER BY s.id FOR SHARE;
END $lock$;
REVOKE ALL ON FUNCTION gridex_received_sources.lock_period_switch_v1(uuid,uuid,uuid)
 FROM PUBLIC, anon, authenticated, service_role;

-- Replace only uniquely identified statements on the installed definitions.
-- Keep earlier patches, the two audited terminal bodies and privileges intact.
DO $apply$
DECLARE edit record; prior text; expected text; attrs jsonb;
BEGIN
 FOR edit IN SELECT * FROM (VALUES
  ('public.gridex_ediel_smode_release_holds_v1(uuid,uuid,text)'::regprocedure,
$was$ORDER BY r.prepared_at, r.id LOOP$was$,
$now$ORDER BY r.counterpart, r.customer_id, r.prepared_at, r.id LOOP$now$),
  ('public.gridex_ediel_smode_release_holds_v1(uuid,uuid,text)'::regprocedure,
$was$r.id = v_candidate.id AND r.status$was$,
$now$r.id = v_candidate.id AND r.environment = p_environment
        AND r.counterpart = v_candidate.counterpart AND r.customer_id IS NOT DISTINCT FROM v_candidate.customer_id AND r.status$now$),
  ('public.ediel_requeue_outbound_new_interchange_v1(uuid,uuid,uuid,text,text,text,uuid)'::regprocedure,
$was$  -- Alla utkorgsrader för meddelandet låses i samma ordning, så att ingen annan rad köas under tiden.
  PERFORM FROM public.ediel_outbox x WHERE x.company_id = p_company_id
    AND x.ediel_message_id = (SELECT y.ediel_message_id FROM public.ediel_outbox y WHERE y.id = p_outbox_id AND y.company_id = p_company_id)
    ORDER BY x.id FOR UPDATE;
  SELECT * INTO o FROM public.ediel_outbox WHERE id = p_outbox_id AND company_id = p_company_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'ediel_requeue_outbox_not_found' USING ERRCODE = '22023'; END IF;
  SELECT * INTO m FROM public.ediel_messages WHERE id = o.ediel_message_id AND company_id = p_company_id FOR UPDATE;
  IF NOT FOUND OR m.direction <> 'outbound' OR m.raw_payload IS NULL THEN
    RAISE EXCEPTION 'ediel_requeue_message_not_found' USING ERRCODE = '22023';
  END IF;$was$,
$now$  -- Discover without holding a queue row. Revalidate the link under
  -- lock after taking the message and all sibling rows in id order.
  SELECT * INTO o FROM public.ediel_outbox WHERE id = p_outbox_id AND company_id = p_company_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'ediel_requeue_outbox_not_found' USING ERRCODE = '22023'; END IF;
  SELECT * INTO m FROM public.ediel_messages WHERE id = o.ediel_message_id AND company_id = p_company_id FOR UPDATE;
  IF NOT FOUND OR m.direction <> 'outbound' OR m.raw_payload IS NULL THEN
    RAISE EXCEPTION 'ediel_requeue_message_not_found' USING ERRCODE = '22023';
  END IF;
  PERFORM FROM public.ediel_outbox x WHERE x.company_id = p_company_id
    AND x.ediel_message_id = m.id ORDER BY x.id FOR UPDATE;
  SELECT * INTO o FROM public.ediel_outbox WHERE id = p_outbox_id AND company_id = p_company_id
    AND ediel_message_id = m.id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'ediel_requeue_outbox_changed' USING ERRCODE = '40001'; END IF;$now$),
  ('gridex_ediel_local_wait.bind_outbox_v1(uuid,uuid,uuid,uuid,timestamp with time zone,integer)'::regprocedure,
$was$ SELECT * INTO STRICT o FROM public.ediel_outbox WHERE id=p_outbox_id FOR UPDATE;
 SELECT * INTO STRICT m FROM public.ediel_messages WHERE id=o.ediel_message_id FOR SHARE;
 basis:=gridex_ediel_technical_ack.read_persisted_contrl_v2(o.company_id,'test',m.id,p_actor,'send');
 SELECT * INTO STRICT s FROM public.ediel_messages WHERE id=(basis#>>'{technicalSyntaxAckEvidence,sourceMessageId}')::uuid FOR SHARE;$was$,
$now$ SELECT * INTO STRICT o FROM public.ediel_outbox WHERE id=p_outbox_id;
 SELECT * INTO STRICT m FROM public.ediel_messages WHERE id=o.ediel_message_id AND company_id=o.company_id FOR SHARE;
 basis:=gridex_ediel_technical_ack.read_persisted_contrl_v2(o.company_id,'test',m.id,p_actor,'send');
 SELECT * INTO STRICT s FROM public.ediel_messages WHERE id=(basis#>>'{technicalSyntaxAckEvidence,sourceMessageId}')::uuid AND company_id=m.company_id FOR SHARE;
 SELECT * INTO STRICT o FROM public.ediel_outbox WHERE id=p_outbox_id AND company_id=m.company_id
  AND ediel_message_id=m.id AND source_message_id=s.id FOR UPDATE;$now$),
  ('gridex_bilateral_customer_sources.source_claims_v1(uuid,uuid,uuid,uuid,uuid)'::regprocedure,
$was$SELECT * INTO cc FROM public.customer_contracts WHERE id=contract_id AND company_id=c FOR SHARE;SELECT * INTO mp FROM public.metering_points WHERE id=sp.metering_point_id AND company_id=c FOR SHARE;
 supply:=gridex_received_sources.supply_period_source_basis_v1(c,sp.id,at,at+interval '1 minute');$was$,
$now$supply:=gridex_received_sources.supply_period_source_basis_v1(c,sp.id,at,at+interval '1 minute');
 SELECT * INTO cc FROM public.customer_contracts WHERE id=contract_id AND company_id=c FOR SHARE;SELECT * INTO mp FROM public.metering_points WHERE id=sp.metering_point_id AND company_id=c FOR SHARE;
 $now$),
  ('gridex_bilateral_customer_sources.classified_source_claims_wallclock_v1(uuid,uuid,uuid,uuid,uuid)'::regprocedure,
$was$SELECT * INTO cc FROM public.customer_contracts WHERE id=contract_id AND company_id=c FOR SHARE;SELECT * INTO mp FROM public.metering_points WHERE id=sp.metering_point_id AND company_id=c FOR SHARE;
 supply:=gridex_received_sources.supply_period_source_basis_v1(c,sp.id,at,at+interval '1 minute');$was$,
$now$supply:=gridex_received_sources.supply_period_source_basis_v1(c,sp.id,at,at+interval '1 minute');
 SELECT * INTO cc FROM public.customer_contracts WHERE id=contract_id AND company_id=c FOR SHARE;SELECT * INTO mp FROM public.metering_points WHERE id=sp.metering_point_id AND company_id=c FOR SHARE;
 $now$),
  ('public.ediel_archive_requested_change_source_before_scope_fence_v1(uuid,uuid,jsonb)'::regprocedure,
$was$SELECT * INTO c FROM public.customer_contracts WHERE id=(p_submission->>'contractId')::uuid AND company_id=p_company_id FOR SHARE;
 SELECT * INTO u FROM public.customers WHERE id=sp.customer_id AND company_id=p_company_id FOR SHARE;SELECT * INTO mp FROM public.metering_points WHERE id=sp.metering_point_id AND company_id=p_company_id FOR SHARE;
 supply:=gridex_received_sources.supply_period_source_basis_v1(p_company_id,sp.id,at,at+interval '1 minute');$was$,
$now$supply:=gridex_received_sources.supply_period_source_basis_v1(p_company_id,sp.id,at,at+interval '1 minute');
 SELECT * INTO c FROM public.customer_contracts WHERE id=(p_submission->>'contractId')::uuid AND company_id=p_company_id FOR SHARE;
 SELECT * INTO u FROM public.customers WHERE id=sp.customer_id AND company_id=p_company_id FOR SHARE;SELECT * INTO mp FROM public.metering_points WHERE id=sp.metering_point_id AND company_id=p_company_id FOR SHARE;
 $now$),
  ('gridex_regulated_supply.scope_v1(uuid,jsonb)'::regprocedure,
$was$SELECT * INTO contract FROM public.customer_contracts WHERE id=(selector->>'contractId')::uuid AND company_id=c FOR SHARE;$was$,
$now$IF kind='production_receipt_obligation' THEN
  PERFORM gridex_received_sources.lock_period_switch_v1(c,(selector->>'consumptionSupplyPeriodId')::uuid,NULL);
 END IF;
 SELECT * INTO contract FROM public.customer_contracts WHERE id=(selector->>'contractId')::uuid AND company_id=c FOR SHARE;$now$),
  ('public.ediel_review_requested_change_artifact_before_scope_fence_v1(uuid,uuid,uuid,jsonb)'::regprocedure,
$was$SELECT * INTO c FROM public.customer_contracts WHERE id=a.contract_id AND company_id=a.company_id FOR SHARE;$was$,
$now$PERFORM gridex_received_sources.lock_period_switch_v1(a.company_id,a.supply_period_id,NULL);
 SELECT * INTO c FROM public.customer_contracts WHERE id=a.contract_id AND company_id=a.company_id FOR SHARE;$now$),
  ('gridex_billing_source.lock_values_v1(uuid,uuid[],uuid)'::regprocedure,
$was$PERFORM s.id FROM public.ediel_messages s WHERE s.company_id=p_company AND s.id=ANY(sources) ORDER BY s.id FOR UPDATE;$was$,
$now$IF p_period IS NOT NULL THEN
  sources:=sources||ARRAY(SELECT x.original_message_id FROM gridex_received_sources.normal_switch_confirmations x
    WHERE x.company_id=p_company AND x.period_id=p_period);
 END IF;
 PERFORM s.id FROM public.ediel_messages s WHERE s.company_id=p_company AND s.id=ANY(sources) ORDER BY s.id FOR UPDATE;$now$),
  ('gridex_billing_source.lock_values_v1(uuid,uuid[],uuid)'::regprocedure,
$was$SELECT to_jsonb(p) INTO period_after FROM public.customer_supply_periods p WHERE p.company_id=p_company AND p.id=p_period FOR SHARE;$was$,
$now$PERFORM gridex_received_sources.lock_period_switch_v1(p_company,p_period,NULL);
 SELECT to_jsonb(p) INTO period_after FROM public.customer_supply_periods p WHERE p.company_id=p_company AND p.id=p_period FOR SHARE;$now$),
  ('gridex_contract_source_intake.current_v1(uuid,text,uuid)'::regprocedure,
$was$PERFORM id FROM public.customer_contracts WHERE id=a.contract_id AND company_id=c FOR SHARE;$was$,
$now$IF k='metering_method_event' THEN
  PERFORM gridex_received_sources.lock_period_switch_v1(c,(a.claims->>'supplyPeriodId')::uuid,NULL);
 END IF;
 PERFORM id FROM public.customer_contracts WHERE id=a.contract_id AND company_id=c FOR SHARE;$now$),
  ('public.ediel_archive_contract_original_source_v1(uuid,uuid,uuid,text,text,jsonb)'::regprocedure,
$was$terminal_result:=gridex_contract_source_intake.terminal_archive_body_v1(p_company_id,p_actor_user_id,p_contract_id,p_environment,p_kind,p_submission);$was$,
$now$IF p_kind='metering_method_event' THEN
  PERFORM gridex_contract_source_intake.actor_v1(p_company_id,p_actor_user_id,'archive',p_kind);
  PERFORM gridex_received_sources.lock_period_switch_v1(p_company_id,NULL,p_contract_id);
 END IF;
 terminal_result:=gridex_contract_source_intake.terminal_archive_body_v1(p_company_id,p_actor_user_id,p_contract_id,p_environment,p_kind,p_submission);$now$),
  ('public.ediel_review_contract_original_source_v1(uuid,uuid,uuid,jsonb)'::regprocedure,
$was$terminal_result:=gridex_contract_source_intake.terminal_review_body_v1(p_company_id,p_actor_user_id,p_artifact_id,p_review);$was$,
$now$SELECT kind INTO terminal_kind FROM gridex_contract_source_intake.artifacts
  WHERE id=p_artifact_id AND company_id=p_company_id;
 IF terminal_kind='metering_method_event' THEN
  PERFORM gridex_contract_source_intake.actor_v1(p_company_id,p_actor_user_id,'review',terminal_kind);
  PERFORM gridex_received_sources.lock_period_switch_v1(p_company_id,
   (SELECT (a.claims->>'supplyPeriodId')::uuid FROM gridex_contract_source_intake.artifacts a
     WHERE a.company_id=p_company_id AND a.id=p_artifact_id),NULL);
 END IF;
 terminal_result:=gridex_contract_source_intake.terminal_review_body_v1(p_company_id,p_actor_user_id,p_artifact_id,p_review);$now$)
 ) AS patches(target,needle,replacement)
 LOOP
  SELECT p.prosrc,to_jsonb(p)-'prosrc' INTO STRICT prior,attrs FROM pg_proc p WHERE oid=edit.target;
  IF cardinality(string_to_array(prior,edit.needle))<>2 THEN
   RAISE EXCEPTION 'lock_order_predecessor_mismatch: %',edit.target;
  END IF;
  expected:=replace(prior,edit.needle,edit.replacement);
  EXECUTE replace(pg_get_functiondef(edit.target),prior,expected);
  IF NOT EXISTS (SELECT FROM pg_proc p WHERE p.oid=edit.target AND p.prosrc=expected AND to_jsonb(p)-'prosrc'=attrs)
  THEN RAISE EXCEPTION 'lock_order_definition_mismatch: %',edit.target; END IF;
 END LOOP;
END $apply$;
COMMIT;
