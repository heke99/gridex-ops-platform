-- Rättade underlag (20261223820000) och omfakturering, uppskattningar, ångerersättning och avtalsbyten (20261224*) tillsammans.
-- 1. En omfakturering täcker samma dagar som underlaget den ersätter, som ligger kvar som historik för den krediterade fakturan.
--    Den räknas därför inte in i spärren mot två levande underlag, precis som slutregleringen av en preliminär faktura.
--    I stället nekas ett vanligt underlag för en tid som redan faktureras om, helt eller delvis. Spärren i omfaktureringen
--    (20261224999100) gäller åt andra hållet, och båda tar samma lås.
-- 2. Ett ersatt underlag är historik. Det håller inte kvar mätvärden, stoppar inga beslut och räknas inte som fakturerat.
BEGIN;
SET LOCAL lock_timeout = '10s';

ALTER TABLE public.billing_underlays DROP CONSTRAINT billing_underlays_live_period_excl;
ALTER TABLE public.billing_underlays ADD CONSTRAINT billing_underlays_live_period_excl
  EXCLUDE USING gist (metering_point_id WITH =, energy_direction WITH =, (
    CASE
      WHEN billing_period_start IS NOT NULL AND billing_period_end IS NOT NULL THEN daterange(billing_period_start, billing_period_end)
      WHEN underlay_year IS NOT NULL AND underlay_month IS NOT NULL
        THEN daterange(make_date(underlay_year, underlay_month, 1), (make_date(underlay_year, underlay_month, 1) + '1 mon'::interval)::date)
      ELSE NULL::daterange
    END) WITH &&)
  WHERE (status = ANY (ARRAY['pending'::text, 'received'::text, 'validated'::text, 'exported'::text])
    AND billing_block_reason IS DISTINCT FROM 'mixed_e66_multisource_pricing_unqualified'
    AND NOT (source_system = 'consumption_estimate_reconciliation' AND payload ? 'reconciliation_of')
    AND NOT payload ? 'rebill_of');

CREATE OR REPLACE FUNCTION gridex_billing_source.is_live_underlay_v1(u public.billing_underlays) RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path TO 'pg_catalog' AS $$
 SELECT u.status IN ('pending','received','validated','exported')
  AND u.billing_block_reason IS DISTINCT FROM 'mixed_e66_multisource_pricing_unqualified'
  AND NOT (u.source_system='consumption_estimate_reconciliation' AND u.payload ? 'reconciliation_of')
  AND NOT u.payload ? 'rebill_of'
$$;

-- p_existing är det underlag som redan finns för månaden: är det omfakturerat går perioden vidare på sitt eget underlag.
CREATE FUNCTION gridex_billing_source.refuse_rebilled_period_v1(p_company uuid, p_point uuid, p_direction text, p_period tstzmultirange, p_payload jsonb, p_existing uuid) RETURNS void
LANGUAGE plpgsql SET search_path TO 'pg_catalog' AS $$
DECLARE v_rebill uuid;
BEGIN
  IF p_payload ? 'rebill_of' THEN RETURN; END IF;
  SELECT u.id INTO v_rebill FROM public.billing_underlays u
  WHERE u.company_id = p_company AND u.metering_point_id = p_point AND u.energy_direction = p_direction AND u.payload ? 'rebill_of'
    AND u.status IN ('pending', 'received', 'validated', 'exported')
    AND (p_payload->>'reconciliation_of' IS NULL OR u.payload->>'rebill_settles_estimate' IS DISTINCT FROM p_payload->>'reconciliation_of')
    AND NOT gridex_billing_source.is_rebilled_underlay_v1(u.company_id, u.id) AND NOT gridex_billing_source.underlay_is_fully_credited_v1(u.company_id, u.id)
    AND gridex_billing_source.underlay_time_v1(u) && p_period ORDER BY u.id LIMIT 1;
  IF v_rebill IS NULL AND NOT coalesce(p_payload ? 'reconciliation_of', false) AND gridex_billing_source.is_rebilled_underlay_v1(p_company, p_existing) THEN v_rebill := p_existing; END IF;
  IF v_rebill IS NOT NULL THEN
    RAISE EXCEPTION 'billing_source_finalized_underlay_requires_correction' USING ERRCODE = '55000', DETAIL = jsonb_build_object('companyId', p_company,
      'meteringPointId', p_point, 'energyDirection', p_direction, 'underlayId', v_rebill, 'reason', 'rebilled')::text;
  END IF;
