-- FK-12 P7 (ägarbeslut 2026-12-19 punkt 8): avstämning av en preliminär faktura.
--
-- När slutvärdena för en låst, uppskattad period kommer sparas avstämningen som ett
-- par i samma transaktion:
--   * kreditbenet (credit_preliminary) krediterar exakt den utfärdade preliminära
--     fakturans sparade rader i public.customer_invoice_lines, alltså de redan kapade
--     beloppen. Benet binds till fakturan, antalet rader och en sha256 över raderna.
--     Prisberäkningen (lib/pricing/engine.ts) läser raderna och vänder tecknet; den
--     räknar aldrig om krediten ur prislistan.
--   * slutfakturan (charge_final) är ett vanligt underlag med de slutliga, kvalificerade
--     mätvärdena. Det sparas genom public.gridex_store_billing_underlay med alla dess
--     källvakter och prissätts om i sin helhet med rabatten kapad igen.
--
-- Tidigare stannade avstämningen i needs_review tills någon kopplade fakturans rader
-- manuellt. Raderna sparas nu vid utskick (FK-03, 20261219280000), så motorn hittar
-- fakturan själv. En preliminär faktura som redan har en kreditnota (enskild kredit)
-- krediteras inte en gång till här.
--
-- Bolagsisolering: original, faktura, rader och båda benen läses och skrivs bara
-- inom p_company_id. Funktionen kan bara anropas av service_role.
BEGIN;

CREATE FUNCTION public.gridex_store_preliminary_reconciliation_v1(
  p_company_id uuid,
  p_original_underlay_id uuid,
  p_invoice_id uuid,
  p_charge jsonb,
  p_actor_user_id uuid DEFAULT NULL
) RETURNS jsonb
  LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
DECLARE
  original public.billing_underlays%ROWTYPE;
  invoice public.customer_invoices%ROWTYPE;
  existing public.billing_underlays%ROWTYPE;
  charge jsonb := p_charge->'underlay';
  charge_items jsonb := p_charge->'items';
  totals record;
  start_at timestamptz;
  end_at timestamptz;
  charge_id uuid;
  credit_id uuid;
