-- Registrering av en utbetald återbetalning kräver utbetalningsdagen och beloppet (20261224995100 sparade bara när den registrerades).
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL check_function_bodies = on;

ALTER TABLE public.customer_refunds ADD COLUMN paid_on date,
  ADD CONSTRAINT customer_refunds_paid_on CHECK ((status = 'paid') = (paid_on IS NOT NULL));

DROP FUNCTION public.gridex_decide_customer_refund_v1(uuid,uuid,uuid,uuid,text,text);

-- Personalen registrerar utbetalningen, eller avbryter den med skäl. Stänger uppgiften. En utbetalning kräver dagen i banken och
-- hela det beslutade beloppet: ett annat belopp nekas, så att registret aldrig säger mer eller mindre än det som betalades.
CREATE FUNCTION public.gridex_decide_customer_refund_v2(p_company_id uuid, p_customer_id uuid, p_refund_id uuid, p_actor_user_id uuid, p_decision text, p_note text,
  p_paid_on date, p_paid_amount numeric) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp SET lock_timeout = '5s' AS $f$
DECLARE
  refund public.customer_refunds%ROWTYPE;
  v_label text;
  v_note text := nullif(btrim(p_note), '');
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' OR p_company_id IS NULL OR p_actor_user_id IS NULL
    OR NOT coalesce(public.gridex_actor_has_company_permission(p_actor_user_id, p_company_id, 'billing_adjustment.full_credit_decide'), false) THEN
    RAISE EXCEPTION 'customer_refund_forbidden' USING ERRCODE = '42501';
  END IF;
  IF p_decision IS NULL OR p_decision NOT IN ('paid', 'cancelled') OR v_note IS NULL OR char_length(v_note) > 1000
    OR (p_decision = 'paid') IS DISTINCT FROM (p_paid_on IS NOT NULL) OR (p_decision = 'paid') IS DISTINCT FROM (p_paid_amount IS NOT NULL) THEN
    RAISE EXCEPTION 'customer_refund_input_invalid' USING ERRCODE = '22023';
  END IF;
  IF p_paid_on > (now() AT TIME ZONE 'Europe/Stockholm')::date THEN
    RAISE EXCEPTION 'customer_refund_paid_on_in_future' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO refund FROM public.customer_refunds r WHERE (r.company_id, r.customer_id, r.id) = (p_company_id, p_customer_id, p_refund_id) FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'customer_refund_source_missing' USING ERRCODE = 'P0002';
  END IF;
  IF p_paid_amount <> refund.amount_inc_vat THEN
    RAISE EXCEPTION 'customer_refund_amount_mismatch' USING ERRCODE = '22023';
  END IF;
  IF refund.status <> 'open' THEN
    IF refund.status = p_decision AND refund.paid_on IS NOT DISTINCT FROM p_paid_on THEN
      RETURN jsonb_build_object('refundId', refund.id, 'status', refund.status, 'existing', true);
    END IF;
    RAISE EXCEPTION 'customer_refund_state_changed' USING ERRCODE = '40001';
  END IF;
  SELECT left(coalesce(nullif(btrim(u.full_name), ''), nullif(btrim(u.email), ''), p_actor_user_id::text), 320) INTO v_label
    FROM (SELECT) x LEFT JOIN public.user_profiles u ON u.id = p_actor_user_id;
  UPDATE public.customer_refunds r SET status = p_decision, decided_by = p_actor_user_id, decided_by_label = v_label, decided_at = clock_timestamp(), decision_note = v_note,
    paid_on = p_paid_on WHERE r.id = refund.id;
  UPDATE public.customer_operation_tasks t SET status = CASE WHEN p_decision = 'paid' THEN 'done' ELSE 'cancelled' END, resolved_at = now(), updated_at = now(), updated_by = p_actor_user_id
    WHERE t.id = refund.task_id AND t.company_id = p_company_id;
  INSERT INTO public.audit_logs (company_id, actor_user_id, actor_type, entity_type, entity_id, action, old_values, new_values, metadata)
  VALUES (p_company_id, p_actor_user_id, 'user', 'customer_refund', refund.id::text, 'customer_refund.' || p_decision, jsonb_build_object('status', 'open'),
    jsonb_build_object('status', p_decision, 'paid_on', p_paid_on), jsonb_build_object('customer_id', p_customer_id, 'amount_inc_vat', refund.amount_inc_vat, 'note', v_note));
  RETURN jsonb_build_object('refundId', refund.id, 'status', p_decision, 'existing', false);
END
$f$;

REVOKE ALL ON FUNCTION public.gridex_decide_customer_refund_v2(uuid,uuid,uuid,uuid,text,text,date,numeric) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_decide_customer_refund_v2(uuid,uuid,uuid,uuid,text,text,date,numeric) TO service_role;

COMMIT;