END $$;
-- Alla vägar som skapar ett underlag, också import och uppskattning. Ett mottaget meddelande faktureras inte och får sparas.
CREATE FUNCTION gridex_billing_source.guard_rebilled_period_v1() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended(NEW.company_id::text || ':billing-underlay-batch', 0));
  PERFORM gridex_billing_source.refuse_rebilled_period_v1(NEW.company_id, NEW.metering_point_id, NEW.energy_direction, gridex_billing_source.underlay_time_v1(NEW), NEW.payload, NULL);
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION gridex_billing_source.refuse_rebilled_period_v1(uuid,uuid,text,tstzmultirange,jsonb,uuid), gridex_billing_source.guard_rebilled_period_v1()
  FROM PUBLIC, anon, authenticated, service_role;
CREATE TRIGGER billing_underlay_rebilled_period_guard BEFORE INSERT ON public.billing_underlays FOR EACH ROW
  WHEN (NEW.metering_point_id IS NOT NULL AND NEW.source_system IS DISTINCT FROM 'ediel_utilts' AND NEW.status IN ('pending','received','validated','exported') AND NOT coalesce(NEW.payload ? 'rebill_of', false))
  EXECUTE FUNCTION gridex_billing_source.guard_rebilled_period_v1();
CREATE TRIGGER billing_underlay_rebilled_period_update_guard BEFORE UPDATE OF status ON public.billing_underlays FOR EACH ROW
  WHEN (NEW.metering_point_id IS NOT NULL AND NEW.source_system IS DISTINCT FROM 'ediel_utilts' AND NEW.status IN ('validated','exported') AND OLD.status NOT IN ('validated','exported')
    AND NOT coalesce(NEW.payload ? 'rebill_of', false))
  EXECUTE FUNCTION gridex_billing_source.guard_rebilled_period_v1();

-- Mätvärdena i ett ersatt underlag får faktureras i underlaget som ersätter det.
CREATE OR REPLACE FUNCTION gridex_billing_source.billed_meter_values_immutable_v1() RETURNS trigger
LANGUAGE plpgsql SET search_path TO 'pg_catalog' AS $$
BEGIN
  IF TG_OP = 'DELETE' AND (gridex_billing_source.is_rebilled_underlay_v1(OLD.company_id, OLD.underlay_id)
    OR EXISTS (SELECT FROM public.billing_underlays u WHERE (u.company_id, u.id) = (OLD.company_id, OLD.underlay_id)
      AND u.billing_block_reason = 'billing_underlay_replaced')) THEN RETURN OLD; END IF;
  RAISE EXCEPTION 'billed_meter_values_immutable' USING ERRCODE = '55000';
END
$$;
CREATE FUNCTION gridex_billing_source.release_replaced_meter_values_v1() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
BEGIN
  DELETE FROM gridex_billing_source.billed_meter_values m WHERE (m.company_id, m.underlay_id) = (NEW.company_id, NEW.id);
  RETURN NULL;
END
$$;
REVOKE ALL ON FUNCTION gridex_billing_source.release_replaced_meter_values_v1() FROM PUBLIC, anon, authenticated, service_role;
CREATE TRIGGER billing_underlay_replaced_releases_values AFTER UPDATE OF billing_block_reason ON public.billing_underlays
  FOR EACH ROW WHEN (NEW.billing_block_reason = 'billing_underlay_replaced' AND OLD.billing_block_reason IS DISTINCT FROM NEW.billing_block_reason)
  EXECUTE FUNCTION gridex_billing_source.release_replaced_meter_values_v1();

DO $patch$
DECLARE
  edit text[];
  definition text;
