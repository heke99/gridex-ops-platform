-- En avbruten återbetalning kan öppnas igen. Utan det gick beloppet inte att betala ut när fakturan redan var betald,
-- eftersom ett avbrott annars gäller tills en ny betalning registreras (20261224999500).
-- Beloppet räknas om vid öppningen: det som har dragits av eller betalats ut sedan avbrottet tas inte med, och finns inget kvar nekas öppningen.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '120s';
SET LOCAL check_function_bodies = on;

COMMENT ON COLUMN public.customer_refunds.payment_after_cancel_at IS 'När avbrottet slutade hindra en ny prövning: en betalning registrerades, eller en annan återbetalning av samma pengar öppnades igen.';

-- Betalda fakturor som bara avser det ångrade avtalet, när kunden inte ska betala för någon el. NULL när det inte finns några.
CREATE FUNCTION gridex_billing_source.withdrawn_settled_invoices_v1(p_company_id uuid, p_contract_id uuid) RETURNS uuid[]
LANGUAGE sql STABLE SET search_path = pg_catalog AS $f$
  SELECT array_agg(x.id ORDER BY x.id) FROM public.customer_cases w
    JOIN public.customer_invoices x ON x.company_id=w.company_id AND x.customer_id=w.customer_id AND x.amount_inc_vat>0
    LEFT JOIN public.customer_withdrawal_settlements s ON s.company_id=w.company_id AND s.contract_id=p_contract_id
   WHERE w.id=gridex_billing_source.withdrawal_case_of_contract_v1(p_company_id,p_contract_id) AND w.metadata->'withdrawalDecision'->>'decision'='valid'
     AND (s.status IS NOT DISTINCT FROM 'none' OR (s.status IS NULL AND NOT gridex_billing_source.withdrawn_contract_supplied_v1(p_company_id,p_contract_id)))
     AND gridex_billing_source.invoice_is_settled_v1(x)
     AND (SELECT array_agg(k.contract_id) FROM gridex_invoice_groups.credit_invoice_contracts_v1(p_company_id,x.id) k)=ARRAY[p_contract_id]
$f$;

-- Det kunden ska ha tillbaka för fakturorna, minus det som redan är återbetalt eller på väg.
-- p_cancelled: ett avbrutet belopp räknas som hanterat. p_whole: även återbetalningar av hela fakturor dras av, inte bara av kreditnotor.
CREATE FUNCTION gridex_billing_source.withdrawn_refund_owed_v1(p_company_id uuid, p_contract_id uuid, p_invoices uuid[], p_cancelled boolean, p_whole boolean) RETURNS numeric
LANGUAGE sql STABLE SET search_path = pg_catalog AS $f$
  SELECT coalesce((SELECT sum(round(x.amount_inc_vat,2)) FROM public.customer_invoices x WHERE x.company_id=p_company_id AND x.id=ANY(p_invoices)),0)
    -- Kredit på fakturorna som redan har dragits av, på vilken faktura som helst (beloppen är negativa).
    +coalesce((SELECT sum(a.amount_inc_vat) FROM gridex_invoice_groups.single_credit_allocations a WHERE a.company_id=p_company_id AND a.original_invoice_id=ANY(p_invoices) AND a.released_at IS NULL),0)
    -- Manuella rader som inte faller med avtalet: ersättning till kunden, och rader från ett annat avtal. En ersättning är negativ.
    -coalesce((SELECT sum(round(m.amount_ex_vat*(1+m.vat_rate),2)) FROM public.customer_invoices x JOIN public.invoice_export_items e ON e.company_id=x.company_id AND e.id=x.invoice_export_item_id
        JOIN gridex_invoice_groups.manual_invoice_lines m ON m.company_id=e.company_id AND m.applied_pricing_run_id=e.pricing_run_id AND m.status='applied'
        WHERE x.company_id=p_company_id AND x.id=ANY(p_invoices) AND (m.kind='compensation' OR m.customer_contract_id<>p_contract_id)),0)
    -coalesce((SELECT sum(f.amount_inc_vat) FROM public.customer_refunds f LEFT JOIN gridex_invoice_groups.single_credit_notes n ON n.company_id=f.company_id AND n.id=f.source_id
        WHERE f.company_id=p_company_id AND f.source_type IN ('credit_note','withdrawal') AND (f.status<>'cancelled' OR (p_cancelled AND f.payment_after_cancel_at IS NULL))
          AND CASE WHEN n.id IS NOT NULL THEN n.original_invoice_id=ANY(p_invoices) ELSE p_whole AND f.invoice_ids && p_invoices END),0)
