-- r4456: 25.28c. Ett fakturautkast går att makulera även utan låst fakturaavgift, så att månaden kan räknas om.
--
-- * Samlingsfaktura: samma funktion som för ett utkast med låst avgift. Utan avgift släpps alla utkastets låsta priser,
--   annars kunde månaden inte räknas om. Gäller även ett avbrutet utkast.
-- * Enskild faktura: ny funktion för ett utkast utan rättade mätvärden. Kontrollerna av att inget har lämnat systemet är
--   desamma som i uppgiften om rättade mätvärden och ligger nu på ett ställe.
-- * Bara ett utkast som aldrig är utfärdat, skickat eller lagt i en fil. Det sparas som makulerat och kan aldrig bli en
--   faktura igen, så perioden kan inte få två giltiga fakturor.
BEGIN;
SET LOCAL lock_timeout = '5s';

-- Oförändrade kontroller ur gridex_release_corrected_underlay_v1. Utan uppgift (p_task null) gäller en vanlig makulering.
CREATE FUNCTION gridex_billing_source.void_single_draft_v1(c public.customer_invoices, u public.billing_underlays, p_actor uuid, p_reason text, p_code text, p_task uuid, p_at timestamptz) RETURNS void
    LANGUAGE plpgsql
    SET search_path TO 'pg_catalog'
    AS $$
DECLARE i public.invoice_export_items%rowtype; v_run uuid;
BEGIN
   IF EXISTS(SELECT FROM gridex_invoice_groups.drafts g WHERE (g.company_id,g.invoice_id)=(c.company_id,c.id))
    OR EXISTS(SELECT FROM gridex_billing_source.price_series_invoice_drafts g WHERE (g.company_id,g.invoice_id)=(c.company_id,c.id)) THEN
    RAISE EXCEPTION 'corrected_draft_in_group' USING ERRCODE='55000'; END IF;
   IF c.issued_at IS NOT NULL OR c.paid_at IS NOT NULL OR c.partner_export_id IS NOT NULL THEN RAISE EXCEPTION 'corrected_draft_already_sent' USING ERRCODE='55000'; END IF;
   -- Ett utkast utan sin fakturarad visar inte om det har försökts eller ligger i en fil.
   SELECT * INTO i FROM public.invoice_export_items x WHERE (x.company_id,x.id,x.billing_underlay_id,x.customer_id)=(c.company_id,c.invoice_export_item_id,u.id,c.customer_id);
   IF NOT FOUND THEN RAISE EXCEPTION 'corrected_draft_link_missing' USING ERRCODE='55000'; END IF;
   IF i.status='restricted_review' THEN RAISE EXCEPTION 'corrected_draft_restricted' USING ERRCODE='55000'; END IF;
   -- Överlämnad, försökt eller kvitterad: då kan fakturan ha nått mottagaren.
   IF EXISTS(SELECT FROM public.invoice_export_file_transfers t WHERE t.company_id=c.company_id AND t.file_id=i.export_file_id)
    OR EXISTS(SELECT FROM public.invoice_export_files f WHERE f.company_id=c.company_id AND f.id=i.export_file_id AND f.handoff_phase IS DISTINCT FROM 'created')
    OR i.status<>'pending' OR i.attempt_count<>0 OR i.sent_at IS NOT NULL OR i.last_attempt_at IS NOT NULL OR i.provider_confirmed_at IS NOT NULL
    OR i.provider_delivery_uncertain OR i.provider_request_id IS NOT NULL OR i.provider_invoice_id IS NOT NULL OR i.provider_invoice_guid IS NOT NULL OR i.provider_invoice_number IS NOT NULL
    OR EXISTS(SELECT FROM public.invoice_export_attempts a WHERE a.company_id=c.company_id AND a.invoice_export_item_id=i.id)
    OR EXISTS(SELECT FROM gridex_capway_dispatch.entries a WHERE (a.company_id,a.item_id)=(c.company_id,i.id))
    OR EXISTS(SELECT FROM public.billing_export_run_items x WHERE x.company_id=c.company_id AND x.id IN (i.id,i.billing_export_run_item_id)
     AND (x.status IN ('sent','acknowledged') OR x.export_status IN ('queued','sent','acknowledged') OR x.partner_result_type='accepted' OR x.sent_at IS NOT NULL OR x.acknowledged_at IS NOT NULL)) THEN
    RAISE EXCEPTION 'corrected_draft_already_sent' USING ERRCODE='55000'; END IF;
   -- Filen bär den gamla mängden och måste stoppas först; det gör överlämningskontrollen.
   IF i.export_file_id IS NOT NULL THEN RAISE EXCEPTION 'corrected_draft_in_file' USING ERRCODE='55000'; END IF;
   UPDATE public.customer_invoices SET status='void',updated_at=p_at,updated_by=p_actor WHERE id=c.id;
   UPDATE public.billing_underlays b SET invoice_readiness_status='cancelled',updated_at=p_at WHERE b.id=u.id;
   UPDATE public.invoice_export_items SET status='cancelled',error_code=p_code,updated_at=p_at WHERE company_id=c.company_id AND id=i.id;
   -- Speglingen i exportkörningen har samma id som fakturans rad. Den är inte köad och blir stoppad.
   UPDATE public.billing_export_run_items x SET status='blocked',readiness_status='blocked',export_status='blocked',
    blocker_reasons=coalesce(x.blocker_reasons,'[]'::jsonb)||jsonb_build_array(jsonb_build_object('code',CASE WHEN p_task IS NULL THEN 'invoice_draft_voided' ELSE 'corrected_invoice_voided' END,'severity','blocked')),
    last_error=CASE WHEN p_task IS NULL THEN 'Fakturautkastet är makulerat.' ELSE 'Fakturautkastet är makulerat efter rättade mätvärden.' END,updated_at=p_at
    WHERE x.company_id=c.company_id AND x.id IN (i.id,i.billing_export_run_item_id) AND x.status<>'blocked' RETURNING x.billing_export_run_id INTO v_run;
   IF FOUND THEN PERFORM public.gridex_refresh_billing_export_run(c.company_id,v_run); END IF;
   INSERT INTO gridex_billing_source.corrected_exits(object_id,company_id,underlay_id,kind,delivery_uncertain,actor_user_id,created_at) VALUES(c.id,c.company_id,u.id,'draft_voided',false,p_actor,p_at);
   INSERT INTO public.audit_logs(company_id,actor_user_id,entity_type,entity_id,action,old_values,new_values,metadata)
   VALUES(c.company_id,p_actor,'customer_invoice',c.id::text,CASE WHEN p_task IS NULL THEN 'customer_invoice.draft_voided' ELSE 'billing_underlay_correction.draft_voided' END,
    jsonb_build_object('status',c.status,'invoiceReference',c.invoice_reference,'invoiceNumber',c.invoice_number,'totalKwh',c.total_kwh,'amountIncVat',c.amount_inc_vat),
    jsonb_build_object('status','void','reason',p_reason),
    jsonb_build_object('billingUnderlayId',u.id,'taskId',p_task,'invoiceExportItemId',i.id,'correction',p_code));
