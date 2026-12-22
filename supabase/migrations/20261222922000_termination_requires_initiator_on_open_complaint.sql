-- N35, second step: ellagen (1997:857) 9 kap. 23 c § / elmarknadslagen (2026:1281) 12 kap. 25 §.
-- 20261222921000 refuses a termination that is marked as the supplier's. Now a concluded contract
-- is also not ended while a complaint or dispute is open when nobody has said who terminates.
--
-- Never stopped: everything that shows that the customer ends the contract or that the supply has
-- already ended. That is the marked initiator customer, a reason of the customer (switch, move-out,
-- stop of supply, withdrawal, own request), the supply end received from the grid owner
-- (supply_end, supplier_switch, move_out) and a notice received from the customer earlier.
-- Every writer of terminated/cancelled:
--   gridex_end_customer_supply_v1                   supplier_switch / move_out        passes
--   gridex_supply_end_followup_v1                   supply_end                        passes
--   gridex_register_customer_lifecycle_decision_v1  contract: withdrawal / cancelled  passes
--                                                   customer: marked here as the customer's
--                                                   rejected (the company's decision) checked
--   gridex_close_customer_lifecycle_v1              move_out passes; terminate checked, _v2 marks it
--   gridex_archive_customer_v1                      the company's own action          checked
--   the customer card (contract form and events)    marked or checked
-- Unsigned drafts are not contracts and are never checked. Forward-only; changes no existing data.
BEGIN;
SET LOCAL lock_timeout = '10s';
SET LOCAL statement_timeout = '120s';

CREATE OR REPLACE FUNCTION public.gridex_guard_supplier_termination_complaint_v1()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  v_contract record;
  v_notice record;
  v_supplier boolean;
  v_customer_reasons constant text[] := ARRAY['switch_supplier', 'supplier_switch', 'stop_supply', 'supply_end', 'move_out',
    'customer_withdrawal', 'customer_request', 'withdrawal', 'cancelled_by_customer'];
  -- The customer card's "terminate" writes the reason move_out for every contract; it says nothing.
  v_reason_known boolean := NEW.metadata->>'mode' IS DISTINCT FROM 'terminate';
BEGIN
  IF NEW.metadata->>'termination_initiator' IS NULL AND NEW.event_type IN ('terminated', 'cancelled')
     AND coalesce(current_setting('gridex.termination_initiator', true), '') IN ('customer', 'supplier') THEN
    NEW.metadata := coalesce(NEW.metadata, '{}'::jsonb)
      || jsonb_strip_nulls(jsonb_build_object('termination_initiator', current_setting('gridex.termination_initiator', true),
           'supplier_termination_ground', nullif(current_setting('gridex.supplier_termination_ground', true), '')));
  END IF;
  IF NEW.event_type <> 'supplier_termination_withdrawal' AND NEW.metadata->>'termination_initiator' = 'customer' THEN
    RETURN NEW;
  END IF;
  -- "Vem avslutar avtalet" (20261223810000): the customer or a switch ends it, or the supplier's registered
  -- termination, which this guard tested when it was given, now takes effect.
  IF NEW.event_type = 'terminated' AND (NEW.metadata->>'ended_by' IN ('customer', 'switch')
     OR (NEW.metadata->>'ended_by' = 'supplier' AND EXISTS (
           SELECT 1 FROM public.customer_contract_events e
            WHERE e.company_id = NEW.company_id AND e.customer_contract_id = NEW.customer_contract_id
              AND e.event_type = 'supplier_termination_withdrawal'))) THEN
    RETURN NEW;
  END IF;
  v_supplier := NEW.event_type = 'supplier_termination_withdrawal'
    OR coalesce(NEW.metadata->>'termination_initiator' = 'supplier', false);

  IF NOT v_supplier THEN
    -- "Uppsägning mottagen" without a marked initiator is received from the customer.
    IF NEW.event_type = 'termination_notice_received' THEN RETURN NEW; END IF;
    IF v_reason_known AND (coalesce(NEW.metadata->>'termination_reason', '') = ANY (v_customer_reasons)
                           OR coalesce(NEW.metadata->>'reason_code', '') = ANY (v_customer_reasons)) THEN
      RETURN NEW;
    END IF;
    SELECT c.signed_at, c.locked_at, c.actual_start_date, c.termination_reason, c.termination_notice_date INTO v_contract
      FROM public.customer_contracts c
     WHERE c.company_id = NEW.company_id AND c.customer_id = NEW.customer_id AND c.id = NEW.customer_contract_id;
    IF NOT FOUND OR (v_contract.signed_at IS NULL AND v_contract.locked_at IS NULL AND v_contract.actual_start_date IS NULL) THEN
      RETURN NEW;
    END IF;
    IF v_reason_known AND coalesce(v_contract.termination_reason, '') = ANY (v_customer_reasons) THEN RETURN NEW; END IF;
    SELECT e.metadata->>'termination_initiator' AS initiator INTO v_notice
      FROM public.customer_contract_events e
     WHERE e.company_id = NEW.company_id AND e.customer_contract_id = NEW.customer_contract_id
       AND e.event_type = 'termination_notice_received'
     ORDER BY e.created_at DESC LIMIT 1;
    IF FOUND THEN
      IF v_notice.initiator IS DISTINCT FROM 'supplier' THEN RETURN NEW; END IF;
    ELSIF v_contract.termination_notice_date IS NOT NULL
      -- The writer has already filled an empty date with its own; only an earlier date is a notice.
      AND (nullif(NEW.metadata->>'termination_notice_date', '') IS NULL
           OR (v_contract.termination_notice_date::timestamptz AT TIME ZONE 'Europe/Stockholm')::date
              <> ((NEW.metadata->>'termination_notice_date')::timestamptz AT TIME ZONE 'Europe/Stockholm')::date) THEN
      RETURN NEW;
    END IF;
  END IF;

  IF EXISTS (SELECT 1 FROM public.gridex_supplier_termination_blockers_v1(NEW.company_id, NEW.customer_id, NEW.customer_contract_id)) THEN
    IF v_supplier THEN
      RAISE EXCEPTION 'supplier_termination_blocked_by_complaint' USING ERRCODE = '23514';
    END IF;
    RAISE EXCEPTION 'supplier_termination_initiator_required' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.gridex_guard_supplier_termination_complaint_v1() FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE TRIGGER customer_contract_events_supplier_termination_complaint
  BEFORE INSERT ON public.customer_contract_events
  FOR EACH ROW WHEN (NEW.event_type IN ('supplier_termination_withdrawal', 'termination_notice_received', 'terminated', 'cancelled'))
  EXECUTE FUNCTION public.gridex_guard_supplier_termination_complaint_v1();

-- The customer card's "terminate": the same atomic close, with a stated initiator.
CREATE FUNCTION public.gridex_close_customer_lifecycle_v2(
  p_company_id uuid, p_customer_id uuid, p_actor_user_id uuid, p_mode text, p_move_out_date date, p_reason text, p_note text,
  p_create_follow_up_task boolean, p_termination_initiator text, p_supplier_termination_ground text DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  v_result jsonb;
BEGIN
  IF p_mode = 'terminate' AND coalesce(p_termination_initiator, '') NOT IN ('customer', 'supplier') THEN
    RAISE EXCEPTION 'supplier_termination_initiator_required' USING ERRCODE = '22023';
  END IF;
  -- A move-out is always the customer's.
  PERFORM set_config('gridex.termination_initiator', CASE p_mode WHEN 'terminate' THEN p_termination_initiator ELSE 'customer' END, true);
  PERFORM set_config('gridex.supplier_termination_ground',
    CASE WHEN p_mode = 'terminate' AND p_termination_initiator = 'supplier' THEN left(btrim(coalesce(p_supplier_termination_ground, '')), 2000) ELSE '' END, true);
  v_result := public.gridex_close_customer_lifecycle_v1(p_company_id, p_customer_id, p_actor_user_id, p_mode, p_move_out_date, p_reason, p_note, p_create_follow_up_task);
  PERFORM set_config('gridex.termination_initiator', '', true);
  PERFORM set_config('gridex.supplier_termination_ground', '', true);
  RETURN v_result;
END $$;
REVOKE ALL ON FUNCTION public.gridex_close_customer_lifecycle_v2(uuid, uuid, uuid, text, date, text, text, boolean, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_close_customer_lifecycle_v2(uuid, uuid, uuid, text, date, text, text, boolean, text, text) TO service_role;

-- A withdrawal or cancellation for the whole customer ends the contracts through the archive, which
-- does not say whose decision it is. It is the customer's and must never be stopped.
DO $migration$
DECLARE
  v_before record;
  v_after record;
  v_body text;
  v_definition text;
  v_old constant text := $old$    v_result := public.gridex_archive_customer_v1(p_company_id, p_customer_id, p_actor_user_id, v_reason);
$old$;
  v_new constant text := $new$    perform set_config('gridex.termination_initiator',
      case when p_decision_type in ('withdrawal', 'cancelled') then 'customer' else '' end, true);
    v_result := public.gridex_archive_customer_v1(p_company_id, p_customer_id, p_actor_user_id, v_reason);
    perform set_config('gridex.termination_initiator', '', true);
$new$;
BEGIN
  SELECT p.*, to_jsonb(p) - 'prosrc' AS metadata INTO STRICT v_before FROM pg_catalog.pg_proc p
   WHERE p.oid = 'public.gridex_register_customer_lifecycle_decision_v1(uuid,uuid,uuid,text,text,uuid,timestamptz,text)'::regprocedure;
  IF NOT v_before.prosecdef OR length(v_before.prosrc) - length(replace(v_before.prosrc, v_old, '')) <> length(v_old) THEN
    RAISE EXCEPTION 'lifecycle_decision_initiator_predecessor_mismatch';
  END IF;
  v_body := replace(v_before.prosrc, v_old, v_new);
  v_definition := pg_catalog.pg_get_functiondef(v_before.oid);
  IF length(v_definition) - length(replace(v_definition, v_before.prosrc, '')) <> length(v_before.prosrc) THEN
    RAISE EXCEPTION 'lifecycle_decision_initiator_source_binding_failed';
  END IF;
  EXECUTE replace(v_definition, v_before.prosrc, v_body);
  SELECT p.*, to_jsonb(p) - 'prosrc' AS metadata INTO STRICT v_after FROM pg_catalog.pg_proc p WHERE p.oid = v_before.oid;
  IF v_after.metadata IS DISTINCT FROM v_before.metadata OR v_after.prosrc IS DISTINCT FROM v_body THEN
    RAISE EXCEPTION 'lifecycle_decision_initiator_function_changed';
  END IF;
END
$migration$;

COMMIT;
