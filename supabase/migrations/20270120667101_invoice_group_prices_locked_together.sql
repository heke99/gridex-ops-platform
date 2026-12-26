-- r4456, 25.28b: samlingsfakturans priser räknas och låses av beredningen, och ett makulerat utkast går att räkna om helt.
--
-- * Alla priser i gruppen låses i samma transaktion. Stoppas en anläggning låses ingen.
-- * En engångsavgift tas ut en gång per avtal. Har en annan beräkning hunnit ta ut den låses inget, och nästa körning räknar utan den.
-- * När ett utkast med en låst fakturaavgift makuleras släpps också engångsavgifterna i de priser som släpps. De blev aldrig fakturerade,
--   och utan detta skulle de försvinna vid omräkningen.
-- * Ett sådant utkast kan makuleras även när det är avbrutet. Annars gick månaden aldrig att släppa.
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE FUNCTION public.gridex_lock_invoice_group_pricing_v1(p_company_id uuid, p_customer_id uuid, p_billing_month text, p_actor_user_id uuid, p_pricing_run_ids uuid[]) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog AS $$
DECLARE run uuid; runs uuid[]; month_start date;
BEGIN
 -- Samma prövning som när månadskörningen startar: plattformsadministratör eller aktiv medlem i bolaget.
 IF auth.role() IS DISTINCT FROM 'service_role' OR p_company_id IS NULL OR p_actor_user_id IS NULL
  OR (public.canonical_actor_is_platform_admin(p_actor_user_id) IS NOT TRUE AND NOT EXISTS (SELECT FROM public.company_memberships m
   WHERE m.company_id = p_company_id AND m.user_id = p_actor_user_id AND m.status = 'active' AND m.is_active)) THEN
  RAISE EXCEPTION 'invoice_group_price_lock_forbidden' USING ERRCODE = '42501';
 END IF;
 SELECT array_agg(DISTINCT id ORDER BY id) INTO runs FROM unnest(p_pricing_run_ids) id;
 IF p_customer_id IS NULL OR coalesce(p_billing_month, '') !~ '^[0-9]{4}-(0[1-9]|1[0-2])$' OR runs IS NULL
  OR array_position(p_pricing_run_ids, NULL) IS NOT NULL OR cardinality(runs) <> cardinality(p_pricing_run_ids) THEN
  RAISE EXCEPTION 'invoice_group_input_invalid' USING ERRCODE = '22023';
 END IF;
 month_start := (p_billing_month||'-01')::date;
 -- Samma lås som när utkastet skapas och makuleras.
 PERFORM pg_advisory_xact_lock(hashtextextended(p_company_id::text||':invoice-group:'||p_customer_id::text||':'||p_billing_month, 0));
 IF (SELECT count(*) FROM public.pricing_runs r JOIN public.billing_underlays u ON u.company_id = r.company_id AND u.id = r.billing_underlay_id
   JOIN public.customer_contracts c ON c.company_id = u.company_id AND c.customer_id = u.customer_id AND c.id = coalesce(u.customer_contract_id, u.contract_id)
   WHERE r.company_id = p_company_id AND r.id = ANY (runs) AND r.status IN ('success','locked') AND u.customer_id = p_customer_id
    AND u.underlay_year = extract(year FROM month_start) AND u.underlay_month = extract(month FROM month_start)
    AND u.energy_direction = 'consumption' AND u.settlement_type = 'invoice' AND c.consolidated_invoice IS TRUE) <> cardinality(runs) THEN
  RAISE EXCEPTION 'invoice_group_selection_changed' USING ERRCODE = '23514';
 END IF;
 -- Alla beräkningar reserveras i samma ordning innan den första låses.
 FOREACH run IN ARRAY runs LOOP PERFORM pg_advisory_xact_lock(hashtextextended(p_company_id::text||':'||run::text, 0)); END LOOP;
 FOREACH run IN ARRAY runs LOOP PERFORM public.gridex_lock_pricing_run(p_company_id, run, p_actor_user_id); END LOOP;
 PERFORM gridex_billing_source.refuse_locked_invoice_fee_v1(p_company_id, runs);
 IF EXISTS (SELECT FROM public.pricing_preview_lines l
   JOIN public.pricing_runs r ON r.company_id = l.company_id AND r.id = l.pricing_run_id
   JOIN public.billing_underlays u ON u.company_id = r.company_id AND u.id = r.billing_underlay_id
   WHERE l.company_id = p_company_id AND l.pricing_run_id = ANY (runs) AND l.metadata->>'lifecycle' IN ('once_per_contract','one_time')
    AND NOT EXISTS (SELECT FROM public.contract_charge_ledger charge WHERE charge.company_id = p_company_id AND charge.customer_contract_id = u.contract_id
     AND charge.event_key = 'contract' AND charge.pricing_run_id = l.pricing_run_id
     AND charge.component_key = coalesce(nullif(l.metadata->>'component_key',''), l.line_type||':'||encode(extensions.digest(lower(l.description),'sha256'),'hex')))) THEN
  RAISE EXCEPTION 'invoice_group_once_fee_already_charged' USING ERRCODE = '23514';
 END IF;
 RETURN jsonb_build_object('lockedPricingRuns', cardinality(runs));
