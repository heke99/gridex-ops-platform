-- Ånger när en utfärdad faktura täcker både dagar som kunden ska betala (elen före ångern) och ångrade dagar.
--
-- 1. Uppgiften och kreditdialogen säger vilket belopp som ska krediteras, räknat ur fakturans egna rader.
-- 2. Krediteras hela fakturan i stället kan dagarna före ångern faktureras om. Mätvärdena låg kvar på den ångrade delen av
--    leveransen eftersom de ingick i ett underlag när ersättningen beslutades, och omfaktureringen nekades alltid.
--    Dubbel fakturering stoppas som förut: fakturan måste vara helt krediterad, den ersätts bara en gång, ett mätvärde
--    ingår i ett underlag i taget och de ångrade dagarna saknar grund för fakturering.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '120s';
SET LOCAL check_function_bodies = on;

CREATE FUNCTION pg_temp.withdrawn_invoice_patch(p_function regprocedure, p_anchor text, p_replacement text) RETURNS void
LANGUAGE plpgsql AS $f$
DECLARE definition text := pg_get_functiondef(p_function);
BEGIN
  IF length(definition) - length(replace(definition, p_anchor, '')) <> length(p_anchor) THEN
    RAISE EXCEPTION 'withdrawn_invoice_anchor_missing:%:%', p_function, left(p_anchor, 60) USING ERRCODE = '55000';
  END IF;
  EXECUTE replace(definition, p_anchor, p_replacement);
END
$f$;