BEGIN
  FOREACH edit SLICE 1 IN ARRAY ARRAY[
    -- Månadskörningen skriver inte ett eget underlag för en tid som faktureras om.
    ['public.gridex_store_billing_underlay(uuid,jsonb,jsonb,uuid)',
     ' PERFORM public.ediel_require_invoice_source_copies_available_v1(p_company_id,(p_underlay->>''id'')::uuid);',
     ' PERFORM gridex_billing_source.refuse_rebilled_period_v1(p_company_id,(p_underlay->>''metering_point_id'')::uuid,p_underlay->>''energy_direction'',tstzmultirange(tstzrange(start_at,end_at,''[)'')),p_underlay->''payload'',u.id);
 PERFORM public.ediel_require_invoice_source_copies_available_v1(p_company_id,(p_underlay->>''id'')::uuid);'],
    -- En nyare mätuppgift prövas mot omfaktureringen, inte mot det krediterade underlaget den ersatte.
    ['gridex_billing_source.settle_source_underlay_v1(uuid,uuid,text,text,uuid)',
     'AND gridex_billing_source.is_live_underlay_v1(b) AND gridex_billing_source.underlay_days_v1(b)',
     'AND NOT gridex_billing_source.is_rebilled_underlay_v1(p_company,b.id) AND (gridex_billing_source.is_live_underlay_v1(b) OR (b.payload ? ''rebill_of'' AND b.status IN (''pending'',''received'',''validated'',''exported''))) AND gridex_billing_source.underlay_days_v1(b)'],
    -- Slutregleringar och omfaktureringar ersätts av det underlag som just sparades.
    ['gridex_billing_source.name_replacements_v1(uuid,uuid[],uuid[],uuid)',
     'AND s.source_system=''normalized_metering_values'' AND gridex_billing_source.is_live_underlay_v1(s)',
     'AND (s.id=ANY(p_stored) AND s.status=''validated'' OR s.source_system=''normalized_metering_values'' AND gridex_billing_source.is_live_underlay_v1(s))'],
    ['gridex_consumption_estimates.guard_values_of_estimate_v1()',
     'WHERE mine.company_id = NEW.company_id AND mine.billing_underlay_id = NEW.underlay_id',
     'WHERE mine.company_id = NEW.company_id AND mine.billing_underlay_id = NEW.underlay_id
      AND NOT EXISTS (SELECT FROM public.billing_underlays r WHERE r.id = other.billing_underlay_id AND r.billing_block_reason = ''billing_underlay_replaced'')'],
    ['gridex_consumption_estimates.is_open_v1(uuid,uuid)',
     'AND u.invoice_export_locked_at IS NULL)',
     'AND u.invoice_export_locked_at IS NULL AND u.billing_block_reason IS DISTINCT FROM ''billing_underlay_replaced'')'],
    ['public.gridex_store_estimated_billing_underlay_v1(uuid,uuid,jsonb,jsonb,uuid)',
     'AND energy_direction=''consumption'';',
     'AND energy_direction=''consumption'' AND status<>''failed'';'],
    ['gridex_private.metering_value_is_invoiced_v1(uuid,uuid)',
     'AND u.status <> ''cancelled''', 'AND u.status <> ''cancelled'' AND u.billing_block_reason IS DISTINCT FROM ''billing_underlay_replaced'''],
    ['gridex_private.normalized_value_is_invoiced_v1(uuid,uuid)',
     'u.status <> ''cancelled''', 'u.status <> ''cancelled'' AND u.billing_block_reason IS DISTINCT FROM ''billing_underlay_replaced'''],
    ['gridex_billing_source.supply_change_at_v1(uuid,uuid,date)',
     'AND u.status <> ''cancelled''', 'AND u.status <> ''cancelled'' AND u.billing_block_reason IS DISTINCT FROM ''billing_underlay_replaced'''],
    ['gridex_billing_source.assess_supply_contract_change_v1(uuid,uuid,uuid,date,date)',
     'AND u.status<>''cancelled''', 'AND u.status<>''cancelled'' AND u.billing_block_reason IS DISTINCT FROM ''billing_underlay_replaced'''],
    ['gridex_billing_source.recheck_supply_values_v1(uuid,uuid,timestamptz)',
     'AND u.status<>''cancelled''', 'AND u.status<>''cancelled'' AND u.billing_block_reason IS DISTINCT FROM ''billing_underlay_replaced'''],
    ['public.gridex_decide_withdrawal_settlement_v1(uuid,uuid,uuid,text,text,uuid)',
     'AND u.status<>''cancelled''', 'AND u.status<>''cancelled'' AND u.billing_block_reason IS DISTINCT FROM ''billing_underlay_replaced'''],
    ['public.gridex_decide_withdrawn_supply_contract_v1(uuid,uuid,text,text,uuid)',
     'AND u.status<>''cancelled''', 'AND u.status<>''cancelled'' AND u.billing_block_reason IS DISTINCT FROM ''billing_underlay_replaced'''],
    ['gridex_billing_source.apply_supply_contract_change_v1(uuid,uuid,uuid)',
     'AND u.status<>''cancelled''', 'AND u.status<>''cancelled'' AND u.billing_block_reason IS DISTINCT FROM ''billing_underlay_replaced''']
  ] LOOP
    definition := pg_get_functiondef(edit[1]::regprocedure);
    IF position(edit[2] IN definition) = 0 THEN
      RAISE EXCEPTION 'replaced_underlay_anchor_missing: %', edit[1] USING ERRCODE = '55000';
    END IF;
    EXECUTE replace(definition, edit[2], edit[3]);
  END LOOP;
END
$patch$;
COMMIT;