END $$;
REVOKE ALL ON FUNCTION gridex_billing_source.void_single_draft_v1(public.customer_invoices, public.billing_underlays, uuid, text, text, uuid, timestamptz) FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION public.gridex_void_invoice_draft_v1(p_company_id uuid, p_invoice_id uuid, p_actor_user_id uuid, p_reason text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    SET lock_timeout TO '5s'
    AS $$
DECLARE c public.customer_invoices%rowtype; u public.billing_underlays%rowtype; v_reason text := nullif(btrim(p_reason), ''); v_at timestamptz := clock_timestamp();
 v_hold text; v_released integer := 0; v_underlay uuid; v_runs uuid[]; v_run uuid;
BEGIN
 IF coalesce(current_setting('role', true), '') <> 'service_role' OR p_company_id IS NULL OR p_actor_user_id IS NULL
  OR public.gridex_actor_has_company_permission(p_actor_user_id, p_company_id, 'billing_underlay.export') IS NOT TRUE THEN
  RAISE EXCEPTION 'invoice_draft_void_forbidden' USING ERRCODE = '42501';
 END IF;
 IF p_invoice_id IS NULL OR v_reason IS NULL OR char_length(v_reason) NOT BETWEEN 5 AND 1000 THEN RAISE EXCEPTION 'invoice_draft_void_input_invalid' USING ERRCODE = '22023'; END IF;
 -- Samma ordning som vid attest och filöverlämning. Vänta inte på produktionen eller månadens tabellås med bolagsraden låst.
 PERFORM gridex_production_settings.lock_offset_customer_v1(p_company_id, p_invoice_id, NULL);
 LOCK TABLE public.customer_invoices, public.invoice_export_items IN ROW EXCLUSIVE MODE;
 PERFORM FROM public.companies x WHERE x.id = p_company_id AND x.is_active AND NOT x.is_paused AND x.status IN ('active','onboarding') FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'invoice_draft_void_forbidden' USING ERRCODE = '42501'; END IF;

 -- Ta reda på underlaget utan radlås. Kopplingen kontrolleras igen när fakturan låses.
 SELECT x.billing_underlay_id INTO v_underlay FROM public.customer_invoices x
  WHERE (x.company_id, x.id) = (p_company_id, p_invoice_id);
 IF v_underlay IS NULL THEN RAISE EXCEPTION 'invoice_draft_void_not_found' USING ERRCODE = 'P0002'; END IF;
 -- Flera körningar kan avse samma underlag. Lås alla köer i id-ordning, sedan körningarna och sist underlaget.
 v_runs := ARRAY(SELECT DISTINCT i.billing_export_run_id FROM public.billing_export_run_items i
  WHERE (i.company_id, i.billing_underlay_id) = (p_company_id, v_underlay) ORDER BY i.billing_export_run_id);
 FOREACH v_run IN ARRAY v_runs LOOP
  PERFORM pg_advisory_xact_lock(hashtextextended(p_company_id::text || ':' || v_run::text || ':queue', 0));
 END LOOP;
 PERFORM FROM public.billing_export_runs r WHERE r.company_id = p_company_id AND r.id = ANY(v_runs) ORDER BY r.id FOR UPDATE;
 SELECT * INTO u FROM public.billing_underlays b WHERE (b.company_id, b.id) = (p_company_id, v_underlay) FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'invoice_draft_void_not_found' USING ERRCODE = 'P0002'; END IF;
 PERFORM gridex_billing_source.assert_protected_handler_v1(u, p_actor_user_id);
 PERFORM FROM public.invoice_export_items x WHERE (x.company_id, x.billing_underlay_id) = (p_company_id, u.id) ORDER BY x.id FOR UPDATE;
 SELECT * INTO c FROM public.customer_invoices x WHERE (x.company_id, x.id, x.billing_underlay_id) = (p_company_id, p_invoice_id, u.id) FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'invoice_draft_void_not_found' USING ERRCODE = 'P0002'; END IF;
 -- Ett dubbelklick, även ett som väntade på det första.
 IF c.status = 'void' THEN
  v_hold := gridex_billing_source.underlay_finance_hold_v1(p_company_id, u.id);
  RETURN jsonb_build_object('invoiceId', c.id, 'releasedPricingRuns', 0, 'remainingHold', v_hold, 'existing', true);
 END IF;
 IF c.status <> 'draft' OR c.invoice_number IS NOT NULL THEN RAISE EXCEPTION 'invoice_draft_void_not_draft' USING ERRCODE = '55000'; END IF;
 -- Ett rättat underlag avgörs i sin uppgift, som också följer upp omräkningen.
 IF gridex_billing_source.open_correction_reason_v1(p_company_id, u.id) IS NOT NULL THEN RAISE EXCEPTION 'invoice_draft_void_use_task' USING ERRCODE = '55000'; END IF;
 PERFORM gridex_invoice_groups.lock_period(p_company_id, to_char(make_date(u.underlay_year, u.underlay_month, 1), 'YYYY-MM'));
 IF EXISTS (SELECT FROM public.billing_period_locks l WHERE (l.company_id, l.billing_year, l.billing_month) = (p_company_id, u.underlay_year, u.underlay_month)
    AND l.status IN ('locked','exported','closed'))
  OR EXISTS (SELECT FROM public.price_period_locks l WHERE l.company_id = p_company_id AND l.status = 'locked' AND l.lock_scope IN ('billing_period','invoice_export')
    AND l.billing_month = to_char(make_date(u.underlay_year, u.underlay_month, 1), 'YYYY-MM')) THEN
  RAISE EXCEPTION 'invoice_group_issue_period_locked' USING ERRCODE = '55000';
 END IF;
 PERFORM gridex_billing_source.void_single_draft_v1(c, u, p_actor_user_id, v_reason, 'invoice_draft_voided', NULL, v_at);
 v_hold := gridex_billing_source.underlay_finance_hold_v1(p_company_id, u.id);
 -- Priset släpps bara när ingen annan faktura eller export använder det. Beräkningen och dess bevis finns kvar.
 IF v_hold = 'locked' THEN
  -- gridex_lock_pricing_run tar priset före underlaget. Avbryt hela makuleringen vid konkurrens, även om priset redan är låst.
  PERFORM FROM public.pricing_runs p WHERE (p.company_id, p.billing_underlay_id) = (p_company_id, u.id)
   AND p.status = 'locked' ORDER BY p.id FOR UPDATE NOWAIT;
  PERFORM set_config('app.gridex_pricing_maintenance', 'on', true);
  UPDATE public.pricing_runs p SET status = 'superseded', metadata = coalesce(p.metadata, '{}'::jsonb)
    || jsonb_build_object('draftRelease', jsonb_build_object('at', v_at, 'by', p_actor_user_id, 'invoiceId', c.id))
   WHERE (p.company_id, p.billing_underlay_id) = (p_company_id, u.id) AND p.status = 'locked';
  GET DIAGNOSTICS v_released = ROW_COUNT;
  PERFORM set_config('app.gridex_pricing_maintenance', '', true);
  v_hold := gridex_billing_source.underlay_finance_hold_v1(p_company_id, u.id);
 END IF;
 RETURN jsonb_build_object('invoiceId', c.id, 'releasedPricingRuns', v_released, 'remainingHold', v_hold, 'existing', false);
END $$;
REVOKE ALL ON FUNCTION public.gridex_void_invoice_draft_v1(uuid, uuid, uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_void_invoice_draft_v1(uuid, uuid, uuid, text) TO service_role;

DO $patch$
DECLARE item record; def text := pg_get_functiondef('public.gridex_release_corrected_underlay_v1(uuid,uuid,uuid,uuid,text,text,boolean)'::regprocedure);
 first_part constant text := E'   IF EXISTS(SELECT FROM gridex_invoice_groups.drafts g WHERE (g.company_id,g.invoice_id)=(p_company_id,c.id))\n';
 next_part constant text := E'   v_count:=v_count+1;\n  END LOOP;\n  IF v_count=0 AND EXISTS(SELECT FROM gridex_billing_source.grouped_invoice_status_v1(';
 old_part text;
 releasing constant text := '  PERFORM set_config(''app.gridex_pricing_maintenance'',''on'',true);';
BEGIN
 IF array_length(string_to_array(def, first_part), 1) IS DISTINCT FROM 2 OR array_length(string_to_array(def, next_part), 1) IS DISTINCT FROM 2 THEN
  RAISE EXCEPTION 'invoice_draft_void_predecessor_changed'; END IF;
 old_part := first_part || split_part(split_part(def, first_part, 2), next_part, 1);
 -- Den flyttade delen ska vara exakt den som kopierades hit.
 IF encode(sha256(convert_to(old_part, 'UTF8')), 'hex') <> '8ec8a9e6aba7b356ccf05b7a179759fc112baadb48d9b9e967264b9060801cbf' THEN RAISE EXCEPTION 'invoice_draft_void_predecessor_changed'; END IF;
 -- Rättelsen tar också underlaget först. Samma konflikt ska lämna hela uppgiften oförändrad.
 IF array_length(string_to_array(def, releasing), 1) IS DISTINCT FROM 2 THEN
  RAISE EXCEPTION 'invoice_draft_void_predecessor_changed'; END IF;
 def := replace(def, releasing, $prices$  PERFORM FROM public.pricing_runs p WHERE (p.company_id, p.billing_underlay_id) = (p_company_id, u.id)
   AND p.status = 'locked' ORDER BY p.id FOR UPDATE NOWAIT;
$prices$ || releasing);
 EXECUTE replace(def, old_part, E'   PERFORM gridex_billing_source.void_single_draft_v1(c,u,p_actor_user_id,v_reason,v_correction,v_task.id,v_at);\n');

 def := pg_get_functiondef('public.gridex_void_invoice_fee_group_draft_v1(uuid,uuid,uuid,text,text)'::regprocedure);
 FOR item IN SELECT * FROM (VALUES
  (' reason_value text := nullif(btrim(p_reason), '''');', ' reason_value text := nullif(btrim(p_reason), ''''); fee_locked boolean;'),
  (E' IF fee_runs = ''{}'' THEN RAISE EXCEPTION ''invoice_group_void_not_needed'' USING ERRCODE = ''23514''; END IF;\n',
   E' -- Utan låst avgift släpps alla priser i utkastet, så att hela månaden kan räknas om.\n fee_locked := fee_runs <> ''{}'';\n IF NOT fee_locked THEN fee_runs := runs; END IF;\n' ||
   $prices$ BEGIN
  PERFORM FROM public.pricing_runs r WHERE r.company_id = p_company_id AND r.id = ANY(fee_runs)
   AND r.status = 'locked' ORDER BY r.id FOR UPDATE NOWAIT;
 EXCEPTION WHEN lock_not_available THEN
  RAISE EXCEPTION 'invoice_group_source_busy' USING ERRCODE = '55P03';
 END;
$prices$),
  ('jsonb_build_object(''invoiceFeeRelease'',', 'jsonb_build_object(CASE WHEN fee_locked THEN ''invoiceFeeRelease'' ELSE ''draftRelease'' END,'),
  ('''invoice_group.fee_draft_voided''', 'CASE WHEN fee_locked THEN ''invoice_group.fee_draft_voided'' ELSE ''invoice_group.draft_voided'' END')
 ) AS p(before, after) LOOP
  IF array_length(string_to_array(def, item.before), 1) IS DISTINCT FROM 2 THEN RAISE EXCEPTION 'invoice_draft_void_predecessor_changed' USING DETAIL = item.before; END IF;
  def := replace(def, item.before, item.after);
 END LOOP;
 EXECUTE def;
END $patch$;
COMMIT;