-- Vad som ska krediteras på en faktura när kunden har ångrat avtalet och bara betalar elen före ångern. NULL när det inte gäller
-- fakturan. Energiraderna är samma rader som tas ut på en faktura för bara de dagarna (consumptionCorrectionSettlement.ts).
CREATE FUNCTION gridex_billing_source.withdrawal_credit_advice_v1(p_company_id uuid, p_invoice_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $f$
DECLARE
  v_invoice public.customer_invoices%rowtype;
  v_settlement public.customer_withdrawal_settlements%rowtype;
  v_underlay public.billing_underlays%rowtype;
  v_until timestamptz;
  v_to date;
  v_run uuid;
  v_kwh numeric;
  v_spot numeric;
  v_line record;
  v_share numeric;
  v_keep numeric;
  v_part numeric;
  v_vat numeric;
  v_credit numeric := 0;
  v_left numeric;
  v_lines jsonb := '[]'::jsonb;
BEGIN
  SELECT * INTO v_invoice FROM public.customer_invoices i WHERE (i.company_id, i.id) = (p_company_id, p_invoice_id);
  IF NOT FOUND OR v_invoice.status NOT IN ('issued', 'sent', 'paid', 'overdue') OR coalesce(v_invoice.amount_inc_vat, 0) <= 0 THEN RETURN NULL; END IF;
  SELECT s.* INTO v_settlement FROM public.customer_withdrawal_settlements s
   WHERE s.company_id = p_company_id AND s.customer_id = v_invoice.customer_id AND s.status = 'charge' AND v_invoice.created_at <= s.decided_at
     AND s.contract_id IN (SELECT k.contract_id FROM gridex_invoice_groups.credit_invoice_contracts_v1(p_company_id, p_invoice_id) k)
   ORDER BY s.decided_at, s.id LIMIT 1;
  IF NOT FOUND THEN RETURN NULL; END IF;
  v_until := v_settlement.received_on::timestamp AT TIME ZONE 'Europe/Stockholm';
  v_to := v_settlement.received_on - 1;
  -- En samlingsfaktura krediteras alltid hel.
  IF v_invoice.source_system = 'invoice_group_v1' THEN
    RETURN jsonb_build_object('kind', 'consolidated', 'deliveredTo', v_to);
  END IF;

  SELECT * INTO v_underlay FROM public.billing_underlays u WHERE (u.company_id, u.id) = (p_company_id, v_invoice.billing_underlay_id);
  SELECT e.pricing_run_id INTO v_run FROM public.invoice_export_items e WHERE (e.company_id, e.id) = (p_company_id, v_invoice.invoice_export_item_id);
  IF v_underlay.id IS NULL OR v_run IS NULL OR v_underlay.energy_direction IS DISTINCT FROM 'consumption' OR v_underlay.settlement_type IS DISTINCT FROM 'invoice' THEN
    RETURN NULL;
  END IF;
  SELECT sum(i.quantity_kwh) FILTER (WHERE i.period_end <= v_until) / nullif(sum(i.quantity_kwh), 0) INTO v_kwh
    FROM public.billing_underlay_items i WHERE (i.company_id, i.billing_underlay_id) = (p_company_id, v_underlay.id);
  SELECT sum(e.amount_ex_vat) FILTER (WHERE e.metering_interval_end <= v_until) / nullif(sum(e.amount_ex_vat), 0) INTO v_spot
    FROM public.pricing_interval_evidence e WHERE (e.company_id, e.pricing_run_id) = (p_company_id, v_run) AND e.energy_direction = 'consumption';
  IF (v_underlay.payload->>'billing_period_start_instant')::timestamptz >= v_until THEN v_kwh := 0; v_spot := NULL;
  ELSIF (v_underlay.payload->>'billing_period_end_instant')::timestamptz <= v_until THEN v_kwh := 1; v_spot := NULL;
  -- En uppskattad period saknar mätvärden att dela upp. Beloppet kan inte räknas ut här.
  ELSIF NOT EXISTS (SELECT FROM public.billing_underlay_items i WHERE (i.company_id, i.billing_underlay_id) = (p_company_id, v_underlay.id)) THEN RETURN NULL;
  END IF;

  FOR v_line IN
    SELECT b.basis_line_id AS id, b.basis_ex AS ex, b.basis_vat_rate AS vat_rate, b.basis_ex + coalesce(c.ex, 0) AS left_ex, b.basis_vat + coalesce(c.vat, 0) AS left_vat,
      l.line_type, l.metadata, lower(concat_ws(' ', l.metadata->>'calculation_type', l.metadata->>'input_unit')) AS signature
    FROM gridex_invoice_groups.single_credit_basis_v1(p_company_id, p_invoice_id) b
    JOIN public.customer_invoice_lines l ON (l.company_id, l.id) = (p_company_id, b.basis_line_id)
    LEFT JOIN LATERAL (SELECT sum(x.amount_ex_vat) AS ex, sum(x.vat_amount) AS vat FROM gridex_invoice_groups.single_credit_note_lines x WHERE x.original_line_id = b.basis_line_id) c ON true
    ORDER BY b.basis_sort_order, b.basis_line_id
  LOOP
    -- Ersättning till kunden är kundens och krediteras inte.
    CONTINUE WHEN v_line.ex = 0 OR v_line.line_type = 'manual_compensation';
    v_share := CASE
      WHEN v_line.line_type = 'base_price' THEN CASE WHEN v_line.metadata->>'price_basis' = 'interval_weighted' THEN coalesce(v_spot, v_kwh) ELSE v_kwh END
      WHEN v_line.signature LIKE '%percent%' THEN coalesce(v_spot, v_kwh)
      WHEN v_line.signature LIKE '%kwh%' THEN v_kwh
      ELSE 0 END;
    v_keep := round(v_line.ex * coalesce(v_share, 0), 2);
    v_part := abs(v_line.left_ex) - abs(v_keep);
    CONTINUE WHEN v_part <= 0;
    -- Samma öresregel som när kreditnotan utfärdas.
    v_vat := CASE WHEN v_part = abs(v_line.left_ex) THEN abs(v_line.left_vat) ELSE least(round(v_part * v_line.vat_rate, 2), abs(v_line.left_vat)) END;
    v_credit := v_credit + sign(v_line.ex) * (v_part + v_vat);
    v_lines := v_lines || jsonb_build_object('lineId', v_line.id, 'amountExVat', v_part::numeric(14,2)::text);
  END LOOP;
  SELECT v_invoice.amount_inc_vat + coalesce(sum(n.amount_inc_vat), 0) INTO v_left FROM gridex_invoice_groups.single_credit_notes n
   WHERE (n.company_id, n.original_invoice_id) = (p_company_id, p_invoice_id);
  -- En ersättning på fakturan är större än elen före ångern: personalen avgör beloppet.
  IF v_credit > v_left THEN RETURN NULL; END IF;
  RETURN jsonb_build_object('kind', CASE WHEN v_credit <= 0 THEN 'none' WHEN v_credit = v_left THEN 'full' ELSE 'partial' END, 'deliveredTo', v_to,
    'creditIncVat', greatest(v_credit, 0)::numeric(14,2)::text, 'keepIncVat', (v_left - greatest(v_credit, 0))::numeric(14,2)::text, 'lines', v_lines);
EXCEPTION WHEN sqlstate '55000' THEN
  -- Raderna går inte att kreditera här (single_credit_basis_v1).
  RETURN NULL;
END
$f$;

CREATE FUNCTION public.gridex_withdrawal_credit_advice_v1(p_company_id uuid, p_invoice_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $f$
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' THEN RAISE EXCEPTION 'withdrawal_credit_advice_forbidden' USING ERRCODE = '42501'; END IF;
  RETURN gridex_billing_source.withdrawal_credit_advice_v1(p_company_id, p_invoice_id);
END
$f$;

-- Texten i uppgiften "Kreditera efter ånger". Utan ett säkert belopp gäller den gamla texten.
CREATE FUNCTION gridex_billing_source.withdrawal_credit_text_v1(p_company_id uuid, p_invoice_id uuid, p_otherwise text) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $f$
  SELECT coalesce((SELECT CASE a->>'kind'
      WHEN 'partial' THEN 'Gör en delkredit på ' || replace(a->>'creditIncVat', '.', ',') || ' kr inkl. moms. Då återstår ' || replace(a->>'keepIncVat', '.', ',')
        || ' kr för elen till och med ' || (a->>'deliveredTo') || ', som kunden ska betala. Krediteras hela fakturan måste de dagarna faktureras om.'
      WHEN 'full' THEN 'Kreditera hela fakturan, ' || replace(a->>'creditIncVat', '.', ',') || ' kr inkl. moms. Den innehåller ingen el till och med ' || (a->>'deliveredTo') || ', som är det kunden ska betala.'
      WHEN 'consolidated' THEN 'Kreditera hela samlingsfakturan och fakturera sedan om den. För det ångrade avtalet tas då bara elen till och med ' || (a->>'deliveredTo') || ' med.'
      END FROM (SELECT gridex_billing_source.withdrawal_credit_advice_v1(p_company_id, p_invoice_id) AS a) x), p_otherwise)
$f$;

SELECT pg_temp.withdrawn_invoice_patch('gridex_billing_source.refund_withdrawn_contract_v1(uuid,uuid,uuid,uuid)',
$a$'fakturan. Kreditera det som kunden inte ska betala: '||CASE WHEN v_exact THEN 'avtalets del av samlingsfakturan.' ELSE 'allt utom elen före ångern.' END$a$,
$b$'fakturan. '||CASE WHEN v_exact THEN 'Kreditera det som kunden inte ska betala: avtalets del av samlingsfakturan.'
          ELSE gridex_billing_source.withdrawal_credit_text_v1(p_company_id,i.id,'Kreditera det som kunden inte ska betala: allt utom elen före ångern.') END$b$);
SELECT pg_temp.withdrawn_invoice_patch('gridex_billing_source.open_withdrawn_file_invoice_tasks_v1(uuid,uuid)',
$a$om den är betald. Kreditera det som kunden inte ska betala. '$a$,
$b$om den är betald. ' || gridex_billing_source.withdrawal_credit_text_v1(p_company, v_invoice.id, 'Kreditera det som kunden inte ska betala.') || ' '$b$);
SELECT pg_temp.withdrawn_invoice_patch('public.gridex_decide_withdrawal_settlement_v1(uuid,uuid,uuid,text,text,uuid)',
$a$' Kreditera andra avgifter än elen på redan utfärdade fakturor: '$a$,
$b$' Kreditera allt utom den elen på redan utfärdade fakturor. Beloppet står under Kreditera eller rätta fakturan på varje faktura: '$b$);

-- Före omfaktureringen: mätvärdena för dagarna före ångern flyttas från den ångrade delen av leveransen till den godkända, så att de
-- kan prövas på nytt. Beslutet om ersättning gör samma flytt för värden som ingen faktura hade tagit. Svarar NULL när fakturans
-- avtal inte är ångrat med ersättning.
CREATE FUNCTION public.gridex_prepare_withdrawn_rebill_v1(p_company_id uuid, p_actor_user_id uuid, p_underlay_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $f$
DECLARE
  v_underlay public.billing_underlays%rowtype;
  v_settlement public.customer_withdrawal_settlements%rowtype;
  v_approved public.customer_supply_periods%rowtype;
  v_until timestamptz;
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role'
    OR public.gridex_actor_has_company_permission(p_actor_user_id, p_company_id, 'billing_adjustment.full_credit_decide') IS NOT TRUE THEN
    RAISE EXCEPTION 'invoice_rebill_forbidden' USING ERRCODE = '42501';
  END IF;
  -- Samma lås som underlagsskrivaren och omfaktureringen.
  PERFORM pg_advisory_xact_lock(hashtextextended(p_company_id::text || ':billing-underlay-batch', 0));
  SELECT * INTO v_underlay FROM public.billing_underlays u WHERE (u.company_id, u.id) = (p_company_id, p_underlay_id) FOR SHARE;
  IF NOT FOUND THEN RETURN NULL; END IF;
  SELECT * INTO v_settlement FROM public.customer_withdrawal_settlements s
   WHERE (s.company_id, s.contract_id, s.status) = (p_company_id, coalesce(v_underlay.customer_contract_id, v_underlay.contract_id), 'charge') FOR SHARE;
  IF NOT FOUND OR v_settlement.charge_period_id IS NULL OR v_settlement.charge_period_id = v_underlay.supply_period_id THEN RETURN NULL; END IF;
  SELECT * INTO v_approved FROM public.customer_supply_periods p WHERE (p.company_id, p.id, p.customer_id, p.metering_point_id)
    = (p_company_id, v_settlement.charge_period_id, v_underlay.customer_id, v_underlay.metering_point_id);
  IF NOT FOUND THEN RETURN NULL; END IF;
  v_until := v_settlement.received_on::timestamp AT TIME ZONE 'Europe/Stockholm';

  IF gridex_billing_source.underlay_is_fully_credited_v1(p_company_id, p_underlay_id) AND NOT gridex_billing_source.is_rebilled_underlay_v1(p_company_id, p_underlay_id) THEN
    WITH moved AS (
      UPDATE public.normalized_metering_values n SET supply_period_id = v_approved.id, billing_status = 'pending_match', billing_gate_status = 'pending_match',
        billing_gate_reasons = '[]'::jsonb, billing_gate_snapshot = '{}'::jsonb, updated_at = now()
      WHERE n.company_id = p_company_id AND n.metering_point_id = v_approved.metering_point_id AND n.supply_period_id = v_underlay.supply_period_id
        AND n.revision_status = 'current' AND n.period_start >= v_approved.market_start_at AND n.period_end <= v_until
        AND EXISTS (SELECT FROM public.billing_underlay_items i WHERE (i.company_id, i.billing_underlay_id, i.source_normalized_metering_value_id) = (p_company_id, p_underlay_id, n.id))
        -- Ett värde som ett annat, inte krediterat underlag har tagit rörs inte.
        AND NOT EXISTS (SELECT FROM gridex_billing_source.billed_meter_values b WHERE b.company_id = p_company_id AND b.source_kind = 'normalized_metering_value' AND b.source_value_id = n.id AND b.underlay_id <> p_underlay_id)
      RETURNING n.source_metering_value_id)
    UPDATE public.metering_values m SET supply_period_id = v_approved.id, billing_status = 'pending_match', billing_gate_status = 'pending_match',
      billing_gate_reasons = '[]'::jsonb, billing_gate_snapshot = '{}'::jsonb
    WHERE m.company_id = p_company_id AND m.id IN (SELECT source_metering_value_id FROM moved);
  END IF;
  RETURN jsonb_build_object('chargePeriodId', v_approved.id, 'deliveredTo', v_settlement.received_on - 1, 'recheck', coalesce((
    SELECT jsonb_agg(n.source_metering_value_id ORDER BY n.period_start) FROM public.normalized_metering_values n
    WHERE n.company_id = p_company_id AND n.supply_period_id = v_approved.id AND n.revision_status = 'current'
      AND n.billing_gate_status = 'pending_match' AND n.billing_gate_snapshot = '{}'::jsonb AND n.source_metering_value_id IS NOT NULL), '[]'::jsonb));
END
$f$;

-- Bara den godkända delen före ångern får faktureras om. Allt annat på ett ångrat avtal nekas som förut.
SELECT pg_temp.withdrawn_invoice_patch('public.gridex_rebill_underlays_v1(uuid,uuid,text,uuid,uuid,text,jsonb)',
$a$    if gridex_billing_source.withdrawn_period_not_billed_v1(p_company_id, coalesce(v_original.customer_contract_id, v_original.contract_id), v_original.supply_period_id)
      or$a$,
$b$    if (gridex_billing_source.withdrawn_period_not_billed_v1(p_company_id, coalesce(v_original.customer_contract_id, v_original.contract_id), v_original.supply_period_id)
        and not (p_invoice_id is not null and exists (select from public.customer_withdrawal_settlements w
          where (w.company_id, w.contract_id, w.status) = (p_company_id, coalesce(v_original.customer_contract_id, v_original.contract_id), 'charge') and w.charge_period_id is not null
            and not exists (select from jsonb_array_elements(p_commands) c
              cross join lateral jsonb_array_elements(case when jsonb_typeof(c.value->'stores') = 'array' then c.value->'stores' else '[null]'::jsonb end) s
              where (c.value->>'originalUnderlayId')::uuid = v_original_id and s.value#>>'{underlay,supply_period_id}' is distinct from w.charge_period_id::text))))
      or$b$);

-- De ångrade dagarna på den ersatta fakturan prövas om och stannar. Annars såg de ut som klara att fakturera och stoppade månadens körning.
SELECT pg_temp.withdrawn_invoice_patch('public.gridex_rebill_underlays_v1(uuid,uuid,text,uuid,uuid,text,jsonb)',
$a$    delete from gridex_billing_source.billed_meter_values m where (m.company_id, m.underlay_id) = (p_company_id, v_original_id);
$a$,
$b$    delete from gridex_billing_source.billed_meter_values m where (m.company_id, m.underlay_id) = (p_company_id, v_original_id);
    if gridex_billing_source.withdrawn_period_not_billed_v1(p_company_id, coalesce(v_original.customer_contract_id, v_original.contract_id), v_original.supply_period_id) then
      with withdrawn as (
        update public.normalized_metering_values n set billing_status = 'pending_match', billing_gate_status = 'pending_match', billing_gate_reasons = '[]'::jsonb,
          billing_gate_snapshot = '{}'::jsonb, updated_at = now()
        where n.company_id = p_company_id and n.supply_period_id = v_original.supply_period_id and n.revision_status = 'current'
          and exists (select from public.billing_underlay_items i where (i.company_id, i.billing_underlay_id, i.source_normalized_metering_value_id) = (p_company_id, v_original_id, n.id))
        returning n.source_metering_value_id)
      update public.metering_values m set billing_status = 'pending_match', billing_gate_status = 'pending_match', billing_gate_reasons = '[]'::jsonb, billing_gate_snapshot = '{}'::jsonb
      where m.company_id = p_company_id and m.id in (select source_metering_value_id from withdrawn);
    end if;
$b$);

REVOKE ALL ON FUNCTION gridex_billing_source.withdrawal_credit_advice_v1(uuid,uuid), gridex_billing_source.withdrawal_credit_text_v1(uuid,uuid,text) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.gridex_withdrawal_credit_advice_v1(uuid,uuid), public.gridex_prepare_withdrawn_rebill_v1(uuid,uuid,uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_withdrawal_credit_advice_v1(uuid,uuid), public.gridex_prepare_withdrawn_rebill_v1(uuid,uuid,uuid) TO service_role;
DROP FUNCTION pg_temp.withdrawn_invoice_patch(regprocedure, text, text);
COMMIT;