BEGIN
  IF coalesce(current_setting('role', true), '') <> 'service_role' AND current_user <> 'service_role'
    AND session_user <> 'service_role' THEN
    RAISE EXCEPTION 'service_role_required' USING ERRCODE = '42501';
  END IF;
  IF p_company_id IS NULL OR p_original_underlay_id IS NULL OR p_invoice_id IS NULL
    OR jsonb_typeof(charge) IS DISTINCT FROM 'object' OR jsonb_typeof(charge_items) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'preliminary_reconciliation_input_invalid' USING ERRCODE = '22023';
  END IF;
  -- Samma lås som underlagsskrivaren: avstämningen och månadens underlag serialiseras.
  PERFORM pg_advisory_xact_lock(hashtextextended(p_company_id::text || ':billing-underlay-batch', 0));

  SELECT * INTO original FROM public.billing_underlays u
  WHERE (u.company_id, u.id) = (p_company_id, p_original_underlay_id) FOR SHARE;
  IF NOT FOUND OR original.energy_direction IS DISTINCT FROM 'consumption'
    OR original.source_system NOT IN ('consumption_estimate', 'normalized_metering_values+consumption_estimate')
    OR NOT (original.payload ? 'estimate') THEN
    RAISE EXCEPTION 'preliminary_reconciliation_original_invalid' USING ERRCODE = '23514';
  END IF;
  start_at := (original.payload->>'billing_period_start_instant')::timestamptz;
  end_at := (original.payload->>'billing_period_end_instant')::timestamptz;
  IF start_at IS NULL OR end_at IS NULL OR end_at <= start_at THEN
    RAISE EXCEPTION 'preliminary_reconciliation_original_invalid' USING ERRCODE = '23514';
  END IF;
  -- En öppen månad räknas om med slutvärdena i stället; bara en låst period stäms av.
  IF NOT EXISTS (SELECT FROM public.billing_period_locks l
                 WHERE (l.company_id, l.billing_year, l.billing_month) = (p_company_id, original.underlay_year, original.underlay_month)
                   AND l.status IN ('locked', 'exported', 'closed')) THEN
    RAISE EXCEPTION 'preliminary_reconciliation_month_open' USING ERRCODE = '55000';
  END IF;

  SELECT * INTO invoice FROM public.customer_invoices i
  WHERE (i.company_id, i.id) = (p_company_id, p_invoice_id) FOR SHARE;
  IF NOT FOUND OR invoice.billing_underlay_id IS DISTINCT FROM original.id
    OR invoice.customer_id IS DISTINCT FROM original.customer_id
    OR invoice.status NOT IN ('issued', 'sent', 'paid', 'overdue')
    OR invoice.source_system IN ('invoice_group_v1', 'invoice_price_series_test_v1')
    OR coalesce(invoice.amount_inc_vat, 0) <= 0 OR nullif(btrim(invoice.invoice_number), '') IS NULL THEN
    RAISE EXCEPTION 'preliminary_reconciliation_invoice_invalid' USING ERRCODE = '23514';
  END IF;
  IF EXISTS (SELECT FROM gridex_invoice_groups.single_credit_notes n
             WHERE (n.company_id, n.original_invoice_id) = (p_company_id, invoice.id)) THEN
    RAISE EXCEPTION 'preliminary_reconciliation_invoice_already_credited' USING ERRCODE = '23505';
  END IF;

  -- Raderna är verifikationen: hela ören, brutto = netto + moms och summan lika med fakturan.
  SELECT count(*) AS n,
    coalesce(sum(l.amount_ex_vat), 0) AS ex, coalesce(sum(l.vat_amount), 0) AS vat,
    coalesce(sum(l.amount_inc_vat), 0) AS inc,
    bool_and(l.amount_ex_vat IS NOT NULL AND l.vat_amount IS NOT NULL AND l.amount_inc_vat IS NOT NULL
      AND l.vat_rate IS NOT NULL AND l.amount_ex_vat = round(l.amount_ex_vat, 2)
      AND l.vat_amount = round(l.vat_amount, 2) AND l.amount_inc_vat = l.amount_ex_vat + l.vat_amount) AS whole,
    encode(sha256(convert_to(coalesce(jsonb_agg(jsonb_build_array(l.id, l.line_type, l.quantity, l.unit, l.unit_price,
      l.amount_ex_vat, l.vat_rate, l.vat_amount, l.amount_inc_vat) ORDER BY l.sort_order, l.id), '[]'::jsonb)::text, 'UTF8')), 'hex') AS sha
  INTO totals
  FROM public.customer_invoice_lines l WHERE (l.company_id, l.invoice_id) = (p_company_id, invoice.id);
  IF totals.n = 0 OR totals.whole IS NOT TRUE OR totals.inc <> invoice.amount_inc_vat
    OR (invoice.amount_ex_vat IS NOT NULL AND totals.ex <> invoice.amount_ex_vat)
    OR (invoice.vat_amount IS NOT NULL AND totals.vat <> invoice.vat_amount) THEN
    RAISE EXCEPTION 'preliminary_reconciliation_invoice_lines_required' USING ERRCODE = '23514';
  END IF;

  IF charge->>'source_system' IS DISTINCT FROM 'consumption_estimate_reconciliation'
    OR charge->>'energy_direction' IS DISTINCT FROM 'consumption' OR charge->>'settlement_type' IS DISTINCT FROM 'invoice'
    OR charge->>'status' IS DISTINCT FROM 'validated' OR charge->>'readiness_status' IS DISTINCT FROM 'ready'
    OR charge#>>'{payload,reconciliation_of}' IS DISTINCT FROM original.id::text
    OR charge#>>'{payload,reconciliation_role}' IS DISTINCT FROM 'charge_final'
    OR charge#>>'{payload,credited_invoice_id}' IS DISTINCT FROM invoice.id::text
    OR charge->>'customer_id' IS DISTINCT FROM original.customer_id::text
    OR charge->>'metering_point_id' IS DISTINCT FROM original.metering_point_id::text
    OR charge->>'supply_period_id' IS DISTINCT FROM original.supply_period_id::text
    OR charge->>'contract_id' IS DISTINCT FROM original.contract_id::text
    OR (charge->>'billing_period_start')::timestamptz IS DISTINCT FROM start_at
    OR (charge->>'billing_period_end')::timestamptz IS DISTINCT FROM end_at
    OR (charge->>'underlay_year')::integer * 12 + (charge->>'underlay_month')::integer
       <= original.underlay_year * 12 + original.underlay_month THEN
    RAISE EXCEPTION 'preliminary_reconciliation_charge_invalid' USING ERRCODE = '22023';
  END IF;

  -- Omkörning: ett sparat par ska vara exakt samma faktura och samma rader.
  FOR existing IN SELECT * FROM public.billing_underlays u
    WHERE u.company_id = p_company_id AND u.payload->>'reconciliation_of' = original.id::text ORDER BY u.id LOOP
    IF existing.payload->>'reconciliation_role' = 'credit_preliminary'
      AND existing.payload->>'credited_invoice_id' = invoice.id::text
      AND existing.payload->>'credited_lines_sha256' = totals.sha AND credit_id IS NULL
      AND existing.underlay_year = (charge->>'underlay_year')::integer
      AND existing.underlay_month = (charge->>'underlay_month')::integer THEN
      credit_id := existing.id;
    ELSIF existing.payload->>'reconciliation_role' = 'charge_final'
      AND existing.payload->>'credited_invoice_id' = invoice.id::text
      AND existing.underlay_year = (charge->>'underlay_year')::integer
      AND existing.underlay_month = (charge->>'underlay_month')::integer THEN
      NULL; -- Slutfakturans skrivare avgör själv om källan är oförändrad.
    ELSE
      RAISE EXCEPTION 'preliminary_reconciliation_conflict' USING ERRCODE = '23505';
    END IF;
  END LOOP;

  charge_id := public.gridex_store_billing_underlay(p_company_id, charge, charge_items, p_actor_user_id);

  IF credit_id IS NULL THEN
    credit_id := gridex_billing_source.gridex_store_billing_underlay_before_source_v2(p_company_id, jsonb_build_object(
      'customer_id', original.customer_id, 'site_id', original.site_id, 'customer_site_id', original.customer_site_id,
      'metering_point_id', original.metering_point_id, 'supply_period_id', original.supply_period_id,
      'contract_id', original.contract_id, 'pricing_snapshot_id', original.pricing_snapshot_id,
      'price_plan_id', original.price_plan_id, 'price_plan_version_id', original.price_plan_version_id,
      'price_book_id', original.price_book_id, 'contract_price_snapshot_id', original.contract_price_snapshot_id,
      'campaign_id', original.campaign_id, 'price_area', original.price_area,
      'energy_direction', 'consumption_correction', 'settlement_type', 'credit_invoice',
      'underlay_year', (charge->>'underlay_year')::integer, 'underlay_month', (charge->>'underlay_month')::integer,
      'billing_period_start', start_at, 'billing_period_end', end_at,
      'status', 'validated', 'readiness_status', 'ready', 'readiness_issues', '[]'::jsonb,
      'total_kwh', original.total_kwh, 'currency', original.currency,
      'source_system', 'consumption_estimate_reconciliation', 'source_meter_value_count', 0, 'missing_values_count', 0,
      'validated_at', clock_timestamp(), 'pricing_snapshot', original.pricing_snapshot,
      'payload', jsonb_build_object(
        'reconciliation_of', original.id, 'reconciliation_role', 'credit_preliminary',
        'reconciled_month', to_char(make_date(original.underlay_year, original.underlay_month, 1), 'YYYY-MM'),
        'credited_invoice_id', invoice.id, 'credited_invoice_number', invoice.invoice_number,
        'credited_line_count', totals.n, 'credited_lines_sha256', totals.sha,
        'energy_direction', 'consumption_correction', 'settlement_type', 'credit_invoice')
    ), '[]'::jsonb, p_actor_user_id);
  END IF;

  RETURN jsonb_build_object('creditUnderlayId', credit_id, 'chargeUnderlayId', charge_id,
    'invoiceId', invoice.id, 'creditedLineCount', totals.n, 'creditedLinesSha256', totals.sha);
END $$;

REVOKE ALL ON FUNCTION public.gridex_store_preliminary_reconciliation_v1(uuid, uuid, uuid, jsonb, uuid)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_store_preliminary_reconciliation_v1(uuid, uuid, uuid, jsonb, uuid) TO service_role;

COMMIT;
