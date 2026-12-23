-- N35: ellagen (1997:857) 9 kap. 23 c § / elmarknadslagen (2026:1281) 12 kap. 25 §.
-- An electricity supplier may not terminate a supply contract while the circumstance it relies on
-- is the subject of a complaint the supplier has not answered, or of out-of-court dispute
-- resolution, unless the customer complained or started the dispute for an improper purpose.
--
-- * gridex_supplier_termination_blockers_v1 lists what blocks: open cases of the same customer for
--   this contract (or without a named contract) that are a dispute, or a complaint/support case
--   without a reply to the customer after the customer's latest message.
-- * gridex_record_supplier_termination_assessment_v1 records the staff member's written assessment
--   that a listed case does not concern the ground, or was made for an improper purpose. It is an
--   internal event on the case and an audit row; a later customer message makes it void.
-- * A trigger on the contract events refuses the supplier's own termination while anything blocks.
--   The supplier's termination is an event marked termination_initiator = supplier, or the event type
--   supplier_termination_withdrawal. The customer's own termination is never affected.
-- Service role only, tenant bound. Forward-only; changes no existing data.
BEGIN;
SET LOCAL lock_timeout = '10s';
SET LOCAL statement_timeout = '120s';

CREATE FUNCTION public.gridex_supplier_termination_blockers_v1(
  p_company_id uuid, p_customer_id uuid, p_customer_contract_id uuid
) RETURNS TABLE (case_id uuid, kind text, title text, opened_at timestamptz)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  v_direction text;
BEGIN
  SELECT c.energy_direction INTO v_direction FROM public.customer_contracts c
   WHERE c.company_id = p_company_id AND c.customer_id = p_customer_id AND c.id = p_customer_contract_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'supplier_termination_contract_not_in_company' USING ERRCODE = '42501';
  END IF;
  -- The rule concerns supply to an electricity user, not the purchase of the customer's production.
  IF v_direction = 'production' THEN RETURN; END IF;

  RETURN QUERY
  WITH open_case AS (
    SELECT k.id, k.title, k.created_at,
           (k.case_type = 'contract_validity_disputed'
             OR lower(coalesce(k.reason_category, '')) ~ '(tvist|reklamationsnämnd|dispute|\marn\M)') AS is_dispute,
           (k.case_type IN ('sales_misunderstanding', 'binding_period_too_long', 'dual_invoice_concern')
             OR ((k.metadata->>'support_case' = 'true' OR starts_with(coalesce(k.source, ''), 'tenant_support_'))
                 AND coalesce(k.reason_category, '') NOT IN ('portal_completion', 'portal_move_out'))) AS is_complaint,
           greatest(k.created_at, (SELECT max(m.created_at) FROM public.customer_case_events m
             WHERE m.company_id = k.company_id AND m.customer_case_id = k.id
               AND m.event_type = 'support_customer_message')) AS last_from_customer
      FROM public.customer_cases k
     WHERE k.company_id = p_company_id AND k.customer_id = p_customer_id
       AND k.status NOT IN ('resolved', 'cancelled', 'closed')
       AND k.source IS DISTINCT FROM 'ediel_inbound_state_machine'
       AND (k.customer_contract_id IS NULL OR k.customer_contract_id = p_customer_contract_id)
  )
  SELECT o.id, CASE WHEN o.is_dispute THEN 'dispute' ELSE 'complaint' END, o.title, o.created_at
    FROM open_case o
   WHERE (o.is_dispute OR (o.is_complaint AND NOT EXISTS (
            SELECT 1 FROM public.customer_case_events r
             WHERE r.company_id = p_company_id AND r.customer_case_id = o.id
               AND r.event_type = 'support_staff_reply' AND r.payload->>'visibility' = 'customer'
               AND r.created_at >= o.last_from_customer)))
     AND NOT EXISTS (
            SELECT 1 FROM public.customer_case_events a
             WHERE a.company_id = p_company_id AND a.customer_case_id = o.id
               AND a.event_type = 'supplier_termination_assessment'
               AND a.payload->>'contract_id' = p_customer_contract_id::text
               AND a.created_at >= o.last_from_customer)
   ORDER BY o.created_at, o.id;
END $$;

