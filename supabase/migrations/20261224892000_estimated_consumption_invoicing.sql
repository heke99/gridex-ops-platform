-- N26: preliminär faktura på uppskattad förbrukning, med en egen bevisväg.
--
-- Lagen: en faktura ska bygga på uppmätt faktisk förbrukning eller, när mätvärden saknas, på beräknade mängder (ellagen
-- 1997:857 9 kap. 24 §; från 2027 elmarknadslagen 2026:1281, motsvarande paragraf). En uppskattning får alltså bara
-- användas för tid som saknar mätvärden.
--
-- Hittills fanns ingen väg: databasen kräver ett kvalificerat mätvärde per rad. Det kravet är oförändrat för vanliga
-- rader. Uppskattade rader får i stället ett eget bevis:
--   1. En anställd godkänner uppskattningen (gridex_approve_consumption_estimate_v1). Godkännandet sparar grunden
--      (historik eller årsförbrukning), perioden, varje intervall, vilken lagfrist som närmar sig, skälet och vem som
--      godkände. Bara ett godkännande gäller per mätpunkt och tid.
--   2. Underlaget sparas av gridex_store_estimated_billing_underlay_v1 med samma kontroll av leverans, avtal och pris som
--      ett vanligt underlag. Finns mätvärden för en del av tiden används de, med samma krav som alltid.
--   3. En uppskattning kan aldrig ersätta ett mätvärde: finns ett värde för tiden nekas godkännande, sparande och
--      låsning av priset. Kommer värdet innan priset är låst tar det vanliga underlaget över av sig självt.
--   4. Är priset låst faktureras uppskattningen, märkt som uppskattad, och stäms av mot mätvärdena genom den befintliga
--      avstämningen (gridex_store_preliminary_reconciliation_v1).
--
-- Bara framåt. Inget befintligt underlag ändras. Inga rättigheter till inloggade användare.
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE SCHEMA gridex_consumption_estimates;
REVOKE ALL ON SCHEMA gridex_consumption_estimates FROM PUBLIC, anon, authenticated, service_role;

CREATE TABLE gridex_consumption_estimates.approvals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES public.companies (id),
  customer_id uuid NOT NULL,
  metering_point_id uuid NOT NULL,
  supply_period_id uuid NOT NULL,
  contract_id uuid NOT NULL,
  period_start timestamptz NOT NULL,
  period_end timestamptz NOT NULL,
  method text NOT NULL CHECK (method IN ('same_period_last_year', 'recent_four_weeks', 'annual_consumption_profile')),
  reference_start timestamptz,
  reference_end timestamptz,
  annual_kwh numeric CHECK (annual_kwh > 0),
  estimated_kwh numeric NOT NULL CHECK (estimated_kwh > 0),
  intervals_sha256 text NOT NULL CHECK (intervals_sha256 ~ '^[a-f0-9]{64}$'),
  deadline_kind text NOT NULL CHECK (deadline_kind IN ('invoice_cadence', 'final_invoice')),
  deadline_on date NOT NULL,
  reason text NOT NULL CHECK (length(btrim(reason)) BETWEEN 5 AND 500),
  approved_by uuid NOT NULL,
  approved_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  replaced_at timestamptz,
  FOREIGN KEY (company_id, customer_id) REFERENCES public.customers (company_id, id) ON DELETE CASCADE,
  CHECK (period_end > period_start),
  CHECK (CASE WHEN method = 'annual_consumption_profile' THEN annual_kwh IS NOT NULL
              ELSE reference_start IS NOT NULL AND reference_end > reference_start END)
);
CREATE UNIQUE INDEX approvals_once_per_period ON gridex_consumption_estimates.approvals
  (company_id, metering_point_id, period_start, period_end) WHERE replaced_at IS NULL;

CREATE TABLE gridex_consumption_estimates.intervals (
  approval_id uuid NOT NULL REFERENCES gridex_consumption_estimates.approvals (id) ON DELETE CASCADE,
  period_start timestamptz NOT NULL,
  period_end timestamptz NOT NULL,
  quantity_kwh numeric NOT NULL CHECK (quantity_kwh >= 0),
  PRIMARY KEY (approval_id, period_start),
  CHECK (period_end > period_start)
);
ALTER TABLE gridex_consumption_estimates.approvals ENABLE ROW LEVEL SECURITY;
ALTER TABLE gridex_consumption_estimates.approvals FORCE ROW LEVEL SECURITY;
ALTER TABLE gridex_consumption_estimates.intervals ENABLE ROW LEVEL SECURITY;
ALTER TABLE gridex_consumption_estimates.intervals FORCE ROW LEVEL SECURITY;
REVOKE ALL ON gridex_consumption_estimates.approvals, gridex_consumption_estimates.intervals FROM PUBLIC, anon, authenticated, service_role;

-- Ett godkännande är ett bevis: det ändras inte, det ersätts bara (replaced_at sätts en gång). Det tas bort med kunden.
CREATE FUNCTION gridex_consumption_estimates.keep_evidence_v1() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND TG_TABLE_NAME = 'approvals' THEN
    IF OLD.replaced_at IS NULL AND NEW.replaced_at IS NOT NULL
      AND to_jsonb(NEW) - 'replaced_at' = to_jsonb(OLD) - 'replaced_at' THEN RETURN NEW; END IF;
  ELSIF TG_OP = 'DELETE' AND TG_TABLE_NAME = 'approvals' THEN
    IF NOT EXISTS (SELECT FROM public.customers c WHERE (c.company_id, c.id) = (OLD.company_id, OLD.customer_id)) THEN RETURN OLD; END IF;
  ELSIF TG_OP = 'DELETE' THEN
    IF NOT EXISTS (SELECT FROM gridex_consumption_estimates.approvals a WHERE a.id = OLD.approval_id) THEN RETURN OLD; END IF;
  END IF;
  RAISE EXCEPTION 'consumption_estimate_is_unchangeable' USING ERRCODE = '42501';
END
$$;
CREATE TRIGGER approvals_keep_evidence BEFORE UPDATE OR DELETE ON gridex_consumption_estimates.approvals
  FOR EACH ROW EXECUTE FUNCTION gridex_consumption_estimates.keep_evidence_v1();
CREATE TRIGGER intervals_keep_evidence BEFORE UPDATE OR DELETE ON gridex_consumption_estimates.intervals
  FOR EACH ROW EXECUTE FUNCTION gridex_consumption_estimates.keep_evidence_v1();

-- Finns det något gällande förbrukningsvärde för tiden? Även ett värde som ännu inte får faktureras räknas: då ska värdet
-- utredas, inte ersättas.
CREATE FUNCTION gridex_consumption_estimates.has_measured_value_v1(p_company uuid, p_point uuid, p_approval uuid) RETURNS boolean
    LANGUAGE sql STABLE
    SET search_path TO 'pg_catalog'
    AS $$
  SELECT EXISTS (
    SELECT FROM gridex_consumption_estimates.approvals a
    JOIN public.normalized_metering_values n ON n.company_id = a.company_id AND n.metering_point_id = a.metering_point_id
      AND n.period_start < a.period_end AND n.period_end > a.period_start
      AND n.revision_status = 'current' AND n.direction IN ('consumption', 'net_consumption')
    JOIN gridex_consumption_estimates.intervals i ON i.approval_id = a.id
      AND i.period_start < n.period_end AND i.period_end > n.period_start
    WHERE (a.company_id, a.metering_point_id, a.id) = (p_company, p_point, p_approval))
$$;

-- Bevisvägen för en uppskattad rad (anropas av radernas vakt).
CREATE FUNCTION gridex_consumption_estimates.require_item_v1(p_item public.billing_underlay_items) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$
BEGIN
  IF p_item.meter_value_id IS NOT NULL OR p_item.quality_code IS DISTINCT FROM 'estimated' OR p_item.energy_direction IS DISTINCT FROM 'consumption'
    OR p_item.unit IS DISTINCT FROM 'kWh' OR p_item.quantity IS DISTINCT FROM p_item.quantity_kwh
    OR NOT coalesce(pg_input_is_valid(p_item.metadata->>'estimate_approval_id', 'uuid'), false)
    OR NOT EXISTS (
      SELECT FROM gridex_consumption_estimates.approvals a
      JOIN gridex_consumption_estimates.intervals i ON i.approval_id = a.id
      JOIN public.billing_underlays u ON u.id = p_item.billing_underlay_id
      WHERE a.id = (p_item.metadata->>'estimate_approval_id')::uuid AND a.replaced_at IS NULL AND a.company_id = p_item.company_id
        AND (u.company_id, u.customer_id, u.metering_point_id, u.supply_period_id, u.contract_id)
          = (a.company_id, a.customer_id, a.metering_point_id, a.supply_period_id, a.contract_id)
        AND u.payload#>>'{estimate,approval_id}' = a.id::text
        AND (i.period_start, i.period_end, i.quantity_kwh) = (p_item.period_start, p_item.period_end, p_item.quantity_kwh)
    ) THEN
    RAISE EXCEPTION 'billing_underlay_estimate_approval_required' USING ERRCODE = '23514';
  END IF;