END $$;
REVOKE ALL ON FUNCTION public.gridex_lock_invoice_group_pricing_v1(uuid,uuid,text,uuid,uuid[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_lock_invoice_group_pricing_v1(uuid,uuid,text,uuid,uuid[]) TO service_role;

ALTER TABLE gridex_invoice_groups.voided_drafts
 ADD COLUMN cancellation jsonb,
 ADD COLUMN released_charges jsonb NOT NULL DEFAULT '[]';

DO $migration$
DECLARE change record; body text := pg_get_functiondef('public.gridex_void_invoice_fee_group_draft_v1(uuid,uuid,uuid,text,text)'::regprocedure);
BEGIN
 FOR change IN SELECT * FROM (VALUES
  ($old$WHERE o.company_id = p_company_id AND o.invoice_id = p_invoice_id)$old$,
   $new$WHERE o.company_id = p_company_id AND o.invoice_id = p_invoice_id AND o.outcome <> 'cancelled')$new$),
  ($old$approval, payment_period_corrections, reason, voided_by, voided_at)$old$,
   $new$approval, payment_period_corrections, cancellation, released_charges, reason, voided_by, voided_at)$new$),
  ($old$    WHERE c.company_id = p_company_id AND c.invoice_id = p_invoice_id), reason_value, p_actor_user_id, clock);$old$,
   $new$    WHERE c.company_id = p_company_id AND c.invoice_id = p_invoice_id),
  (SELECT to_jsonb(o) FROM gridex_invoice_groups.issue_outcomes o WHERE o.company_id = p_company_id AND o.invoice_id = p_invoice_id),
  (SELECT coalesce(jsonb_agg(to_jsonb(l) ORDER BY l.id), '[]') FROM public.contract_charge_ledger l
    WHERE l.company_id = p_company_id AND l.pricing_run_id = ANY (fee_runs)), reason_value, p_actor_user_id, clock);
 -- Engångsavgifterna i de släppta priserna blev aldrig fakturerade och räknas med igen.
 DELETE FROM public.contract_charge_ledger l WHERE l.company_id = p_company_id AND l.pricing_run_id = ANY (fee_runs);$new$),
  ($old$ DELETE FROM gridex_invoice_groups.approvals a$old$,
   $new$ DELETE FROM gridex_invoice_groups.issue_outcomes o WHERE o.company_id = p_company_id AND o.invoice_id = p_invoice_id AND o.outcome = 'cancelled';
 DELETE FROM gridex_invoice_groups.approvals a$new$)
 ) c(anchor, replacement) LOOP
  IF cardinality(string_to_array(body, change.anchor)) IS DISTINCT FROM 2 THEN
   RAISE EXCEPTION 'invoice_group_void_source_changed' USING ERRCODE = '55000', DETAIL = change.anchor;
  END IF;
  body := replace(body, change.anchor, change.replacement);
 END LOOP;
 EXECUTE body;

 -- Listan säger vilka utkast som har en låst fakturaavgift, så att även ett avbrutet utkast kan visa makuleringen.
 body := pg_get_functiondef('public.gridex_list_consolidated_invoice_reviews_v1(uuid,text,uuid,uuid)'::regprocedure);
 IF cardinality(string_to_array(body, $old$'invoiceNumber',i.invoice_number,'currency',i.currency,$old$)) IS DISTINCT FROM 2 THEN
  RAISE EXCEPTION 'invoice_group_list_source_changed' USING ERRCODE = '55000';
 END IF;
 EXECUTE replace(body, $old$'invoiceNumber',i.invoice_number,'currency',i.currency,$old$, $new$'invoiceFeeLocked',i.status='draft'
         AND gridex_billing_source.runs_with_locked_invoice_fee_v1(g.company_id,gridex_invoice_groups.pricing_runs_v1(g.company_id,g.invoice_id))<>'{}',
       'invoiceNumber',i.invoice_number,'currency',i.currency,$new$);
END $migration$;
COMMIT;
