-- r4456, 25.28: ett låst pris med en avgift för fakturan stoppas även vid attest, utfärdande och utskick.
-- Elmarknadslagen (2026:1281) 12 kap. 28 §. Regeln är densamma som i 25.18c (lockedLinesHaveInvoiceFee och checkLockedAdditions).
--
-- * Spärren gäller nya attester och nya fakturor. En faktura som redan är utfärdad eller skickad ändras inte.
-- * Månadsavgift, påminnelse- och kravavgift, rabatter och produktion berörs inte.
-- * Ett outfärdat utkast till samlingsfaktura med en sådan avgift kan makuleras. Då släpps underlagen och priset,
--   och månaden kan räknas om. Utkastet och spåret av det finns kvar.
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE FUNCTION gridex_billing_source.runs_with_locked_invoice_fee_v1(p_company uuid, p_runs uuid[]) RETURNS uuid[]
LANGUAGE sql STABLE SET search_path TO pg_catalog AS $$
 WITH priced AS (
  SELECT l.pricing_run_id, u.price_plan_version_id underlay_version, coalesce(u.customer_contract_id, u.contract_id) contract_id,
   coalesce(l.metadata, '{}'::jsonb) metadata,
   jsonb_build_object('component_type', l.line_type, 'name', l.description, 'metadata', l.metadata) line
  FROM public.pricing_preview_lines l
  JOIN public.pricing_runs r ON r.company_id = l.company_id AND r.id = l.pricing_run_id
  JOIN public.billing_underlays u ON u.company_id = r.company_id AND u.id = r.billing_underlay_id
  WHERE l.company_id = p_company AND l.pricing_run_id = ANY (p_runs) AND l.amount_ex_vat > 0
   AND u.energy_direction IS DISTINCT FROM 'production'
 )
 SELECT coalesce(array_agg(DISTINCT p.pricing_run_id), '{}') FROM priced p
 CROSS JOIN (SELECT ARRAY['monthly_fee','invoice_fee','invoice_administration_fee','green_energy_fee','green_fee','start_fee',
  'administration_fee','admin_fee','break_fee'] codes) standard
 LEFT JOIN public.customer_contracts c ON c.company_id = p_company AND c.id = p.contract_id
 WHERE public.gridex_is_invoice_fee_component_v1(p.line)
  -- Ett tillägg som låstes utan sina villkor. Villkoren finns i avtalets sparade tillägg, annars i avtalets prisversion.
  OR (jsonb_typeof(p.metadata->'conditions') IS DISTINCT FROM 'object'
   AND nullif(btrim(p.metadata->>'component_reference'), '') IS NOT NULL
   AND NOT coalesce(lower(btrim(p.metadata->>'component_code')) = ANY (standard.codes), false)
   AND NOT coalesce(lower(btrim(p.line->>'component_type')) = ANY (standard.codes), false)
   AND coalesce((SELECT public.gridex_is_invoice_fee_component_v1(p.line || jsonb_build_object('metadata',
      jsonb_build_object('customer_name', t.customer_name) || p.metadata || jsonb_build_object('conditions', t.conditions)))
     FROM (
      SELECT 1 rank, x.pos, x.item->'conditions' conditions, x.item->>'customer_name' customer_name
       FROM jsonb_array_elements(CASE WHEN jsonb_typeof(c.price_snapshot->'commercial_components') = 'array'
         THEN c.price_snapshot->'commercial_components' ELSE '[]'::jsonb END) WITH ORDINALITY x(item, pos)
       WHERE x.item->>'component_reference' = btrim(p.metadata->>'component_reference')
      UNION ALL
      SELECT 2, row_number() OVER (ORDER BY k.id), k.conditions, k.customer_name FROM public.price_components k
       WHERE k.company_id = p_company AND k.price_plan_version_id = coalesce(p.underlay_version, c.price_plan_version_id)
        AND k.component_reference = btrim(p.metadata->>'component_reference')
     ) t WHERE jsonb_typeof(t.conditions) = 'object' ORDER BY t.rank, t.pos LIMIT 1), false))