$f$;

CREATE OR REPLACE FUNCTION gridex_billing_source.settle_withdrawn_refund_v1(p_company_id uuid, p_contract_id uuid, p_actor_user_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $f$
DECLARE w public.customer_cases%rowtype; v_due date; v_ids uuid[]; v_new uuid[]; v_owed numeric; v_source uuid; r jsonb;
BEGIN
  SELECT * INTO w FROM public.customer_cases WHERE id=gridex_billing_source.withdrawal_case_of_contract_v1(p_company_id,p_contract_id);
  IF w.id IS NULL THEN RETURN NULL; END IF;
  -- Samma lås och ordning som avdragen och återbetalningen tar.
  PERFORM 1 FROM gridex_invoice_groups.single_credit_notes n WHERE n.company_id=p_company_id AND n.original_invoice_id IN (
    SELECT x.id FROM public.customer_invoices x WHERE x.company_id=p_company_id AND x.customer_id=w.customer_id) ORDER BY n.id FOR UPDATE;
  PERFORM pg_advisory_xact_lock(hashtextextended('withdrawn_refund:'||p_company_id||':'||p_contract_id,0));

  v_ids:=gridex_billing_source.withdrawn_settled_invoices_v1(p_company_id,p_contract_id);
  IF v_ids IS NULL THEN RETURN NULL; END IF;
  v_owed:=gridex_billing_source.withdrawn_refund_owed_v1(p_company_id,p_contract_id,v_ids,true,true);
  IF v_owed<=0 THEN RETURN NULL; END IF;

  SELECT array_agg(x.id ORDER BY x.id) INTO v_new FROM unnest(v_ids) x(id) WHERE NOT EXISTS (SELECT FROM public.customer_refunds f WHERE f.company_id=p_company_id AND f.source_type='withdrawal'
    AND (f.status<>'cancelled' OR f.payment_after_cancel_at IS NULL) AND x.id=ANY(f.invoice_ids));
  -- Första återbetalningen har avtalet som källa, senare den faktura som tillkommit. Annars en egen nyckel.
  SELECT c.id INTO v_source FROM unnest(p_contract_id||coalesce(v_new,'{}')) WITH ORDINALITY c(id,n)
    WHERE NOT EXISTS (SELECT FROM public.customer_refunds f WHERE f.company_id=p_company_id AND f.source_type='withdrawal' AND f.source_id=c.id) ORDER BY c.n LIMIT 1;
  v_due:=(coalesce(w.withdrawal_requested_at,w.created_at) AT TIME ZONE 'Europe/Stockholm')::date+14;
  r:=gridex_invoice_groups.request_customer_refund_v1(p_company_id,w.customer_id,p_contract_id,'withdrawal',coalesce(v_source,gen_random_uuid()),v_owed,
    'Kunden har ångrat avtalet. Det kunden har betalat ska betalas tillbaka senast '||v_due||'.',v_due,
    coalesce(p_actor_user_id,(w.metadata->'withdrawalDecision'->>'decidedBy')::uuid),coalesce(v_new,v_ids));
  RETURN r||jsonb_build_object('dueOn',v_due);
END $f$;

CREATE FUNCTION public.gridex_reopen_customer_refund_v1(p_company_id uuid, p_customer_id uuid, p_refund_id uuid, p_actor_user_id uuid, p_note text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp SET lock_timeout = '5s' AS $f$
DECLARE
  refund public.customer_refunds%ROWTYPE;
  v_note text := nullif(btrim(p_note), '');
  v_for_note boolean;
  v_amount numeric;
  v_invoices uuid[];
  v_task uuid;
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' OR p_company_id IS NULL OR p_actor_user_id IS NULL
    OR NOT coalesce(public.gridex_actor_has_company_permission(p_actor_user_id, p_company_id, 'billing_adjustment.full_credit_decide'), false) THEN
    RAISE EXCEPTION 'customer_refund_forbidden' USING ERRCODE = '42501';
  END IF;
  IF v_note IS NULL OR char_length(v_note) > 1000 THEN
    RAISE EXCEPTION 'customer_refund_input_invalid' USING ERRCODE = '22023';
  END IF;
  -- Samma lås och ordning som avdragen och nya återbetalningar tar, så att pengarna inte går två vägar.
  PERFORM 1 FROM gridex_invoice_groups.single_credit_notes n WHERE n.company_id = p_company_id AND n.original_invoice_id IN (
    SELECT i.id FROM public.customer_invoices i WHERE (i.company_id, i.customer_id) = (p_company_id, p_customer_id)) ORDER BY n.id FOR UPDATE;
  PERFORM pg_advisory_xact_lock(hashtextextended('withdrawn_refund:' || p_company_id || ':' || r.contract_id, 0)) FROM public.customer_refunds r
    WHERE (r.company_id, r.customer_id, r.id) = (p_company_id, p_customer_id, p_refund_id) AND r.contract_id IS NOT NULL;
  SELECT * INTO refund FROM public.customer_refunds r WHERE (r.company_id, r.customer_id, r.id) = (p_company_id, p_customer_id, p_refund_id) FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'customer_refund_source_missing' USING ERRCODE = 'P0002';
  END IF;
  IF refund.status = 'open' THEN
    RETURN jsonb_build_object('refundId', refund.id, 'status', 'open', 'amountIncVat', refund.amount_inc_vat::text, 'existing', true);
  ELSIF refund.status <> 'cancelled' THEN
    RAISE EXCEPTION 'customer_refund_state_changed' USING ERRCODE = '40001';
  END IF;
  IF EXISTS (SELECT FROM public.customer_refunds r WHERE (r.company_id, r.source_type, r.source_id, r.status) = (refund.company_id, refund.source_type, refund.source_id, 'open')) THEN
    RAISE EXCEPTION 'customer_refund_already_open' USING ERRCODE = '23505';
  END IF;

  v_for_note := EXISTS (SELECT FROM gridex_invoice_groups.single_credit_notes n WHERE (n.company_id, n.id) = (refund.company_id, refund.source_id));
  IF v_for_note THEN
    SELECT array_agg(n.original_invoice_id) INTO v_invoices FROM gridex_invoice_groups.single_credit_notes n
      WHERE (n.company_id, n.id) = (refund.company_id, refund.source_id) AND n.original_invoice_id = ANY (gridex_billing_source.withdrawn_settled_invoices_v1(refund.company_id, refund.contract_id));
    IF v_invoices IS NULL THEN
      v_amount := gridex_invoice_groups.credit_note_left_v1(refund.company_id, refund.source_id);
    ELSE
      -- Avtalet är ångrat och hela fakturan betalas tillbaka. Kreditnotans belopp kan ha räknats bort där, eftersom det betalades ut för sig.
      SELECT least(-n.amount_inc_vat
          + coalesce((SELECT sum(a.amount_inc_vat) FROM gridex_invoice_groups.single_credit_allocations a WHERE (a.company_id, a.credit_note_id) = (n.company_id, n.id) AND a.released_at IS NULL), 0)
          - coalesce((SELECT sum(r.amount_inc_vat) FROM public.customer_refunds r WHERE (r.company_id, r.source_id) = (n.company_id, n.id) AND r.status <> 'cancelled'), 0),
          gridex_billing_source.withdrawn_refund_owed_v1(refund.company_id, refund.contract_id, gridex_billing_source.withdrawn_settled_invoices_v1(refund.company_id, refund.contract_id), false, true))
        INTO v_amount FROM gridex_invoice_groups.single_credit_notes n WHERE (n.company_id, n.id) = (refund.company_id, refund.source_id);
    END IF;
  ELSIF refund.source_type = 'manual_invoice_line' THEN
    SELECT round(-m.amount_ex_vat * (1 + m.vat_rate), 2) INTO v_amount FROM gridex_invoice_groups.manual_invoice_lines m
      WHERE (m.company_id, m.id, m.status) = (refund.company_id, refund.source_id, 'refunded')
        AND NOT EXISTS (SELECT FROM public.customer_refunds r WHERE (r.company_id, r.source_type, r.source_id) = (refund.company_id, refund.source_type, refund.source_id) AND r.status <> 'cancelled');
  ELSE
    -- Aldrig mer än det som återstår för avtalet, och bara för de fakturor som återbetalningen gäller.
    SELECT array_agg(x.id) INTO v_invoices FROM unnest(gridex_billing_source.withdrawn_settled_invoices_v1(refund.company_id, refund.contract_id)) x(id) WHERE x.id = ANY (refund.invoice_ids);
    v_amount := least(gridex_billing_source.withdrawn_refund_owed_v1(refund.company_id, refund.contract_id, v_invoices, false, false),
      gridex_billing_source.withdrawn_refund_owed_v1(refund.company_id, refund.contract_id, gridex_billing_source.withdrawn_settled_invoices_v1(refund.company_id, refund.contract_id), false, true));
  END IF;
  IF v_amount IS NULL OR v_amount <= 0 THEN
    RAISE EXCEPTION 'customer_refund_nothing_left' USING ERRCODE = '23514';
  END IF;

  UPDATE public.customer_refunds r SET status = 'open', amount_inc_vat = v_amount, decided_by = NULL, decided_by_label = NULL, decided_at = NULL, decision_note = NULL, payment_after_cancel_at = NULL
    WHERE r.id = refund.id;
  -- Andra avbrutna återbetalningar av samma pengar ingår nu i den här. De ska inte längre räknas som hanterade för sig.
  UPDATE public.customer_refunds r SET payment_after_cancel_at = clock_timestamp()
    WHERE (r.company_id, r.customer_id, r.status) = (refund.company_id, refund.customer_id, 'cancelled') AND r.id <> refund.id AND r.payment_after_cancel_at IS NULL AND r.source_type <> 'manual_invoice_line'
      AND (r.source_id = refund.source_id OR (NOT v_for_note AND CASE WHEN EXISTS (SELECT FROM gridex_invoice_groups.single_credit_notes n WHERE (n.company_id, n.id) = (r.company_id, r.source_id))
        THEN EXISTS (SELECT FROM gridex_invoice_groups.single_credit_notes n WHERE (n.company_id, n.id) = (r.company_id, r.source_id) AND n.original_invoice_id = ANY (refund.invoice_ids))
        ELSE cardinality(r.invoice_ids) > 0 AND r.invoice_ids <@ refund.invoice_ids END));

  UPDATE public.customer_operation_tasks t SET status = 'open', resolved_at = NULL, updated_at = now(), updated_by = p_actor_user_id,
      title = 'Betala tillbaka ' || replace(v_amount::numeric(14,2)::text, '.', ',') || ' kr till kunden',
      metadata = coalesce(t.metadata, '{}') || jsonb_build_object('amountIncVat', v_amount::numeric(14,2)::text)
    WHERE t.id = refund.task_id AND t.company_id = refund.company_id;
  IF NOT FOUND THEN
    INSERT INTO public.customer_operation_tasks (company_id, customer_id, task_type, status, priority, title, description, metadata, created_by, updated_by)
    VALUES (refund.company_id, refund.customer_id, 'customer_refund', 'open', 'high', 'Betala tillbaka ' || replace(v_amount::numeric(14,2)::text, '.', ',') || ' kr till kunden',
      refund.reason || E'\n\nBetala ut beloppet och registrera det på kundkortet under Återbetalningar.',
      jsonb_strip_nulls(jsonb_build_object('refundId', refund.id, 'sourceType', refund.source_type, 'sourceId', refund.source_id, 'amountIncVat', v_amount::numeric(14,2)::text, 'contractId', refund.contract_id)),
      p_actor_user_id, p_actor_user_id) RETURNING id INTO v_task;
    UPDATE public.customer_refunds r SET task_id = v_task WHERE r.id = refund.id;
  END IF;
  INSERT INTO public.audit_logs (company_id, actor_user_id, actor_type, entity_type, entity_id, action, old_values, new_values, metadata)
  VALUES (refund.company_id, p_actor_user_id, 'user', 'customer_refund', refund.id::text, 'customer_refund.reopened',
    jsonb_build_object('status', 'cancelled', 'amount_inc_vat', refund.amount_inc_vat, 'decided_by', refund.decided_by, 'decided_at', refund.decided_at, 'note', refund.decision_note),
    jsonb_build_object('status', 'open', 'amount_inc_vat', v_amount), jsonb_build_object('customer_id', refund.customer_id, 'note', v_note));
  RETURN jsonb_build_object('refundId', refund.id, 'status', 'open', 'amountIncVat', v_amount::numeric(14,2)::text, 'existing', false);
END
$f$;

REVOKE ALL ON FUNCTION gridex_billing_source.withdrawn_settled_invoices_v1(uuid,uuid), gridex_billing_source.withdrawn_refund_owed_v1(uuid,uuid,uuid[],boolean,boolean)
  FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.gridex_reopen_customer_refund_v1(uuid,uuid,uuid,uuid,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_reopen_customer_refund_v1(uuid,uuid,uuid,uuid,text) TO service_role;
COMMIT;