END
$$;

-- Priset är inte låst: ett mätvärde som kommit ska användas i stället. Är det låst gäller avstämningen.
CREATE FUNCTION gridex_consumption_estimates.require_not_measured_v1(p_company uuid, p_underlay uuid) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$
DECLARE
  u public.billing_underlays%ROWTYPE;
BEGIN
  SELECT * INTO u FROM public.billing_underlays WHERE (company_id, id) = (p_company, p_underlay);
  IF NOT EXISTS (SELECT FROM public.pricing_runs r WHERE (r.company_id, r.billing_underlay_id, r.status) = (p_company, p_underlay, 'locked'))
    AND gridex_consumption_estimates.has_measured_value_v1(p_company, u.metering_point_id, (u.payload#>>'{estimate,approval_id}')::uuid) THEN
    RAISE EXCEPTION 'billing_estimate_replaced_by_meter_values' USING ERRCODE = '23514';
  END IF;
END
$$;

-- Samma prövning i databasen när priset låses, även om läsningen skedde innan värdet kom.
CREATE FUNCTION gridex_consumption_estimates.guard_pricing_lock_v1() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$
BEGIN
  IF EXISTS (SELECT FROM gridex_billing_source.underlay_bindings b
             WHERE (b.company_id, b.underlay_id) = (NEW.company_id, NEW.billing_underlay_id) AND b.source_basis ? 'estimate') THEN
    PERFORM gridex_consumption_estimates.require_not_measured_v1(NEW.company_id, NEW.billing_underlay_id);
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER pricing_runs_estimate_not_measured BEFORE UPDATE OF status ON public.pricing_runs
  FOR EACH ROW WHEN (NEW.status = 'locked' AND OLD.status IS DISTINCT FROM 'locked')
  EXECUTE FUNCTION gridex_consumption_estimates.guard_pricing_lock_v1();

-- En uppskattning är öppen tills priset är låst eller en faktura finns.
CREATE FUNCTION gridex_consumption_estimates.is_open_v1(p_company uuid, p_underlay uuid) RETURNS boolean
    LANGUAGE sql STABLE
    SET search_path TO 'pg_catalog'
    AS $$
  SELECT NOT EXISTS (SELECT FROM public.pricing_runs r WHERE (r.company_id, r.billing_underlay_id, r.status) = (p_company, p_underlay, 'locked'))
    AND NOT EXISTS (SELECT FROM public.customer_invoices i WHERE (i.company_id, i.billing_underlay_id) = (p_company, p_underlay) AND i.status IS DISTINCT FROM 'cancelled')
    AND NOT EXISTS (SELECT FROM public.invoice_export_items e WHERE (e.company_id, e.billing_underlay_id) = (p_company, p_underlay) AND e.status IS DISTINCT FROM 'cancelled')
    AND NOT EXISTS (SELECT FROM gridex_invoice_groups.sources s WHERE (s.company_id, s.billing_underlay_id) = (p_company, p_underlay))
    AND NOT EXISTS (SELECT FROM gridex_billing_source.correction_journal j WHERE j.underlay_id = p_underlay)
    AND EXISTS (SELECT FROM public.billing_underlays u WHERE (u.company_id, u.id) = (p_company, p_underlay) AND u.invoice_export_locked_at IS NULL)
$$;

-- Låsningen av vanliga underlag är lika oföränderlig som förut. Bara en öppen uppskattnings låsning kan tas bort.
CREATE FUNCTION gridex_consumption_estimates.guard_binding_release_v1() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$
BEGIN
  IF gridex_consumption_estimates.is_open_v1(OLD.company_id, OLD.underlay_id) THEN RETURN OLD; END IF;
  RAISE EXCEPTION 'received_source_evidence_is_append_only' USING ERRCODE = '23514';
END
$$;
-- Spärrens funktion ägs av gallringen. Rätten att koppla den ges bara medan triggrarna skapas (samma mönster som 20261014103745).
DO $grant$
BEGIN
  PERFORM set_config('gridex.n26_guard_granted', 'no', true);
  IF NOT has_function_privilege(current_user, to_regprocedure('gridex_ediel_retention.finance_guard_v1_2a0dd5ac4e9330f1c07d8aae314f6f3b()'), 'EXECUTE') THEN
    SET LOCAL ROLE gridex_ediel_retention_owner;
    GRANT EXECUTE ON FUNCTION gridex_ediel_retention.finance_guard_v1_2a0dd5ac4e9330f1c07d8aae314f6f3b() TO postgres;
    SET LOCAL ROLE postgres;
    PERFORM set_config('gridex.n26_guard_granted', 'yes', true);
  END IF;
END
$grant$;
DROP TRIGGER immutable_update_delete ON gridex_billing_source.underlay_bindings;
CREATE TRIGGER immutable_update_delete BEFORE UPDATE ON gridex_billing_source.underlay_bindings
  FOR EACH ROW EXECUTE FUNCTION gridex_ediel_retention.finance_guard_v1_2a0dd5ac4e9330f1c07d8aae314f6f3b();
CREATE TRIGGER immutable_delete BEFORE DELETE ON gridex_billing_source.underlay_bindings
  FOR EACH ROW WHEN (NOT (OLD.source_basis ? 'estimate'))
  EXECUTE FUNCTION gridex_ediel_retention.finance_guard_v1_2a0dd5ac4e9330f1c07d8aae314f6f3b();
CREATE TRIGGER open_estimate_delete BEFORE DELETE ON gridex_billing_source.underlay_bindings
  FOR EACH ROW WHEN (OLD.source_basis ? 'estimate')
  EXECUTE FUNCTION gridex_consumption_estimates.guard_binding_release_v1();
DO $revoke$
BEGIN
  IF current_setting('gridex.n26_guard_granted') = 'yes' THEN
    SET LOCAL ROLE gridex_ediel_retention_owner;
    REVOKE EXECUTE ON FUNCTION gridex_ediel_retention.finance_guard_v1_2a0dd5ac4e9330f1c07d8aae314f6f3b() FROM postgres;
    SET LOCAL ROLE postgres;
  END IF;
END
$revoke$;

-- Den preliminära fakturan krediteras i sin helhet och hela perioden faktureras på nytt vid avstämningen. De mätvärden
-- som ingick i en delvis uppskattad period räknas därför som slutligt fakturerade först i avstämningen.
DROP TRIGGER billed_meter_values_record ON gridex_billing_source.underlay_bindings;
CREATE TRIGGER billed_meter_values_record AFTER INSERT ON gridex_billing_source.underlay_bindings
  FOR EACH ROW WHEN (NOT (NEW.source_basis ? 'estimate')) EXECUTE FUNCTION gridex_billing_source.record_billed_meter_values_v1();

-- Samma värde får ändå inte faktureras i ett annat underlag än avstämningens.
CREATE FUNCTION gridex_consumption_estimates.guard_values_of_estimate_v1() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$
BEGIN
  IF EXISTS (
    SELECT FROM public.billing_underlay_items mine
    JOIN public.billing_underlay_items other ON other.company_id = mine.company_id
      AND other.source_normalized_metering_value_id = mine.source_normalized_metering_value_id AND other.billing_underlay_id <> mine.billing_underlay_id
    JOIN gridex_billing_source.underlay_bindings b ON b.underlay_id = other.billing_underlay_id AND b.source_basis ? 'estimate'
    JOIN public.billing_underlays u ON u.id = mine.billing_underlay_id
    WHERE mine.company_id = NEW.company_id AND mine.billing_underlay_id = NEW.underlay_id
      AND u.payload->>'reconciliation_of' IS DISTINCT FROM other.billing_underlay_id::text
  ) THEN
    RAISE EXCEPTION 'billing_meter_value_already_billed' USING ERRCODE = '23505',
      DETAIL = jsonb_build_object('companyId', NEW.company_id, 'contractId',
        (SELECT u.contract_id FROM public.billing_underlays u WHERE u.id = NEW.underlay_id AND u.company_id = NEW.company_id))::text;
  END IF;
  RETURN NULL;
END
$$;
CREATE TRIGGER billed_values_of_estimate AFTER INSERT ON gridex_billing_source.underlay_bindings
  FOR EACH ROW EXECUTE FUNCTION gridex_consumption_estimates.guard_values_of_estimate_v1();

-- Tar bort en öppen uppskattnings låsning och dess prisberäkning, så att mätvärdena (eller en ny uppskattning) tar över.
CREATE FUNCTION gridex_consumption_estimates.release_open_v1(p_company uuid, p_underlay uuid) RETURNS boolean
    LANGUAGE plpgsql
    SET search_path TO 'pg_catalog'
    AS $$
BEGIN
  PERFORM FROM public.billing_underlays WHERE (company_id, id) = (p_company, p_underlay) FOR UPDATE;
  IF NOT gridex_consumption_estimates.is_open_v1(p_company, p_underlay) THEN RETURN false; END IF;
  DELETE FROM gridex_billing_source.underlay_bindings b
    WHERE (b.company_id, b.underlay_id) = (p_company, p_underlay) AND b.source_basis ? 'estimate';
  UPDATE public.pricing_runs r SET status = 'superseded'
    WHERE (r.company_id, r.billing_underlay_id) = (p_company, p_underlay) AND r.status <> 'superseded';
  UPDATE public.billing_underlays u SET calculated_total_sek_ex_vat = NULL, calculated_total_sek_inc_vat = NULL
    WHERE (u.company_id, u.id) = (p_company, p_underlay);
  RETURN true;
END
$$;

-- Krediten i avstämningen har ingen mätvärdeskälla: dess källa är den utfärdade preliminära fakturans sparade rader.
CREATE FUNCTION gridex_consumption_estimates.is_reconciliation_credit_v1(p_underlay public.billing_underlays) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$
  SELECT coalesce((
    SELECT count(l.id) = (p_underlay.payload->>'credited_line_count')::bigint
      AND encode(sha256(convert_to(coalesce(jsonb_agg(jsonb_build_array(l.id, l.line_type, l.quantity, l.unit, l.unit_price,
        l.amount_ex_vat, l.vat_rate, l.vat_amount, l.amount_inc_vat) ORDER BY l.sort_order, l.id), '[]'::jsonb)::text, 'UTF8')), 'hex')
        = p_underlay.payload->>'credited_lines_sha256'
    FROM public.customer_invoices i
    JOIN gridex_billing_source.underlay_bindings b ON (b.company_id, b.underlay_id) = (i.company_id, i.billing_underlay_id) AND b.source_basis ? 'estimate'
    JOIN public.customer_invoice_lines l ON (l.company_id, l.invoice_id) = (i.company_id, i.id)
    WHERE p_underlay.source_system = 'consumption_estimate_reconciliation' AND p_underlay.energy_direction = 'consumption_correction'
      AND p_underlay.settlement_type = 'credit_invoice' AND p_underlay.payload->>'reconciliation_role' = 'credit_preliminary'
      AND i.company_id = p_underlay.company_id AND i.customer_id = p_underlay.customer_id
      AND i.id::text = p_underlay.payload->>'credited_invoice_id' AND i.billing_underlay_id::text = p_underlay.payload->>'reconciliation_of'
      AND i.status IN ('issued', 'sent', 'paid', 'overdue')
      AND NOT EXISTS (SELECT FROM public.billing_underlay_items x WHERE x.billing_underlay_id = p_underlay.id)
  ), false)
$$;

CREATE OR REPLACE FUNCTION public.gridex_billing_underlay_item_gate_guard() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  n public.normalized_metering_values%rowtype;
  u public.billing_underlays%rowtype;
  v_value_start_date date;
  v_value_end_date date;
begin
  -- N26: en uppskattad rad har ingen mätvärdeskälla. Den har sin egen bevisväg: ett gällande godkännande för just intervallet.
  if new.source_normalized_metering_value_id is null and new.source_table='consumption_estimate' then
    perform gridex_consumption_estimates.require_item_v1(new);
    return new;
  end if;
  if new.source_normalized_metering_value_id is null then raise exception 'billing_underlay_source_normalized_value_required' using errcode='23514'; end if;
  select * into n from public.normalized_metering_values where id=new.source_normalized_metering_value_id;
  select * into u from public.billing_underlays where id=new.billing_underlay_id;
  if not found or u.id is null then raise exception 'billing_underlay_missing' using errcode='23503'; end if;
  if n.id is null then raise exception 'billing_underlay_normalized_value_missing' using errcode='23503'; end if;
  if n.company_id<>new.company_id or u.company_id<>new.company_id then raise exception 'billing_underlay_lineage_tenant_mismatch' using errcode='23514'; end if;
  if n.revision_status<>'current' or n.billing_status<>'billable' or n.billing_gate_status<>'eligible' then raise exception 'billing_underlay_value_not_gate_eligible' using errcode='23514'; end if;
  if n.source_message_id is null or n.source_metering_value_id is null or n.supply_period_id is null then raise exception 'billing_underlay_lineage_incomplete' using errcode='23514'; end if;
  if u.supply_period_id is null or u.supply_period_id<>n.supply_period_id then raise exception 'billing_underlay_supply_period_mismatch' using errcode='23514'; end if;

  v_value_start_date := (n.period_start at time zone 'Europe/Stockholm')::date;
  v_value_end_date := (n.period_end at time zone 'Europe/Stockholm')::date;
  if v_value_start_date < u.billing_period_start or v_value_end_date > u.billing_period_end then
    raise exception 'billing_underlay_period_outside_segment'
      using errcode='23514', detail=jsonb_build_object(
        'normalized_metering_value_id',n.id,
        'value_start_date',v_value_start_date,
        'value_end_date',v_value_end_date,
        'billing_period_start',u.billing_period_start,
        'billing_period_end',u.billing_period_end,
        'timezone','Europe/Stockholm',
        'billing_period_end_exclusive',true
      )::text;
  end if;
  return new;
end;
$$;

CREATE OR REPLACE FUNCTION gridex_billing_source.lock_ordinary_invoice_pricing_source_v1(p_company uuid, p_underlay uuid, p_first_output boolean DEFAULT false) RETURNS text
    LANGUAGE plpgsql
    SET search_path TO 'pg_catalog'
    AS $$
DECLARE
  underlay public.billing_underlays%rowtype;
  binding gridex_billing_source.underlay_bindings%rowtype;
  sources uuid[];
BEGIN
  SELECT * INTO binding FROM gridex_billing_source.underlay_bindings
  WHERE company_id=p_company AND underlay_id=p_underlay
    AND (source_basis->>'contractStatus'='terminated'
      OR p_first_output AND gridex_billing_source.frozen_ordinary_invoice_source_v1(source_basis)
      OR (source_basis->>'contractStatus' IN ('signed','active') AND EXISTS (
        SELECT FROM public.billing_underlays candidate
        WHERE (candidate.company_id,candidate.id)=(p_company,p_underlay)
          AND gridex_billing_source.is_planned_move_out_underlay_v1(candidate,source_basis)
      )));
  IF NOT FOUND THEN RETURN NULL; END IF;
  SELECT * INTO STRICT underlay FROM public.billing_underlays WHERE company_id=p_company AND id=p_underlay;
  SELECT array_agg((entry->>'normalizedValueId')::uuid ORDER BY entry->>'normalizedValueId') INTO sources
  FROM jsonb_array_elements(binding.source_basis->'values') entry;
  -- N26: en ren uppskattning har inga mätvärden att låsa.
  IF binding.source_basis ? 'estimate' THEN sources:=coalesce(sources,'{}'::uuid[]);
  ELSIF coalesce(cardinality(sources),0)=0 THEN
    RAISE EXCEPTION 'ended_supply_pricing_sources_required' USING ERRCODE='23514';
  END IF;
  PERFORM gridex_bilateral_prodat.lock_supply_v1();
  PERFORM gridex_regulated_supply.lock_graph_v1();
  PERFORM gridex_billing_source.lock_values_v1(p_company,sources,underlay.supply_period_id);
  PERFORM gridex_billing_source.require_underlay_v1(p_company,p_underlay);
  PERFORM FROM public.contract_price_snapshots price
    JOIN public.price_plan_versions version ON version.id=price.price_plan_version_id AND version.company_id=p_company
    WHERE price.id=underlay.contract_price_snapshot_id AND price.company_id=p_company FOR SHARE OF price,version;
  SELECT * INTO STRICT underlay FROM public.billing_underlays WHERE company_id=p_company AND id=p_underlay;
  IF ((binding.source_basis->>'contractStatus'='terminated'
    OR gridex_billing_source.is_planned_move_out_underlay_v1(underlay,binding.source_basis))
    AND NOT gridex_billing_source.ordinary_ended_pricing_v1(underlay))
     OR NOT EXISTS (
    SELECT FROM gridex_billing_source.underlay_bindings current_binding
    WHERE current_binding.company_id=p_company AND current_binding.underlay_id=p_underlay
      AND current_binding.source_basis_hash=binding.source_basis_hash
  ) THEN
    RAISE EXCEPTION 'ended_supply_pricing_basis_changed' USING ERRCODE='23514';
  END IF;
  RETURN binding.source_basis_hash;
END
$$;

CREATE OR REPLACE FUNCTION gridex_billing_source.require_underlay_v1(p_company uuid, p_underlay uuid) RETURNS void
    LANGUAGE plpgsql
    SET search_path TO 'pg_catalog'
    AS $$
DECLARE u public.billing_underlays%rowtype;b gridex_billing_source.underlay_bindings%rowtype;legal_basis jsonb;
BEGIN PERFORM public.ediel_require_invoice_source_copies_available_v1(p_company,p_underlay);
 SELECT * INTO u FROM public.billing_underlays WHERE id=p_underlay AND company_id=p_company;
 SELECT * INTO b FROM gridex_billing_source.underlay_bindings WHERE underlay_id=p_underlay AND company_id=p_company;
 IF b.underlay_id IS NULL AND gridex_consumption_estimates.is_reconciliation_credit_v1(u) THEN RETURN; END IF;
 IF b.source_basis ? 'estimate' THEN PERFORM gridex_consumption_estimates.require_not_measured_v1(p_company,p_underlay); END IF;
 IF u.id IS NULL OR b.underlay_id IS NULL OR b.exact_total_kwh IS DISTINCT FROM u.total_kwh OR b.source_basis_hash IS DISTINCT FROM encode(sha256(convert_to(b.source_basis::text,'UTF8')),'hex')
  OR EXISTS(SELECT FROM gridex_billing_source.correction_journal WHERE underlay_id=u.id) THEN RAISE EXCEPTION 'billing_finalized_source_basis_required' USING ERRCODE='23514'; END IF;
 legal_basis:=gridex_received_sources.billing_supply_basis_v1(p_company,u.supply_period_id,(b.source_basis->>'start')::timestamptz,(b.source_basis->>'end')::timestamptz);
 IF legal_basis IS DISTINCT FROM b.source_basis->'supply' THEN RAISE EXCEPTION 'billing_finalized_supply_basis_changed' USING ERRCODE='23514'; END IF;
END $$;

CREATE OR REPLACE FUNCTION public.gridex_store_billing_underlay(p_company_id uuid, p_underlay jsonb, p_items jsonb, p_actor_user_id uuid DEFAULT NULL::uuid) RETURNS uuid
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'extensions'
    AS $_$
DECLARE item jsonb;basis jsonb;legal_basis jsonb;planned_move_out boolean:=false;rows_basis jsonb[]:='{}';source_basis jsonb;basis_hash text;total numeric:=0;u public.billing_underlays%rowtype;
 n public.normalized_metering_values%rowtype;sp public.customer_supply_periods%rowtype;ct public.customer_contracts%rowtype;price public.contract_price_snapshots%rowtype;pv public.price_plan_versions%rowtype;
 prior gridex_billing_source.underlay_bindings%rowtype;stored_id uuid;start_at timestamptz;end_at timestamptz;ready boolean;bases jsonb;ids uuid[];i integer:=0;
BEGIN
 IF coalesce(current_setting('role',true),'')<>'service_role' AND current_user<>'service_role' AND session_user<>'service_role' THEN RAISE EXCEPTION 'service_role_required' USING ERRCODE='42501'; END IF;
 IF p_company_id IS NULL OR p_underlay IS NULL OR jsonb_typeof(p_items) IS DISTINCT FROM 'array' THEN RAISE EXCEPTION 'billing_underlay_scope_required' USING ERRCODE='22023'; END IF;
 start_at:=(p_underlay->>'billing_period_start')::timestamptz;end_at:=(p_underlay->>'billing_period_end')::timestamptz;
 IF start_at IS NULL OR end_at IS NULL OR end_at<=start_at THEN RAISE EXCEPTION 'billing_underlay_exact_period_required' USING ERRCODE='22023'; END IF;
 ready:=p_underlay->>'status'='validated' OR p_underlay->>'readiness_status'='ready';
 PERFORM pg_advisory_xact_lock(hashtextextended(p_company_id::text||':billing-underlay-batch',0));
 SELECT * INTO u FROM public.billing_underlays WHERE company_id=p_company_id AND customer_id=(p_underlay->>'customer_id')::uuid AND metering_point_id=(p_underlay->>'metering_point_id')::uuid
  AND underlay_year=(p_underlay->>'underlay_year')::integer AND underlay_month=(p_underlay->>'underlay_month')::integer
  AND billing_period_start=(start_at AT TIME ZONE 'Europe/Stockholm')::date AND billing_period_end=(end_at AT TIME ZONE 'Europe/Stockholm')::date AND energy_direction=p_underlay->>'energy_direction';
 PERFORM public.ediel_require_invoice_source_copies_available_v1(p_company_id,(p_underlay->>'id')::uuid);
SELECT * INTO prior FROM gridex_billing_source.underlay_bindings WHERE underlay_id=u.id;
 IF NOT ready THEN
  PERFORM 1 FROM public.billing_underlays WHERE id=u.id FOR UPDATE;
  IF prior.underlay_id IS NOT NULL THEN RAISE EXCEPTION 'billing_source_finalized_underlay_requires_correction' USING ERRCODE='55000'; END IF;
  RETURN gridex_billing_source.gridex_store_billing_underlay_before_source_v2(p_company_id,p_underlay,p_items,p_actor_user_id);
 END IF;
 -- N26: en öppen uppskattning lämnar plats för mätvärdena så snart de finns. En låst uppskattning stäms av i stället.
 IF prior.source_basis ? 'estimate' AND gridex_consumption_estimates.release_open_v1(p_company_id,u.id) THEN prior:=NULL; END IF;
 IF jsonb_array_length(p_items)=0 OR (SELECT count(DISTINCT value->>'source_normalized_metering_value_id') FROM jsonb_array_elements(p_items))<>jsonb_array_length(p_items) THEN RAISE EXCEPTION 'billing_underlay_unique_sources_required'; END IF;
 PERFORM gridex_bilateral_prodat.lock_supply_v1();
 PERFORM gridex_regulated_supply.lock_graph_v1();
 PERFORM gridex_billing_source.lock_values_v1(p_company_id,ARRAY(SELECT (value->>'source_normalized_metering_value_id')::uuid FROM jsonb_array_elements(p_items)),(p_underlay->>'supply_period_id')::uuid);
 SELECT * INTO sp FROM public.customer_supply_periods WHERE id=(p_underlay->>'supply_period_id')::uuid AND company_id=p_company_id FOR SHARE;
 IF p_underlay#>'{payload,contract_price_timeline}' IS NULL THEN
  SELECT * INTO ct FROM public.customer_contracts WHERE id=(p_underlay->>'contract_id')::uuid AND company_id=p_company_id FOR SHARE;
  PERFORM gridex_billing_source.require_no_unapplied_test_price_addendum_v1(p_company_id,ct.id,start_at,end_at);
 ELSE
  -- The snapshot's existing company/contract foreign key takes KEY SHARE
  -- on this row for inserts. Hold UPDATE while re-reading the immutable IDs.
  SELECT * INTO ct FROM public.customer_contracts WHERE id=(p_underlay->>'contract_id')::uuid AND company_id=p_company_id FOR UPDATE;
  PERFORM gridex_billing_source.require_contract_price_timeline_v1(
   p_company_id,ct.id,(p_underlay->>'contract_price_snapshot_id')::uuid,start_at,end_at,
   p_underlay#>'{payload,contract_price_timeline}');
 END IF;
 SELECT * INTO price FROM public.contract_price_snapshots WHERE id=(p_underlay->>'contract_price_snapshot_id')::uuid AND company_id=p_company_id FOR SHARE;
 SELECT * INTO pv FROM public.price_plan_versions WHERE id=price.price_plan_version_id AND company_id=p_company_id FOR SHARE;

 planned_move_out:=CASE WHEN p_underlay->>'energy_direction'='consumption'
   AND ct.status='terminated' AND ct.termination_reason='move_out'
   THEN gridex_received_sources.planned_move_out_supply_window_v1(sp,ct,start_at,end_at)
   ELSE false END;
 IF sp.id IS NULL OR ct.id IS NULL OR price.id IS NULL OR pv.id IS NULL OR pv.locked_at IS NULL OR NOT coalesce(pv.content_sha256 ~ '^[a-f0-9]{64}$',false) OR NOT coalesce(pv.status IN ('active','approved','published'),false)
  OR sp.contract_id IS DISTINCT FROM ct.id OR sp.customer_id IS DISTINCT FROM ct.customer_id OR sp.metering_point_id IS DISTINCT FROM ct.metering_point_id
  OR NOT (planned_move_out OR coalesce(sp.status IN ('active','confirmed_by_grid_owner') AND ct.status IN ('signed','active'),false)
   OR coalesce(p_underlay->>'energy_direction'='consumption' AND gridex_billing_source.ordinary_ended_supply_v1(sp,ct,start_at,end_at),false)) OR price.contract_id IS DISTINCT FROM ct.id
  OR sp.customer_id::text IS DISTINCT FROM p_underlay->>'customer_id' OR sp.metering_point_id::text IS DISTINCT FROM p_underlay->>'metering_point_id'
  OR price.id::text IS DISTINCT FROM p_underlay->>'pricing_snapshot_id' OR price.price_plan_version_id::text IS DISTINCT FROM p_underlay->>'price_plan_version_id'
  OR price.snapshot_json IS DISTINCT FROM p_underlay->'pricing_snapshot' OR price.valid_from IS NULL OR (price.valid_from::timestamp AT TIME ZONE 'Europe/Stockholm')>start_at
  OR (price.valid_to IS NOT NULL AND ((price.valid_to+1)::timestamp AT TIME ZONE 'Europe/Stockholm')<end_at)
  OR sp.start_date IS NULL OR (sp.start_date::timestamp AT TIME ZONE 'Europe/Stockholm')>start_at OR (sp.end_date IS NOT NULL AND ((sp.end_date+1)::timestamp AT TIME ZONE 'Europe/Stockholm')<end_at)
  OR nullif(coalesce(to_jsonb(ct)->>'starts_at',to_jsonb(ct)->>'start_date'),'') IS NULL
  OR (left(coalesce(to_jsonb(ct)->>'starts_at',to_jsonb(ct)->>'start_date'),10)::date::timestamp AT TIME ZONE 'Europe/Stockholm')>start_at
  OR (nullif(coalesce(to_jsonb(ct)->>'ends_at',to_jsonb(ct)->>'end_date'),'') IS NOT NULL AND ((left(coalesce(to_jsonb(ct)->>'ends_at',to_jsonb(ct)->>'end_date'),10)::date+1)::timestamp AT TIME ZONE 'Europe/Stockholm')<end_at)
 THEN RAISE EXCEPTION 'billing_underlay_supply_contract_price_basis_required' USING ERRCODE='23514',
  DETAIL=jsonb_build_object('companyId',p_company_id,'contractId',p_underlay->>'contract_id','reason','supply_contract_price_basis')::text; END IF;
 legal_basis:=gridex_received_sources.billing_supply_basis_v1(p_company_id,sp.id,start_at,end_at);
 IF legal_basis IS NULL OR legal_basis->'qualified' IS DISTINCT FROM 'true'::jsonb THEN RAISE EXCEPTION 'billing_underlay_qualified_supply_source_required' USING ERRCODE='23514'; END IF;
 -- G-6 (20261024130000): the bases of the items in loop order in one bases_v1 evaluation; an error of one item is
 -- raised when the loop reaches that item, and an item whose id does not resolve exactly as below is evaluated alone.
 ids:=ARRAY(SELECT nv.id FROM jsonb_array_elements(p_items) e LEFT JOIN public.normalized_metering_values nv ON nv.company_id=p_company_id AND nv.id::text=e.value->>'source_normalized_metering_value_id' ORDER BY e.value->>'source_normalized_metering_value_id');
 bases:=gridex_billing_source.bases_v1(p_company_id,ids,true,true);
 FOR item IN SELECT value FROM jsonb_array_elements(p_items) ORDER BY value->>'source_normalized_metering_value_id' LOOP
  SELECT * INTO n FROM public.normalized_metering_values WHERE company_id=p_company_id AND id=(item->>'source_normalized_metering_value_id')::uuid FOR SHARE;
  i:=i+1;basis:=CASE WHEN ids[i] IS NOT DISTINCT FROM n.id THEN gridex_billing_source.basis_entry_v1(bases->(i-1)) ELSE gridex_billing_source.basis_v1(p_company_id,n.id) END;
  IF (planned_move_out AND gridex_billing_source.read_planned_move_out_receipt_v1(n,basis) IS NULL)
   OR basis->'qualified' IS DISTINCT FROM 'true'::jsonb OR basis->'quality' IS DISTINCT FROM 'null'::jsonb OR basis->'qualityEstablished' IS DISTINCT FROM 'true'::jsonb
   OR n.billing_gate_status IS DISTINCT FROM 'eligible' OR n.billing_status IS DISTINCT FROM 'billable' OR n.supply_period_id IS DISTINCT FROM sp.id
   OR n.customer_id IS DISTINCT FROM sp.customer_id OR n.metering_point_id IS DISTINCT FROM sp.metering_point_id OR n.period_start<start_at OR n.period_end>end_at
   OR (item->>'quantity_kwh')::numeric IS DISTINCT FROM abs(n.quantity_kwh) OR (item->>'quantity')::numeric IS DISTINCT FROM abs(n.quantity_kwh)
   OR item->>'unit' IS DISTINCT FROM 'kWh' OR item->>'product_code' IS DISTINCT FROM basis->>'productCode' OR item->>'register_code' IS DISTINCT FROM basis->>'registerCode'
   OR p_underlay->>'energy_direction' IS DISTINCT FROM (CASE WHEN n.direction='production' THEN 'production' WHEN n.quantity_kwh<0 THEN 'consumption_correction' ELSE 'consumption' END)
   OR (item->>'period_start')::timestamptz IS DISTINCT FROM n.period_start OR (item->>'period_end')::timestamptz IS DISTINCT FROM n.period_end
  THEN RAISE EXCEPTION 'billing_underlay_qualified_source_mismatch' USING ERRCODE='23514'; END IF;
  total:=total+abs(n.quantity_kwh);rows_basis:=array_append(rows_basis,basis||jsonb_build_object('revisionNumber',n.revision_number,'supplyPeriodId',sp.id));
 END LOOP;
 IF total IS DISTINCT FROM (p_underlay->>'total_kwh')::numeric THEN RAISE EXCEPTION 'billing_underlay_exact_total_mismatch'; END IF;
 source_basis:=jsonb_build_object('values',to_jsonb(rows_basis),'supply',legal_basis,'contractId',ct.id,'contractStatus',ct.status,'price',to_jsonb(price),'priceVersionHash',pv.content_sha256,'energyDirection',p_underlay->>'energy_direction','start',start_at,'end',end_at);
 IF jsonb_array_length(p_underlay#>'{payload,contract_price_timeline,snapshotIds}')>1 THEN
  source_basis:=source_basis||jsonb_build_object('invoiceReviewHold','price_timeline_invoice_review_required');
 END IF;
 basis_hash:=encode(extensions.digest(convert_to(source_basis::text,'UTF8'),'sha256'),'hex');
 PERFORM 1 FROM public.billing_underlays WHERE id=u.id FOR UPDATE NOWAIT;
 IF prior.underlay_id IS NOT NULL THEN
  IF prior.source_basis_hash IS DISTINCT FROM basis_hash OR prior.exact_total_kwh IS DISTINCT FROM total THEN RAISE EXCEPTION 'billing_source_finalized_underlay_requires_correction' USING ERRCODE='55000'; END IF;
  RETURN prior.underlay_id;
 END IF;
 stored_id:=gridex_billing_source.gridex_store_billing_underlay_before_source_v2(p_company_id,p_underlay,p_items,p_actor_user_id);
 INSERT INTO gridex_billing_source.underlay_bindings(underlay_id,company_id,source_basis,source_basis_hash,exact_total_kwh,actor_user_id) VALUES(stored_id,p_company_id,source_basis,basis_hash,total,p_actor_user_id);
 IF source_basis->>'invoiceReviewHold'='price_timeline_invoice_review_required' THEN
  UPDATE public.billing_underlays SET invoice_readiness_status='blocked' WHERE id=stored_id AND company_id=p_company_id;
 END IF;
 RETURN stored_id;
END $_$;


CREATE FUNCTION public.gridex_read_consumption_estimate_v1(p_company_id uuid, p_metering_point_id uuid, p_period_start timestamptz, p_period_end timestamptz) RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' OR p_company_id IS NULL OR p_metering_point_id IS NULL THEN
    RAISE EXCEPTION 'consumption_estimate_forbidden' USING ERRCODE = '42501';
  END IF;
  RETURN (SELECT jsonb_build_object('approvalId', a.id, 'customerId', a.customer_id, 'supplyPeriodId', a.supply_period_id, 'contractId', a.contract_id,
      'method', a.method, 'estimatedKwh', a.estimated_kwh::text, 'approvedAt', a.approved_at,
      'measured', gridex_consumption_estimates.has_measured_value_v1(a.company_id, a.metering_point_id, a.id),
      'intervals', (SELECT jsonb_agg(jsonb_build_array(i.period_start, i.period_end, trim_scale(i.quantity_kwh)::text) ORDER BY i.period_start)
                    FROM gridex_consumption_estimates.intervals i WHERE i.approval_id = a.id))
    FROM gridex_consumption_estimates.approvals a
    WHERE (a.company_id, a.metering_point_id, a.period_start, a.period_end) = (p_company_id, p_metering_point_id, p_period_start, p_period_end)
      AND a.replaced_at IS NULL);
END
$$;

CREATE FUNCTION public.gridex_approve_consumption_estimate_v1(p_company_id uuid, p_actor_user_id uuid, p_estimate jsonb) RETURNS uuid
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$
DECLARE
  sp public.customer_supply_periods%ROWTYPE;
  live gridex_consumption_estimates.approvals%ROWTYPE;
  start_at timestamptz := (p_estimate->>'periodStart')::timestamptz;
  end_at timestamptz := (p_estimate->>'periodEnd')::timestamptz;
  today date := (statement_timestamp() AT TIME ZONE 'Europe/Stockholm')::date;
  deadline date := (p_estimate->>'deadlineOn')::date;
  kind text := p_estimate->>'deadlineKind';
  rows jsonb := p_estimate->'intervals';
  total numeric;
  shaped boolean;
  sha text;
  stored uuid;
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' OR p_company_id IS NULL OR p_actor_user_id IS NULL
    OR public.gridex_actor_has_company_permission(p_actor_user_id, p_company_id, 'billing_underlay.export') IS NOT TRUE THEN
    RAISE EXCEPTION 'consumption_estimate_forbidden' USING ERRCODE = '42501';
  END IF;
  IF start_at IS NULL OR end_at IS NULL OR end_at <= start_at OR end_at > statement_timestamp() OR jsonb_typeof(rows) IS DISTINCT FROM 'array'
    OR jsonb_array_length(rows) NOT BETWEEN 1 AND 3000
    OR end_at - start_at > interval '32 days' THEN
    RAISE EXCEPTION 'consumption_estimate_period_invalid' USING ERRCODE = '22023';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(p_company_id::text || ':billing-underlay-batch', 0));
  SELECT * INTO sp FROM public.customer_supply_periods p
    WHERE (p.company_id, p.id) = (p_company_id, (p_estimate->>'supplyPeriodId')::uuid) FOR SHARE;
  IF NOT FOUND OR sp.contract_id IS NULL OR sp.metering_point_id IS NULL OR sp.customer_id IS NULL
    OR (coalesce(sp.actual_start_date, sp.start_date)::timestamp AT TIME ZONE 'Europe/Stockholm') > start_at
    OR greatest((coalesce(sp.actual_end_date, sp.end_date) + 1)::timestamp AT TIME ZONE 'Europe/Stockholm', sp.market_end_at) < end_at THEN
    RAISE EXCEPTION 'consumption_estimate_supply_invalid' USING ERRCODE = '23514';
  END IF;

  -- Bara när lagfristen närmar sig: kvartalsfakturan (tre månader) eller slutfakturan (sex veckor).
  IF deadline IS NULL OR deadline > today + 21 OR (kind = 'final_invoice' AND NOT EXISTS (
      SELECT FROM public.customer_legal_records r WHERE r.company_id = p_company_id AND r.customer_id = sp.customer_id
        AND r.metering_point_id IS NOT DISTINCT FROM sp.metering_point_id AND r.kind = 'final_invoice_watch' AND r.closed_at IS NULL AND r.due_by = deadline
    )) OR (kind = 'invoice_cadence' AND NOT EXISTS (
      SELECT FROM jsonb_array_elements(public.gridex_invoice_cadence_candidates_v1(p_company_id, today)) c(item)
      WHERE c.item->>'supply_period_id' = sp.id::text
        AND (greatest((c.item->>'delivery_start')::date, coalesce((c.item->>'last_issued_on')::date, '-infinity'::date), date '2026-01-01') + interval '3 months')::date - 1
          = deadline
    )) OR kind NOT IN ('final_invoice', 'invoice_cadence') OR kind IS NULL THEN
    RAISE EXCEPTION 'consumption_estimate_deadline_not_near' USING ERRCODE = '23514';
  END IF;

  WITH input AS (
    SELECT (x->>0)::timestamptz AS s, (x->>1)::timestamptz AS e, (x->>2)::numeric AS kwh FROM jsonb_array_elements(rows) x
  ), ordered AS (SELECT s, e, kwh, lag(e) OVER (ORDER BY s) AS previous_end FROM input)
  SELECT sum(kwh), bool_and(s IS NOT NULL AND e > s AND kwh >= 0 AND s >= start_at AND e <= end_at AND (previous_end IS NULL OR s >= previous_end)),
    encode(sha256(convert_to(string_agg(extract(epoch FROM s)::text || '|' || extract(epoch FROM e)::text || '|' || trim_scale(kwh)::text, ';' ORDER BY s), 'UTF8')), 'hex')
  INTO total, shaped, sha FROM ordered;
  IF shaped IS NOT TRUE OR coalesce(total, 0) <= 0 THEN RAISE EXCEPTION 'consumption_estimate_intervals_invalid' USING ERRCODE = '22023'; END IF;

  FOR live IN SELECT * FROM gridex_consumption_estimates.approvals a
    WHERE a.company_id = p_company_id AND a.metering_point_id = sp.metering_point_id AND a.replaced_at IS NULL
      AND a.period_start < end_at AND a.period_end > start_at FOR UPDATE LOOP
    IF live.intervals_sha256 = sha AND live.period_start = start_at AND live.period_end = end_at AND live.supply_period_id = sp.id THEN RETURN live.id; END IF;
    IF EXISTS (SELECT FROM gridex_billing_source.underlay_bindings b WHERE b.company_id = p_company_id AND b.source_basis#>>'{estimate,approvalId}' = live.id::text
               AND NOT gridex_consumption_estimates.is_open_v1(b.company_id, b.underlay_id)) THEN
      RAISE EXCEPTION 'consumption_estimate_period_already_invoiced' USING ERRCODE = '23505';
    END IF;
    UPDATE gridex_consumption_estimates.approvals SET replaced_at = clock_timestamp() WHERE id = live.id;
  END LOOP;

  INSERT INTO gridex_consumption_estimates.approvals (company_id, customer_id, metering_point_id, supply_period_id, contract_id, period_start, period_end,
    method, reference_start, reference_end, annual_kwh, estimated_kwh, intervals_sha256, deadline_kind, deadline_on, reason, approved_by)
  VALUES (p_company_id, sp.customer_id, sp.metering_point_id, sp.id, sp.contract_id, start_at, end_at, p_estimate->>'method',
    (p_estimate->>'referenceStart')::timestamptz, (p_estimate->>'referenceEnd')::timestamptz, (p_estimate->>'annualKwh')::numeric,
    total, sha, kind, deadline, btrim(p_estimate->>'reason'), p_actor_user_id)
  RETURNING id INTO stored;
  INSERT INTO gridex_consumption_estimates.intervals (approval_id, period_start, period_end, quantity_kwh)
  SELECT stored, (x->>0)::timestamptz, (x->>1)::timestamptz, (x->>2)::numeric FROM jsonb_array_elements(rows) x;
  IF gridex_consumption_estimates.has_measured_value_v1(p_company_id, sp.metering_point_id, stored) THEN
    RAISE EXCEPTION 'consumption_estimate_meter_value_exists' USING ERRCODE = '23514';
  END IF;
  PERFORM public.gridex_invoice_export_hold_audit_v1(p_company_id, p_actor_user_id, 'consumption_estimate', stored, 'consumption_estimate_approved',
    jsonb_build_object('customer_id', sp.customer_id, 'metering_point_id', sp.metering_point_id, 'period_start', start_at, 'period_end', end_at,
      'method', p_estimate->>'method', 'estimated_kwh', total, 'deadline_kind', kind, 'deadline_on', deadline, 'reason', btrim(p_estimate->>'reason')));
  RETURN stored;
END
$$;

-- Underlaget för en godkänd uppskattning. Kontrollen av leverans, avtal och pris är densamma som i
-- gridex_store_billing_underlay (kopierad därifrån). Rader med mätvärde prövas på samma sätt som där.
CREATE FUNCTION public.gridex_store_estimated_billing_underlay_v1(p_company_id uuid, p_approval_id uuid, p_underlay jsonb, p_items jsonb, p_actor_user_id uuid DEFAULT NULL) RETURNS uuid
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'extensions'
    AS $_$
DECLARE item jsonb;basis jsonb;legal_basis jsonb;planned_move_out boolean:=false;rows_basis jsonb[]:='{}';source_basis jsonb;basis_hash text;total numeric:=0;u public.billing_underlays%rowtype;
 n public.normalized_metering_values%rowtype;sp public.customer_supply_periods%rowtype;ct public.customer_contracts%rowtype;price public.contract_price_snapshots%rowtype;pv public.price_plan_versions%rowtype;
 prior gridex_billing_source.underlay_bindings%rowtype;a gridex_consumption_estimates.approvals%rowtype;stored_id uuid;start_at timestamptz;end_at timestamptz;bases jsonb;ids uuid[];i integer:=0;measured jsonb;covered interval;tiled boolean;estimate jsonb;
BEGIN
 IF auth.role() IS DISTINCT FROM 'service_role' THEN RAISE EXCEPTION 'service_role_required' USING ERRCODE='42501'; END IF;
 IF p_company_id IS NULL OR p_approval_id IS NULL OR p_underlay IS NULL OR jsonb_typeof(p_items) IS DISTINCT FROM 'array' THEN RAISE EXCEPTION 'billing_underlay_scope_required' USING ERRCODE='22023'; END IF;
 start_at:=(p_underlay->>'billing_period_start')::timestamptz;end_at:=(p_underlay->>'billing_period_end')::timestamptz;
 IF p_underlay->>'status' IS DISTINCT FROM 'validated' OR p_underlay->>'readiness_status' IS DISTINCT FROM 'ready' OR p_underlay->>'energy_direction' IS DISTINCT FROM 'consumption'
  OR p_underlay->>'settlement_type' IS DISTINCT FROM 'invoice' OR jsonb_array_length(coalesce(p_underlay#>'{payload,contract_price_timeline,snapshotIds}','[]'::jsonb))>1
 THEN RAISE EXCEPTION 'billing_estimate_underlay_invalid' USING ERRCODE='22023'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(p_company_id::text||':billing-underlay-batch',0));
 SELECT * INTO a FROM gridex_consumption_estimates.approvals WHERE company_id=p_company_id AND id=p_approval_id AND replaced_at IS NULL FOR SHARE;
 IF NOT FOUND OR (a.period_start,a.period_end) IS DISTINCT FROM (start_at,end_at) OR a.customer_id::text IS DISTINCT FROM p_underlay->>'customer_id'
  OR a.metering_point_id::text IS DISTINCT FROM p_underlay->>'metering_point_id' OR a.supply_period_id::text IS DISTINCT FROM p_underlay->>'supply_period_id'
  OR a.contract_id::text IS DISTINCT FROM p_underlay->>'contract_id' THEN RAISE EXCEPTION 'billing_underlay_estimate_approval_required' USING ERRCODE='23514'; END IF;
 SELECT * INTO u FROM public.billing_underlays WHERE company_id=p_company_id AND customer_id=a.customer_id AND metering_point_id=a.metering_point_id
  AND underlay_year=(p_underlay->>'underlay_year')::integer AND underlay_month=(p_underlay->>'underlay_month')::integer
  AND billing_period_start=(start_at AT TIME ZONE 'Europe/Stockholm')::date AND billing_period_end=(end_at AT TIME ZONE 'Europe/Stockholm')::date AND energy_direction='consumption';
 PERFORM public.ediel_require_invoice_source_copies_available_v1(p_company_id,u.id);
 SELECT * INTO prior FROM gridex_billing_source.underlay_bindings WHERE underlay_id=u.id;
 -- Ett underlag på mätvärden ersätts aldrig av en uppskattning. En låst uppskattning lämnas orörd.
 IF prior.underlay_id IS NOT NULL AND prior.source_basis#>>'{estimate,approvalId}'=a.id::text AND NOT gridex_consumption_estimates.is_open_v1(p_company_id,u.id) THEN RETURN u.id; END IF;
 IF prior.underlay_id IS NOT NULL AND NOT prior.source_basis ? 'estimate' THEN RAISE EXCEPTION 'billing_source_finalized_underlay_requires_correction' USING ERRCODE='55000'; END IF;
 SELECT coalesce(jsonb_agg(value ORDER BY value->>'source_normalized_metering_value_id'),'[]'::jsonb) INTO measured FROM jsonb_array_elements(p_items) WHERE value->>'source_table' IS DISTINCT FROM 'consumption_estimate';
 ids:=ARRAY(SELECT (value->>'source_normalized_metering_value_id')::uuid FROM jsonb_array_elements(measured));
 IF array_position(ids,NULL) IS NOT NULL OR (SELECT count(DISTINCT x) FROM unnest(ids) x)<>jsonb_array_length(measured) THEN RAISE EXCEPTION 'billing_underlay_unique_sources_required'; END IF;
 PERFORM gridex_bilateral_prodat.lock_supply_v1();
 PERFORM gridex_regulated_supply.lock_graph_v1();
 PERFORM gridex_billing_source.lock_values_v1(p_company_id,ids,(p_underlay->>'supply_period_id')::uuid);
 SELECT * INTO sp FROM public.customer_supply_periods WHERE id=(p_underlay->>'supply_period_id')::uuid AND company_id=p_company_id FOR SHARE;
 IF p_underlay#>'{payload,contract_price_timeline}' IS NULL THEN
  SELECT * INTO ct FROM public.customer_contracts WHERE id=(p_underlay->>'contract_id')::uuid AND company_id=p_company_id FOR SHARE;
  PERFORM gridex_billing_source.require_no_unapplied_test_price_addendum_v1(p_company_id,ct.id,start_at,end_at);
 ELSE
  -- The snapshot's existing company/contract foreign key takes KEY SHARE
  -- on this row for inserts. Hold UPDATE while re-reading the immutable IDs.
  SELECT * INTO ct FROM public.customer_contracts WHERE id=(p_underlay->>'contract_id')::uuid AND company_id=p_company_id FOR UPDATE;
  PERFORM gridex_billing_source.require_contract_price_timeline_v1(
   p_company_id,ct.id,(p_underlay->>'contract_price_snapshot_id')::uuid,start_at,end_at,
   p_underlay#>'{payload,contract_price_timeline}');
 END IF;
 SELECT * INTO price FROM public.contract_price_snapshots WHERE id=(p_underlay->>'contract_price_snapshot_id')::uuid AND company_id=p_company_id FOR SHARE;
 SELECT * INTO pv FROM public.price_plan_versions WHERE id=price.price_plan_version_id AND company_id=p_company_id FOR SHARE;

 planned_move_out:=CASE WHEN p_underlay->>'energy_direction'='consumption'
   AND ct.status='terminated' AND ct.termination_reason='move_out'
   THEN gridex_received_sources.planned_move_out_supply_window_v1(sp,ct,start_at,end_at)
   ELSE false END;
 IF sp.id IS NULL OR ct.id IS NULL OR price.id IS NULL OR pv.id IS NULL OR pv.locked_at IS NULL OR NOT coalesce(pv.content_sha256 ~ '^[a-f0-9]{64}$',false) OR NOT coalesce(pv.status IN ('active','approved','published'),false)
  OR sp.contract_id IS DISTINCT FROM ct.id OR sp.customer_id IS DISTINCT FROM ct.customer_id OR sp.metering_point_id IS DISTINCT FROM ct.metering_point_id
  OR NOT (planned_move_out OR coalesce(sp.status IN ('active','confirmed_by_grid_owner') AND ct.status IN ('signed','active'),false)
   OR coalesce(p_underlay->>'energy_direction'='consumption' AND gridex_billing_source.ordinary_ended_supply_v1(sp,ct,start_at,end_at),false)) OR price.contract_id IS DISTINCT FROM ct.id
  OR sp.customer_id::text IS DISTINCT FROM p_underlay->>'customer_id' OR sp.metering_point_id::text IS DISTINCT FROM p_underlay->>'metering_point_id'
  OR price.id::text IS DISTINCT FROM p_underlay->>'pricing_snapshot_id' OR price.price_plan_version_id::text IS DISTINCT FROM p_underlay->>'price_plan_version_id'
  OR price.snapshot_json IS DISTINCT FROM p_underlay->'pricing_snapshot' OR price.valid_from IS NULL OR (price.valid_from::timestamp AT TIME ZONE 'Europe/Stockholm')>start_at
  OR (price.valid_to IS NOT NULL AND ((price.valid_to+1)::timestamp AT TIME ZONE 'Europe/Stockholm')<end_at)
  OR sp.start_date IS NULL OR (sp.start_date::timestamp AT TIME ZONE 'Europe/Stockholm')>start_at OR (sp.end_date IS NOT NULL AND ((sp.end_date+1)::timestamp AT TIME ZONE 'Europe/Stockholm')<end_at)
  OR nullif(coalesce(to_jsonb(ct)->>'starts_at',to_jsonb(ct)->>'start_date'),'') IS NULL
  OR (left(coalesce(to_jsonb(ct)->>'starts_at',to_jsonb(ct)->>'start_date'),10)::date::timestamp AT TIME ZONE 'Europe/Stockholm')>start_at
  OR (nullif(coalesce(to_jsonb(ct)->>'ends_at',to_jsonb(ct)->>'end_date'),'') IS NOT NULL AND ((left(coalesce(to_jsonb(ct)->>'ends_at',to_jsonb(ct)->>'end_date'),10)::date+1)::timestamp AT TIME ZONE 'Europe/Stockholm')<end_at)
 THEN RAISE EXCEPTION 'billing_underlay_supply_contract_price_basis_required' USING ERRCODE='23514',
  DETAIL=jsonb_build_object('companyId',p_company_id,'contractId',p_underlay->>'contract_id','reason','supply_contract_price_basis')::text; END IF;
 legal_basis:=gridex_received_sources.billing_supply_basis_v1(p_company_id,sp.id,start_at,end_at);
 IF legal_basis IS NULL OR legal_basis->'qualified' IS DISTINCT FROM 'true'::jsonb THEN RAISE EXCEPTION 'billing_underlay_qualified_supply_source_required' USING ERRCODE='23514'; END IF;
 -- De uppskattade raderna är exakt de godkända intervallen, inte fler och inte färre.
 IF (SELECT count(*) FROM jsonb_array_elements(p_items) e WHERE e.value->>'source_table'='consumption_estimate')<>(SELECT count(*) FROM gridex_consumption_estimates.intervals x WHERE x.approval_id=a.id)
  OR EXISTS(SELECT FROM jsonb_array_elements(p_items) e LEFT JOIN gridex_consumption_estimates.intervals x ON x.approval_id=a.id AND x.period_start=(e.value->>'period_start')::timestamptz
    AND x.period_end=(e.value->>'period_end')::timestamptz AND x.quantity_kwh=(e.value->>'quantity_kwh')::numeric WHERE e.value->>'source_table'='consumption_estimate' AND x.approval_id IS NULL)
 THEN RAISE EXCEPTION 'billing_underlay_estimate_approval_required' USING ERRCODE='23514'; END IF;
 IF gridex_consumption_estimates.has_measured_value_v1(p_company_id,a.metering_point_id,a.id) THEN RAISE EXCEPTION 'billing_estimate_replaced_by_meter_values' USING ERRCODE='23514'; END IF;
 IF jsonb_array_length(measured)>0 THEN bases:=gridex_billing_source.bases_v1(p_company_id,ids,true,true); END IF;
 FOR item IN SELECT value FROM jsonb_array_elements(measured) ORDER BY value->>'source_normalized_metering_value_id' LOOP
  SELECT * INTO n FROM public.normalized_metering_values WHERE company_id=p_company_id AND id=(item->>'source_normalized_metering_value_id')::uuid FOR SHARE;
  i:=i+1;basis:=CASE WHEN ids[i] IS NOT DISTINCT FROM n.id THEN gridex_billing_source.basis_entry_v1(bases->(i-1)) ELSE gridex_billing_source.basis_v1(p_company_id,n.id) END;
  IF (planned_move_out AND gridex_billing_source.read_planned_move_out_receipt_v1(n,basis) IS NULL)
   OR basis->'qualified' IS DISTINCT FROM 'true'::jsonb OR basis->'quality' IS DISTINCT FROM 'null'::jsonb OR basis->'qualityEstablished' IS DISTINCT FROM 'true'::jsonb
   OR n.billing_gate_status IS DISTINCT FROM 'eligible' OR n.billing_status IS DISTINCT FROM 'billable' OR n.supply_period_id IS DISTINCT FROM sp.id
   OR n.customer_id IS DISTINCT FROM sp.customer_id OR n.metering_point_id IS DISTINCT FROM sp.metering_point_id OR n.period_start<start_at OR n.period_end>end_at
   OR (item->>'quantity_kwh')::numeric IS DISTINCT FROM n.quantity_kwh OR (item->>'quantity')::numeric IS DISTINCT FROM n.quantity_kwh OR n.quantity_kwh<0 OR n.direction='production'
   OR item->>'unit' IS DISTINCT FROM 'kWh' OR item->>'product_code' IS DISTINCT FROM basis->>'productCode' OR item->>'register_code' IS DISTINCT FROM basis->>'registerCode'
   OR (item->>'period_start')::timestamptz IS DISTINCT FROM n.period_start OR (item->>'period_end')::timestamptz IS DISTINCT FROM n.period_end
  THEN RAISE EXCEPTION 'billing_underlay_qualified_source_mismatch' USING ERRCODE='23514'; END IF;
  IF EXISTS(SELECT FROM gridex_billing_source.billed_meter_values m WHERE m.company_id=p_company_id AND m.metering_point_id=n.metering_point_id AND m.source_kind='normalized_metering_value' AND m.source_value_id=n.id)
  THEN RAISE EXCEPTION 'billing_meter_value_already_billed' USING ERRCODE='23505',DETAIL=jsonb_build_object('companyId',p_company_id,'contractId',ct.id)::text; END IF;
  rows_basis:=array_append(rows_basis,basis||jsonb_build_object('revisionNumber',n.revision_number,'supplyPeriodId',sp.id));
 END LOOP;
 -- Mätvärden och uppskattning täcker tillsammans hela perioden utan luckor eller överlapp.
 WITH parts AS (SELECT (value->>'period_start')::timestamptz AS s,(value->>'period_end')::timestamptz AS e,(value->>'quantity_kwh')::numeric AS kwh FROM jsonb_array_elements(p_items)),
  ordered AS (SELECT s,e,kwh,lag(e,1,start_at) OVER (ORDER BY s) AS previous_end FROM parts)
 SELECT sum(kwh),sum(e-s),bool_and(s=previous_end) INTO total,covered,tiled FROM ordered;
 IF tiled IS NOT TRUE OR covered IS DISTINCT FROM end_at-start_at THEN RAISE EXCEPTION 'billing_estimate_period_not_covered' USING ERRCODE='23514'; END IF;
 IF total IS DISTINCT FROM (p_underlay->>'total_kwh')::numeric THEN RAISE EXCEPTION 'billing_underlay_exact_total_mismatch'; END IF;
 -- Märkningen kommer från godkännandet, inte från anroparen.
 estimate:=jsonb_build_object('approval_id',a.id,'preliminary',true,'method',a.method,'reference_start',a.reference_start,'reference_end',a.reference_end,'annual_kwh',a.annual_kwh,
  'estimated_kwh',a.estimated_kwh,'actual_kwh',total-a.estimated_kwh,'estimated_interval_count',(SELECT count(*) FROM gridex_consumption_estimates.intervals x WHERE x.approval_id=a.id),
  'approved_at',a.approved_at);
 p_underlay:=p_underlay||jsonb_build_object('source_system',CASE WHEN jsonb_array_length(measured)=0 THEN 'consumption_estimate' ELSE 'normalized_metering_values+consumption_estimate' END,
  'missing_values_count',0,'payload',coalesce(p_underlay->'payload','{}'::jsonb)||jsonb_build_object('estimate',estimate));
 source_basis:=jsonb_build_object('values',to_jsonb(rows_basis),'supply',legal_basis,'contractId',ct.id,'contractStatus',ct.status,'price',to_jsonb(price),'priceVersionHash',pv.content_sha256,'energyDirection','consumption','start',start_at,'end',end_at,
  'estimate',jsonb_build_object('approvalId',a.id,'method',a.method,'referenceStart',a.reference_start,'referenceEnd',a.reference_end,'annualKwh',a.annual_kwh,'estimatedKwh',a.estimated_kwh,
   'intervalsSha256',a.intervals_sha256,'deadlineKind',a.deadline_kind,'deadlineOn',a.deadline_on,'approvedBy',a.approved_by,'approvedAt',a.approved_at));
 basis_hash:=encode(sha256(convert_to(source_basis::text,'UTF8')),'hex');
 IF prior.underlay_id IS NOT NULL THEN
  IF prior.source_basis_hash=basis_hash THEN RETURN prior.underlay_id; END IF;
  IF NOT gridex_consumption_estimates.release_open_v1(p_company_id,u.id) THEN RAISE EXCEPTION 'billing_source_finalized_underlay_requires_correction' USING ERRCODE='55000'; END IF;
 END IF;
 stored_id:=gridex_billing_source.gridex_store_billing_underlay_before_source_v2(p_company_id,p_underlay,p_items,p_actor_user_id);
 INSERT INTO gridex_billing_source.underlay_bindings(underlay_id,company_id,source_basis,source_basis_hash,exact_total_kwh,actor_user_id) VALUES(stored_id,p_company_id,source_basis,basis_hash,total,p_actor_user_id);
 RETURN stored_id;
END $_$;

REVOKE ALL ON ALL FUNCTIONS IN SCHEMA gridex_consumption_estimates FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.gridex_read_consumption_estimate_v1(uuid, uuid, timestamptz, timestamptz),
  public.gridex_approve_consumption_estimate_v1(uuid, uuid, jsonb),
  public.gridex_store_estimated_billing_underlay_v1(uuid, uuid, jsonb, jsonb, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_read_consumption_estimate_v1(uuid, uuid, timestamptz, timestamptz),
  public.gridex_approve_consumption_estimate_v1(uuid, uuid, jsonb),
  public.gridex_store_estimated_billing_underlay_v1(uuid, uuid, jsonb, jsonb, uuid) TO service_role;

COMMIT;