$$;

CREATE FUNCTION gridex_billing_source.refuse_locked_invoice_fee_v1(p_company uuid, p_runs uuid[]) RETURNS void
LANGUAGE plpgsql STABLE SET search_path TO pg_catalog AS $$
BEGIN
 IF gridex_billing_source.runs_with_locked_invoice_fee_v1(p_company, p_runs) <> '{}' THEN
  RAISE EXCEPTION 'invoice_fee_locked' USING ERRCODE = '23514',
   DETAIL = 'Priset är låst med en avgift för fakturan, och den får inte tas ut (12 kap. 28 § elmarknadslagen).',
   HINT = 'Makulera utkastet och beräkna månadens underlag på nytt.';
 END IF;
END $$;

CREATE FUNCTION gridex_invoice_groups.pricing_runs_v1(p_company uuid, p_invoice uuid) RETURNS uuid[]
LANGUAGE sql STABLE SET search_path TO pg_catalog AS $$
 SELECT coalesce(array_agg((s.snapshot->>'pricingRunId')::uuid ORDER BY s.billing_underlay_id), '{}')
 FROM gridex_invoice_groups.sources s WHERE s.company_id = p_company AND s.invoice_id = p_invoice
$$;
REVOKE ALL ON FUNCTION gridex_billing_source.runs_with_locked_invoice_fee_v1(uuid,uuid[]), gridex_billing_source.refuse_locked_invoice_fee_v1(uuid,uuid[]),
 gridex_invoice_groups.pricing_runs_v1(uuid,uuid) FROM PUBLIC, anon, authenticated, service_role;