CREATE FUNCTION public.gridex_record_supplier_termination_assessment_v1(
  p_company_id uuid, p_customer_id uuid, p_customer_contract_id uuid, p_case_ids uuid[],
  p_assessment text, p_reason text, p_ground text, p_actor_user_id uuid
) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  v_reason text := btrim(coalesce(p_reason, ''));
  v_ground text := btrim(coalesce(p_ground, ''));
  v_case uuid;
  v_event uuid;
  v_count integer := 0;
BEGIN
  IF p_actor_user_id IS NULL OR p_assessment IS NULL OR p_assessment NOT IN ('unrelated', 'improper_purpose')
     OR length(v_reason) NOT BETWEEN 10 AND 2000 OR length(v_ground) NOT BETWEEN 3 AND 2000
     OR coalesce(cardinality(p_case_ids), 0) = 0 THEN
    RAISE EXCEPTION 'supplier_termination_assessment_invalid' USING ERRCODE = '22023';
  END IF;
  FOR v_case IN SELECT DISTINCT unnest(p_case_ids) LOOP
    PERFORM 1 FROM public.customer_cases k WHERE k.company_id = p_company_id AND k.id = v_case FOR UPDATE;
    IF NOT EXISTS (SELECT 1 FROM public.gridex_supplier_termination_blockers_v1(p_company_id, p_customer_id, p_customer_contract_id) b
                    WHERE b.case_id = v_case) THEN
      RAISE EXCEPTION 'supplier_termination_assessment_case_mismatch' USING ERRCODE = '55000';
    END IF;
    INSERT INTO public.customer_case_events (company_id, customer_case_id, customer_id, event_type, event_status, message, payload, created_by, created_at)
    VALUES (p_company_id, v_case, p_customer_id, 'supplier_termination_assessment', 'warning',
            CASE p_assessment WHEN 'unrelated' THEN 'Bedömning vid leverantörens uppsägning: ärendet gäller inte grunden för uppsägningen. '
                              ELSE 'Bedömning vid leverantörens uppsägning: ärendet är inlämnat i otillbörligt syfte. ' END
              || 'Motivering: ' || v_reason,
            jsonb_build_object('visibility', 'internal', 'contract_id', p_customer_contract_id, 'assessment', p_assessment,
                               'reason', v_reason, 'ground', v_ground),
            p_actor_user_id, clock_timestamp())
    RETURNING id INTO v_event;
    INSERT INTO public.audit_logs (company_id, actor_user_id, entity_type, entity_id, action, new_values, metadata)
    VALUES (p_company_id, p_actor_user_id, 'customer_contract', p_customer_contract_id::text, 'supplier_termination_complaint_assessed',
            jsonb_build_object('assessment', p_assessment, 'reason', v_reason, 'ground', v_ground),
            jsonb_build_object('customer_id', p_customer_id, 'customer_case_id', v_case, 'customer_case_event_id', v_event));
    v_count := v_count + 1;
  END LOOP;
  RETURN v_count;
END $$;

CREATE FUNCTION public.gridex_guard_supplier_termination_complaint_v1()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.gridex_supplier_termination_blockers_v1(NEW.company_id, NEW.customer_id, NEW.customer_contract_id)) THEN
    RAISE EXCEPTION 'supplier_termination_blocked_by_complaint' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER customer_contract_events_supplier_termination_complaint
  BEFORE INSERT ON public.customer_contract_events
  FOR EACH ROW WHEN (NEW.event_type = 'supplier_termination_withdrawal'
    OR (NEW.event_type IN ('termination_notice_received', 'terminated', 'cancelled')
        AND NEW.metadata->>'termination_initiator' = 'supplier'))
  EXECUTE FUNCTION public.gridex_guard_supplier_termination_complaint_v1();

REVOKE ALL ON FUNCTION public.gridex_supplier_termination_blockers_v1(uuid, uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_supplier_termination_blockers_v1(uuid, uuid, uuid) TO service_role;
REVOKE ALL ON FUNCTION public.gridex_record_supplier_termination_assessment_v1(uuid, uuid, uuid, uuid[], text, text, text, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_record_supplier_termination_assessment_v1(uuid, uuid, uuid, uuid[], text, text, text, uuid) TO service_role;
REVOKE ALL ON FUNCTION public.gridex_guard_supplier_termination_complaint_v1() FROM PUBLIC, anon, authenticated;

COMMIT;
