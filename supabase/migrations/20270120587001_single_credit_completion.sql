-- r4456: 18.7, BILLNEG01.04
BEGIN;
SET LOCAL check_function_bodies = on;
SET LOCAL lock_timeout = '5s';

-- Keep the existing private constraint, issuer, authorisation and grants.
DO $apply$
DECLARE
  target regprocedure := 'public.gridex_issue_single_invoice_credit_v1(uuid,uuid,uuid,text,text,jsonb)'::regprocedure;
  before_hash constant text := '28b4f62e55d3f9eae83b6a7c48bdc845e626a02543ca84638eb1044be20560a2';
  after_hash constant text := '5307e20e5d01c336cc800a1e60abea94c45b5ab92d592032d912dc8abcd8dbaa';
  anchor constant text := '  RETURN gridex_invoice_groups.single_credit_receipt_v1(note, false);';
  addition constant text := $add$  -- Check the note only when all lines are complete. A deferred callback at
  -- commit runs outside the issuer, whose private tables are not API grants.
  SET CONSTRAINTS gridex_invoice_groups.single_credit_notes_total_guard IMMEDIATE;
  SET CONSTRAINTS gridex_invoice_groups.single_credit_notes_total_guard DEFERRED;
$add$;
  body text;
BEGIN
  SELECT prosrc INTO STRICT body FROM pg_catalog.pg_proc WHERE oid=target;
  IF encode(sha256(convert_to(body,'UTF8')),'hex') <> before_hash THEN
    RAISE EXCEPTION 'single_credit_issuer_predecessor_changed';
  END IF;
  EXECUTE replace(pg_get_functiondef(target),anchor,addition||anchor);
  SELECT prosrc INTO STRICT body FROM pg_catalog.pg_proc WHERE oid=target;
  IF encode(sha256(convert_to(body,'UTF8')),'hex') <> after_hash THEN
    RAISE EXCEPTION 'single_credit_issuer_install_failed';
  END IF;
END $apply$;

DO $apply$
DECLARE
  target regprocedure := 'public.gridex_decide_billing_underlay_correction_v1(uuid,uuid,uuid,text,text,text)'::regprocedure;
  before_hash constant text := 'e69109f215702278fe3f3de5309c0c81c1ef1d47db972b78b8e3da91ace7b413';
  after_hash constant text := '5c92fe1848104dd2c1474592e7926d7871870dfbf6ab60bab4e51e06d6f8ac41';
  anchor constant text := $anchor$  IF p_decision='invoice_stands' THEN PERFORM gridex_billing_source.replace_underlay_v1(p_company_id,n.id,$anchor$;
  addition constant text := $add$  -- Settling one month can replace another row already in this cursor.
  PERFORM 1 FROM public.billing_underlays b WHERE b.company_id=p_company_id AND b.id=n.id
    AND b.status='failed' AND b.billing_block_reason='billing_underlay_awaiting_month'
    AND b.metadata#>'{billing_replacement,reviewUnderlayIds}' @> to_jsonb(u.id) FOR UPDATE;
  IF NOT FOUND THEN CONTINUE; END IF;
$add$;
  body text;
BEGIN
  SELECT prosrc INTO STRICT body FROM pg_catalog.pg_proc WHERE oid=target;
  IF encode(sha256(convert_to(body,'UTF8')),'hex') <> before_hash THEN
    RAISE EXCEPTION 'correction_decision_predecessor_changed';
  END IF;
  EXECUTE replace(pg_get_functiondef(target),anchor,addition||anchor);
  SELECT prosrc INTO STRICT body FROM pg_catalog.pg_proc WHERE oid=target;
  IF encode(sha256(convert_to(body,'UTF8')),'hex') <> after_hash THEN
    RAISE EXCEPTION 'correction_decision_install_failed';
  END IF;
END $apply$;

-- Only the fact of a matching metering correction may reach the customer.
-- Never return a credit note's reason, staff comments or source message.
CREATE FUNCTION public.gridex_invoice_has_metering_credit_v1(p_company_id uuid, p_customer_id uuid, p_invoice_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $fn$
  SELECT current_setting('role', true) = 'service_role' AND EXISTS (
    SELECT 1 FROM public.customer_invoices i
    JOIN gridex_invoice_groups.single_credit_notes n ON n.company_id=i.company_id AND n.original_invoice_id=i.id
      AND n.original_invoice_number=i.invoice_number AND n.mode='full' AND n.amount_inc_vat=-i.amount_inc_vat
    JOIN gridex_billing_source.correction_decisions d ON d.company_id=i.company_id
      AND d.underlay_id=i.billing_underlay_id AND d.decision='credited'
    JOIN public.audit_logs a ON a.company_id=d.company_id AND a.actor_user_id=d.actor_user_id
      AND a.entity_type='billing_underlay' AND a.entity_id=d.underlay_id::text
      AND a.action='billing_underlay_correction.credited' AND a.new_values->>'creditReference'=n.credit_number
      AND a.metadata->>'taskId'=d.task_id::text
    JOIN gridex_billing_source.correction_journal j ON j.company_id=d.company_id AND j.underlay_id=d.underlay_id
    JOIN public.ediel_messages m ON m.company_id=j.company_id AND m.id=j.new_source_message_id
      AND m.direction='inbound' AND m.message_family='UTILTS' AND m.message_code='E66'
    WHERE i.company_id=p_company_id AND i.customer_id=p_customer_id AND i.id=p_invoice_id AND i.status='credited'
  )
$fn$;
REVOKE ALL ON FUNCTION public.gridex_invoice_has_metering_credit_v1(uuid,uuid,uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_invoice_has_metering_credit_v1(uuid,uuid,uuid) TO service_role;
COMMIT;