DO $migration$
DECLARE change record; body text; target regprocedure;
BEGIN
 FOR change IN SELECT * FROM (VALUES
  -- Samlingsfaktura: första attesten, och utfärdandet även när attesten är äldre än spärren. Att avbryta går som förut.
  ('public.gridex_approve_consolidated_invoice_draft_v1',
   $old$ PERFORM gridex_invoice_groups.require_payment_period_v1(p_company_id,grouped.customer_id,invoice.calculation_snapshot);$old$,
   $new$ PERFORM gridex_billing_source.refuse_locked_invoice_fee_v1(p_company_id,gridex_invoice_groups.pricing_runs_v1(p_company_id,p_invoice_id));
$new$),
  ('public.gridex_finish_consolidated_invoice_v1',
   $old$    series := gridex_invoice_groups.qualified_internal_series(p_company_id,draft.environment);$old$,
   $new$    PERFORM gridex_billing_source.refuse_locked_invoice_fee_v1(p_company_id,gridex_invoice_groups.pricing_runs_v1(p_company_id,p_invoice_id));
$new$),
  -- Prisperioder (TEST).
  ('gridex_billing_source.approve_test_price_series_invoice_v1',
   $old$    PERFORM gridex_billing_source.assert_invoice_sources_uncorrected_v1(p_company,member_ids);$old$,
   $new$    PERFORM gridex_billing_source.refuse_locked_invoice_fee_v1(p_company,ARRAY(SELECT m.pricing_run_id FROM gridex_billing_source.price_series_reservation_members m
      WHERE m.company_id=p_company AND m.reservation_id=reservation.id));
$new$),
  ('gridex_billing_source.finish_test_price_series_invoice_v1',
   $old$    PERFORM gridex_billing_source.assert_invoice_sources_uncorrected_v1(p_company,member_ids);$old$,
   $new$    PERFORM gridex_billing_source.refuse_locked_invoice_fee_v1(p_company,ARRAY(SELECT m.pricing_run_id FROM gridex_billing_source.price_series_reservation_members m
      WHERE m.company_id=p_company AND m.reservation_id=reservation.id));
$new$),
  -- Enskild faktura: första attesten, även i fakturatestet.
  ('public.gridex_approve_invoice_export_item_v1',
   $old$  PERFORM gridex_case_confirmation.require_underlay_invoice_open_v1(p_company_id,v_underlay.id);$old$,
   $new$  PERFORM gridex_billing_source.refuse_locked_invoice_fee_v1(p_company_id,ARRAY[v_pricing.id]);
$new$),
  ('public.gridex_approve_invoice_test_item_v1',
   $old$  PERFORM gridex_billing_source.assert_invoice_sources_uncorrected_v1(p_company_id,ARRAY[v_item.billing_underlay_id]);$old$,
   $new$  PERFORM gridex_billing_source.refuse_locked_invoice_fee_v1(p_company_id,ARRAY[v_item.pricing_run_id]);
$new$),
  -- Vägarna ut för en faktura som attesterades före spärren: fil, blandad fil, Nordfins nummer, Capway och 0 kr att betala.
  ('gridex_invoice_file_archive.create_file',
   $old$  SELECT count(*) INTO v_locked FROM ($old$,
   $new$  PERFORM gridex_billing_source.refuse_locked_invoice_fee_v1(p_company_id,ARRAY(SELECT i.pricing_run_id FROM public.invoice_export_items i
    WHERE i.company_id=p_company_id AND i.id=ANY(v_ids)));
$new$),
  ('public.gridex_prepare_mixed_invoice_month_file_v1',
   $old$     PERFORM gridex_case_confirmation.require_underlay_invoice_open_v1(p_company_id,item.billing_underlay_id);$old$,
   $new$     PERFORM gridex_billing_source.refuse_locked_invoice_fee_v1(p_company_id,ARRAY(SELECT i.pricing_run_id FROM public.invoice_export_items i
       WHERE i.company_id=p_company_id AND i.id=item.id));
$new$),
  ('public.gridex_issue_nordfin_invoice_numbers_v1',
   $old$    IF series IS NULL THEN
      series := gridex_invoice_groups.qualified_internal_series(p_company_id,p_environment);$old$,
   $new$    PERFORM gridex_billing_source.refuse_locked_invoice_fee_v1(p_company_id,ARRAY[item.pricing_run_id]);
$new$),
  ('public.gridex_reserve_capway_dispatch_entry_v1',
   $old$  PERFORM gridex_case_confirmation.require_underlay_invoice_open_v1(p_company,underlay.id);$old$,
   $new$  IF p_phase='create' THEN PERFORM gridex_billing_source.refuse_locked_invoice_fee_v1(p_company,ARRAY[pricing.id]); END IF;
$new$),
  ('public.ediel_settle_zero_invoice_v1',
   $old$ number_value := invoice.invoice_number;$old$,
   $new$ PERFORM gridex_billing_source.refuse_locked_invoice_fee_v1(p_company_id, ARRAY[item.pricing_run_id]);
$new$),
  -- Export av underlag till fakturapartnern: bara den egna raden stoppas, resten av körningen köas.
  ('public.gridex_queue_billing_export_run',
   $old$    if v_item.customer_id is null then raise exception using errcode='23514',message='export_item_customer_required'; end if;$old$,
   $new$    if v_item.export_status<>'queued' and gridex_billing_source.runs_with_locked_invoice_fee_v1(p_company_id,array(select r.id from public.pricing_runs r
      where r.company_id=p_company_id and r.billing_underlay_id=v_item.billing_underlay_id and r.status='locked'))<>'{}' then
      update public.billing_export_run_items set status='blocked',readiness_status='blocked',export_status='blocked',
        blocker_reasons=coalesce(blocker_reasons,'[]'::jsonb)||jsonb_build_array(jsonb_build_object('code','invoice_fee_locked','severity','blocked')),
        last_error='Priset är låst med en avgift för fakturan, och den får inte tas ut.',failed_at=now(),updated_at=now() where id=v_item.id;
      perform gridex_billing_source.stop_queued_partner_export_v1(v_item,'Priset är låst med en avgift för fakturan, och den får inte tas ut.',p_actor_user_id);
      v_blocked:=v_blocked+1; continue;
    end if;
$new$)
 ) c(name, anchor, guard) LOOP
  SELECT p.oid::regprocedure INTO STRICT target FROM pg_proc p WHERE p.pronamespace::regnamespace::text||'.'||p.proname = change.name;
  body := pg_get_functiondef(target);
  IF cardinality(string_to_array(body, change.anchor)) IS DISTINCT FROM 2 THEN
   RAISE EXCEPTION 'invoice_fee_guard_source_changed: %', change.name USING ERRCODE = '55000';
  END IF;
  EXECUTE replace(body, change.anchor, change.guard || change.anchor);
 END LOOP;
END $migration$;

-- Ett makulerat utkast. Fakturaraden finns kvar som makulerad med hela sin beräkning; här står det som bara fanns i gruppen.
CREATE TABLE gridex_invoice_groups.voided_drafts (
 company_id uuid NOT NULL,
 invoice_id uuid NOT NULL REFERENCES public.customer_invoices(id),
 customer_id uuid NOT NULL,
 billing_month text NOT NULL,
 provider text NOT NULL,
 environment text NOT NULL,
 review_hash text NOT NULL CHECK (review_hash ~ '^[0-9a-f]{64}$'),
 billing_underlay_ids uuid[] NOT NULL,
 pricing_run_ids uuid[] NOT NULL,
 released_pricing_run_ids uuid[] NOT NULL,
 approval jsonb,
 payment_period_corrections jsonb NOT NULL DEFAULT '[]',
 reason text NOT NULL CHECK (char_length(reason) BETWEEN 5 AND 1000),
 voided_by uuid NOT NULL,
 voided_at timestamptz NOT NULL,
 PRIMARY KEY (company_id, invoice_id),
 FOREIGN KEY (customer_id, company_id) REFERENCES public.customers(id, company_id)
);
ALTER TABLE gridex_invoice_groups.voided_drafts ENABLE ROW LEVEL SECURITY;
ALTER TABLE gridex_invoice_groups.voided_drafts FORCE ROW LEVEL SECURITY;
REVOKE ALL ON gridex_invoice_groups.voided_drafts FROM PUBLIC, anon, authenticated, service_role;
INSERT INTO public.platform_table_classification (table_name, kind, rationale, null_company_meaning, classified_by) VALUES
 ('gridex_invoice_groups.voided_drafts', 'tenant', 'Grouped invoice drafts that were voided before they were issued, and why.', NULL, 'migration:20270120667001')
ON CONFLICT (table_name) DO NOTHING;

CREATE FUNCTION public.gridex_void_invoice_fee_group_draft_v1(p_company_id uuid, p_invoice_id uuid, p_actor_user_id uuid, p_review_hash text, p_reason text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog AS $$
DECLARE
 draft gridex_invoice_groups.drafts; invoice public.customer_invoices; done gridex_invoice_groups.voided_drafts; underlay public.billing_underlays;
 members uuid[]; runs uuid[]; fee_runs uuid[]; reason_value text := nullif(btrim(p_reason), ''); clock timestamptz := clock_timestamp();
BEGIN
 IF auth.role() IS DISTINCT FROM 'service_role' OR p_actor_user_id IS NULL
  OR public.gridex_actor_has_company_permission(p_actor_user_id, p_company_id, 'billing_underlay.export') IS NOT TRUE THEN
  RAISE EXCEPTION 'invoice_group_void_forbidden' USING ERRCODE = '42501';
 END IF;
 IF p_invoice_id IS NULL OR coalesce(p_review_hash, '') !~ '^[0-9a-f]{64}$' OR reason_value IS NULL OR char_length(reason_value) NOT BETWEEN 5 AND 1000 THEN
  RAISE EXCEPTION 'invoice_group_void_input_invalid' USING ERRCODE = '22023';
 END IF;
 -- Samma låsordning som attesten: kundens produktion, utkastet, fakturan, månaden.
 PERFORM gridex_production_settings.lock_offset_customer_v1(p_company_id, p_invoice_id, NULL);
 SELECT * INTO draft FROM gridex_invoice_groups.drafts g WHERE g.company_id = p_company_id AND g.invoice_id = p_invoice_id FOR UPDATE;
 IF NOT FOUND THEN
  -- Ett dubbelklick, även ett som väntade på det första.
  SELECT * INTO done FROM gridex_invoice_groups.voided_drafts v WHERE v.company_id = p_company_id AND v.invoice_id = p_invoice_id;
  IF NOT FOUND OR done.review_hash <> p_review_hash THEN RAISE EXCEPTION 'invoice_group_review_missing' USING ERRCODE = 'P0002'; END IF;
  RETURN jsonb_build_object('invoiceId', p_invoice_id, 'reviewHash', done.review_hash, 'releasedPricingRuns', cardinality(done.released_pricing_run_ids), 'existing', true);
 END IF;
 PERFORM FROM public.companies c WHERE c.id = p_company_id AND c.is_active AND NOT c.is_paused AND c.status IN ('active','onboarding') FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'invoice_group_void_forbidden' USING ERRCODE = '42501'; END IF;
 SELECT * INTO invoice FROM public.customer_invoices i WHERE i.company_id = p_company_id AND i.id = p_invoice_id FOR UPDATE;
 IF NOT FOUND OR invoice.status <> 'draft' OR invoice.invoice_number IS NOT NULL OR invoice.issued_at IS NOT NULL OR invoice.paid_at IS NOT NULL
  OR invoice.partner_export_id IS NOT NULL OR invoice.partner_invoice_reference IS NOT NULL
  OR EXISTS (SELECT FROM gridex_invoice_groups.issue_outcomes o WHERE o.company_id = p_company_id AND o.invoice_id = p_invoice_id)
  OR EXISTS (SELECT FROM gridex_invoice_groups.neutral_files f WHERE f.company_id = p_company_id AND f.invoice_id = p_invoice_id)
  OR EXISTS (SELECT FROM gridex_invoice_file_archive.mixed_members m WHERE m.company_id = p_company_id AND m.group_invoice_id = p_invoice_id) THEN
  RAISE EXCEPTION 'invoice_group_not_reviewable' USING ERRCODE = '23514';
 END IF;
 IF gridex_invoice_groups.review_hash(draft.company_id, draft.invoice_id, draft.billing_month, draft.provider, draft.environment, invoice.calculation_snapshot, draft.intent)
  IS DISTINCT FROM p_review_hash THEN RAISE EXCEPTION 'invoice_group_review_changed' USING ERRCODE = '40001'; END IF;
 PERFORM gridex_invoice_groups.lock_period(p_company_id, draft.billing_month);
 IF EXISTS (SELECT FROM public.billing_period_locks l WHERE l.company_id = p_company_id AND l.status IN ('locked','exported','closed')
    AND l.billing_year = split_part(draft.billing_month, '-', 1)::int AND l.billing_month = split_part(draft.billing_month, '-', 2)::int)
  OR EXISTS (SELECT FROM public.price_period_locks l WHERE l.company_id = p_company_id AND l.billing_month = draft.billing_month
    AND l.lock_scope IN ('billing_period','invoice_export') AND l.status = 'locked') THEN
  RAISE EXCEPTION 'invoice_group_issue_period_locked' USING ERRCODE = '55000';
 END IF;
 -- Samma lås som när ett utkast skapas för kunden och månaden.
 PERFORM pg_advisory_xact_lock(hashtextextended(p_company_id::text||':invoice-group:'||draft.customer_id::text||':'||draft.billing_month, 0));
 SELECT coalesce(array_agg(s.billing_underlay_id ORDER BY s.billing_underlay_id), '{}') INTO members FROM gridex_invoice_groups.sources s
  WHERE s.company_id = p_company_id AND s.invoice_id = p_invoice_id;
 runs := gridex_invoice_groups.pricing_runs_v1(p_company_id, p_invoice_id);
 FOR underlay IN SELECT u.* FROM public.billing_underlays u WHERE u.company_id = p_company_id AND u.id = ANY (members) ORDER BY u.id FOR UPDATE LOOP
  PERFORM gridex_invoice_groups.lock_source(p_company_id, underlay.id);
  PERFORM gridex_billing_source.assert_protected_handler_v1(underlay, p_actor_user_id);
 END LOOP;
 fee_runs := gridex_billing_source.runs_with_locked_invoice_fee_v1(p_company_id, runs);
 IF fee_runs = '{}' THEN RAISE EXCEPTION 'invoice_group_void_not_needed' USING ERRCODE = '23514'; END IF;

 INSERT INTO gridex_invoice_groups.voided_drafts(company_id, invoice_id, customer_id, billing_month, provider, environment, review_hash, billing_underlay_ids,
  pricing_run_ids, released_pricing_run_ids, approval, payment_period_corrections, reason, voided_by, voided_at)
 VALUES (p_company_id, p_invoice_id, draft.customer_id, draft.billing_month, draft.provider, draft.environment, p_review_hash, members, runs, fee_runs,
  (SELECT to_jsonb(a) FROM gridex_invoice_groups.approvals a WHERE a.company_id = p_company_id AND a.invoice_id = p_invoice_id),
  (SELECT coalesce(jsonb_agg(to_jsonb(c) - 'snapshot_after' ORDER BY c.corrected_at), '[]') FROM gridex_invoice_groups.payment_period_corrections c
    WHERE c.company_id = p_company_id AND c.invoice_id = p_invoice_id), reason_value, p_actor_user_id, clock);
 -- Uppgifterna är sparade ovan. Platsen för kunden och månaden blir ledig för ett nytt utkast.
 DELETE FROM gridex_invoice_groups.approvals a WHERE a.company_id = p_company_id AND a.invoice_id = p_invoice_id;
 DELETE FROM gridex_invoice_groups.payment_period_corrections c WHERE c.company_id = p_company_id AND c.invoice_id = p_invoice_id;
 DELETE FROM gridex_invoice_groups.sources s WHERE s.company_id = p_company_id AND s.invoice_id = p_invoice_id;
 DELETE FROM gridex_invoice_groups.drafts g WHERE g.company_id = p_company_id AND g.invoice_id = p_invoice_id;
 -- Ett avdrag för produktion släpps av den befintliga spärren för en stoppad faktura (production_aa_stopped_invoice).
 UPDATE public.customer_invoices i SET status = 'void', updated_by = p_actor_user_id, updated_at = clock WHERE i.company_id = p_company_id AND i.id = p_invoice_id;
 PERFORM set_config('app.gridex_pricing_maintenance', 'on', true);
 UPDATE public.pricing_runs r SET status = 'superseded', metadata = coalesce(r.metadata, '{}'::jsonb)
   || jsonb_build_object('invoiceFeeRelease', jsonb_build_object('at', clock, 'by', p_actor_user_id, 'invoiceId', p_invoice_id))
  WHERE r.company_id = p_company_id AND r.id = ANY (fee_runs) AND r.status = 'locked';
 PERFORM set_config('app.gridex_pricing_maintenance', '', true);
 INSERT INTO public.audit_logs(company_id, actor_user_id, entity_type, entity_id, action, old_values, new_values, metadata)
  VALUES (p_company_id, p_actor_user_id, 'customer_invoice', p_invoice_id::text, 'invoice_group.fee_draft_voided',
   jsonb_build_object('status', 'draft', 'invoiceReference', invoice.invoice_reference, 'amountIncVat', invoice.amount_inc_vat, 'amountToPay', invoice.amount_to_pay),
   jsonb_build_object('status', 'void', 'reason', reason_value),
   jsonb_build_object('billingMonth', draft.billing_month, 'reviewHash', p_review_hash, 'billingUnderlayIds', members, 'releasedPricingRunIds', fee_runs));
 RETURN jsonb_build_object('invoiceId', p_invoice_id, 'reviewHash', p_review_hash, 'releasedPricingRuns', cardinality(fee_runs), 'existing', false);
END $$;
REVOKE ALL ON FUNCTION public.gridex_void_invoice_fee_group_draft_v1(uuid,uuid,uuid,text,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_void_invoice_fee_group_draft_v1(uuid,uuid,uuid,text,text) TO service_role;
COMMIT;
