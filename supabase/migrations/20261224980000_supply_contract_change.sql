-- N7: ett nytt signerat avtal tar över en pågående leverans hos samma bolag.
-- Framåtmigrering; inga tidigare migreringar ändras. Inget marknadsmeddelande skickas.
--
-- Leveransens marknadsrad (customer_supply_periods, bunden till mottagna Ediel-kvitton) behåller sitt
-- id, så att ett senare leveransslut från nätägaren träffar rätt rad. Vid ett byte från dagen D
-- (svensk kalenderdag):
--   * pågående rad P: avtal = det nya, start = D. Status, källor och versionsnummer är oförändrade.
--   * ny rad H: avtal = det gamla, från P:s tidigare start till D 00:00 svensk tid, status 'ended'.
--     Raden infogas (uppdateras inte), så uppföljningen vid leveransslut startar inte.
--   * gamla avtalet avslutas med sista dag D-1 och orsakskod 'contract_change'; nya avtalet aktiveras.
-- Leveransens rättsliga underlag ligger kvar på P:s kvitton: funktionerna som kontrollerar underlaget
-- läser P med de värden som kvittona gäller (market_period_image_v1) och härleder H ur P.
--
-- D är alltid den första i en månad: fakturamotorn tar en hel månadsavgift per månad och leveransrad
-- (ägarbeslut B2), så ett byte inne i en månad skulle ge två månadsavgifter.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '120s';

CREATE TABLE public.customer_supply_contract_changes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  customer_id uuid NOT NULL REFERENCES public.customers(id) ON DELETE CASCADE,
  metering_point_id uuid NOT NULL REFERENCES public.metering_points(id) ON DELETE CASCADE,
  supply_period_id uuid NOT NULL REFERENCES public.customer_supply_periods(id) ON DELETE CASCADE,
  closed_period_id uuid REFERENCES public.customer_supply_periods(id) ON DELETE CASCADE,
  old_contract_id uuid NOT NULL REFERENCES public.customer_contracts(id) ON DELETE CASCADE,
  new_contract_id uuid NOT NULL REFERENCES public.customer_contracts(id) ON DELETE CASCADE,
  effective_on date,
  status text NOT NULL DEFAULT 'requested'
    CHECK (status IN ('requested','planned','needs_review','applied','cancelled')),
  origin text NOT NULL CHECK (origin IN ('contract_signed','staff')),
  result_code text,
  result_message text,
  -- Leveransradens fem ändrade fält: enligt kvittona, före och efter detta byte.
  market_image jsonb,
  previous_image jsonb,
  applied_image jsonb,
  requested_by uuid,
  applied_by uuid,
  cancelled_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  checked_at timestamptz,
  applied_at timestamptz,
  cancelled_at timestamptz,
  CONSTRAINT customer_supply_contract_changes_distinct_contracts CHECK (old_contract_id <> new_contract_id),
  CONSTRAINT customer_supply_contract_changes_month_start CHECK (effective_on IS NULL OR extract(day FROM effective_on) = 1),
  CONSTRAINT customer_supply_contract_changes_planned CHECK (status <> 'planned' OR effective_on IS NOT NULL),
  CONSTRAINT customer_supply_contract_changes_applied CHECK (status <> 'applied' OR (effective_on IS NOT NULL AND closed_period_id IS NOT NULL
    AND market_image IS NOT NULL AND previous_image IS NOT NULL AND applied_image IS NOT NULL AND applied_at IS NOT NULL))
);
CREATE UNIQUE INDEX customer_supply_contract_changes_new_contract_uidx ON public.customer_supply_contract_changes (company_id, new_contract_id)
  WHERE status <> 'cancelled';
CREATE UNIQUE INDEX customer_supply_contract_changes_open_period_uidx ON public.customer_supply_contract_changes (company_id, supply_period_id)
  WHERE status = 'planned';
CREATE UNIQUE INDEX customer_supply_contract_changes_closed_period_uidx ON public.customer_supply_contract_changes (company_id, closed_period_id)
  WHERE closed_period_id IS NOT NULL;
CREATE INDEX customer_supply_contract_changes_period_idx ON public.customer_supply_contract_changes (supply_period_id, status);
CREATE INDEX customer_supply_contract_changes_due_idx ON public.customer_supply_contract_changes (status, effective_on);
CREATE INDEX customer_supply_contract_changes_customer_idx ON public.customer_supply_contract_changes (company_id, customer_id);
COMMENT ON TABLE public.customer_supply_contract_changes IS
  'N7: byte av avtal på en pågående leverans hos samma bolag. Skrivs bara av gridex_*_supply_contract_change_v1. En verkställd rad ändras aldrig.';

ALTER TABLE public.customer_supply_contract_changes ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.customer_supply_contract_changes FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON public.customer_supply_contract_changes TO service_role;

CREATE FUNCTION gridex_billing_source.guard_supply_contract_change_v1() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF OLD.status IN ('applied','cancelled') THEN
    RAISE EXCEPTION 'supply_contract_change_final' USING ERRCODE='55000';
  END IF;
  IF (NEW.id,NEW.company_id,NEW.customer_id,NEW.metering_point_id,NEW.supply_period_id,NEW.new_contract_id,NEW.origin,NEW.created_at)
     IS DISTINCT FROM (OLD.id,OLD.company_id,OLD.customer_id,OLD.metering_point_id,OLD.supply_period_id,OLD.new_contract_id,OLD.origin,OLD.created_at) THEN
    RAISE EXCEPTION 'supply_contract_change_identity_immutable' USING ERRCODE='55000';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION gridex_billing_source.guard_supply_contract_change_v1() FROM PUBLIC, anon, authenticated, service_role;
CREATE TRIGGER customer_supply_contract_changes_guard BEFORE UPDATE ON public.customer_supply_contract_changes
  FOR EACH ROW EXECUTE FUNCTION gridex_billing_source.guard_supply_contract_change_v1();

-- ---------------------------------------------------------------------------------------------------
-- Leveransraden som kvittona gäller
-- ---------------------------------------------------------------------------------------------------
CREATE FUNCTION gridex_billing_source.supply_change_fields_v1(p public.customer_supply_periods) RETURNS jsonb
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog SET "TimeZone" = 'UTC' AS $$
  SELECT jsonb_build_object('contract_id',p.contract_id,'customer_contract_id',p.customer_contract_id,
    'start_date',p.start_date,'actual_start_date',p.actual_start_date,'market_start_at',p.market_start_at)
$$;

-- P med kvittonas värden. Raden ändras bara när dess nuvarande fält är exakt de som senaste bytet skrev;
-- annars lämnas den orörd och underlagskontrollen nekar som tidigare.
CREATE FUNCTION gridex_billing_source.market_period_image_v1(p public.customer_supply_periods) RETURNS public.customer_supply_periods
LANGUAGE plpgsql STABLE SET search_path = pg_catalog SET "TimeZone" = 'UTC' AS $$
DECLARE c public.customer_supply_contract_changes%rowtype;
BEGIN
  IF p.id IS NULL THEN RETURN p; END IF;
  SELECT * INTO c FROM public.customer_supply_contract_changes x
   WHERE x.supply_period_id=p.id AND x.company_id=p.company_id AND x.status='applied' ORDER BY x.effective_on DESC LIMIT 1;
  IF FOUND AND c.applied_image=gridex_billing_source.supply_change_fields_v1(p) THEN
    RETURN jsonb_populate_record(p,c.market_image);
  END IF;
  RETURN p;
END $$;

-- Samma sak för en rad som ett senare kvitto (till exempel leveransslutet) har sparat efter bytet.
CREATE FUNCTION gridex_billing_source.market_state_image_v1(p_company_id uuid, p_period_id uuid, p_state jsonb) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = pg_catalog SET "TimeZone" = 'UTC' AS $$
  SELECT coalesce((SELECT p_state||x.market_image FROM public.customer_supply_contract_changes x
    WHERE x.supply_period_id=p_period_id AND x.company_id=p_company_id AND x.status='applied'
      AND x.applied_image=gridex_billing_source.supply_change_fields_v1(jsonb_populate_record(NULL::public.customer_supply_periods,p_state))
    ORDER BY x.effective_on DESC LIMIT 1),p_state)
$$;

CREATE FUNCTION gridex_billing_source.market_original_start_v1(p public.customer_supply_periods) RETURNS timestamptz
LANGUAGE sql STABLE SET search_path = pg_catalog AS $$
  SELECT (gridex_billing_source.market_period_image_v1(p)).market_start_at
$$;

CREATE FUNCTION gridex_billing_source.contract_closed_by_change_v1(p_period_id uuid, contract public.customer_contracts) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog AS $$
  SELECT coalesce(contract.status='terminated' AND contract.status_reason_code='contract_change' AND EXISTS (
    SELECT FROM public.customer_supply_contract_changes x WHERE x.supply_period_id=p_period_id AND x.company_id=contract.company_id
      AND x.old_contract_id=contract.id AND x.status='applied'),false)
$$;

-- ---------------------------------------------------------------------------------------------------
-- Ändringar i befintliga funktioner: exakta textavsnitt, exakt antal förekomster, annars stopp.
-- ---------------------------------------------------------------------------------------------------
CREATE FUNCTION pg_temp.n7_patch(p_function regprocedure, p_anchor text, p_replacement text, p_count integer) RETURNS void
LANGUAGE plpgsql AS $f$
DECLARE v_def text := pg_get_functiondef(p_function); v_hits integer;
BEGIN
  v_hits := (length(v_def)-length(replace(v_def,p_anchor,'')))/length(p_anchor);
  IF v_hits <> p_count THEN
    RAISE EXCEPTION 'supply_contract_change_preimage_changed:%:% (% i stället för %)', p_function, left(p_anchor,60), v_hits, p_count USING ERRCODE='55000';
  END IF;
  EXECUTE replace(v_def,p_anchor,p_replacement);
END $f$;

DO $patch$
DECLARE
  basis regprocedure := 'gridex_received_sources.supply_period_source_basis_v1(uuid,uuid,timestamptz,timestamptz)';
  regulated regprocedure := 'gridex_received_sources.billing_supply_before_normal_switch_v1(uuid,uuid,timestamptz,timestamptz)';
  civil regprocedure := 'public.gridex_read_billing_civil_month_authority_v1(uuid,date,uuid[])';
  enqueue regprocedure := 'public.gridex_enqueue_signed_contract_operation_v1()';
  read_plain constant text := 'SELECT * INTO p FROM public.customer_supply_periods WHERE id=p_period_id AND company_id=p_company_id;';
  read_share constant text := 'SELECT * INTO p FROM public.customer_supply_periods WHERE id=p_period_id AND company_id=p_company_id FOR SHARE;';
  read_state constant text := $a$SELECT own INTO expected FROM jsonb_array_elements(tr.resulting_states) own WHERE own->>'id'=p.id::text;$a$;
  overlay constant text := 'p:=gridex_billing_source.market_period_image_v1(p);';
  state_overlay constant text := 'expected:=gridex_billing_source.market_state_image_v1(p_company_id,p.id,expected);';
BEGIN
  PERFORM pg_temp.n7_patch(basis,read_plain,read_plain||overlay,2);
  PERFORM pg_temp.n7_patch(basis,read_share,read_share||overlay,1);
  PERFORM pg_temp.n7_patch(basis,read_state,read_state||state_overlay,1);
  -- Det gamla avtalet, som bytet bekräftades för, är avslutat av avtalsbytet men leveransen fortsätter.
  PERFORM pg_temp.n7_patch(basis,$a$(c.status IN('signed','active') OR planned_move_out OR $a$,
    $a$(c.status IN('signed','active') OR planned_move_out OR gridex_billing_source.contract_closed_by_change_v1(p.id,c) OR $a$,1);
  PERFORM pg_temp.n7_patch(regulated,read_plain,read_plain||overlay,1);
  PERFORM pg_temp.n7_patch(regulated,read_share,read_share||overlay,1);
  PERFORM pg_temp.n7_patch(regulated,read_state,read_state||state_overlay,1);
  PERFORM pg_temp.n7_patch(civil,'=(p.company_id,p.id,p.source_message_id,p.market_start_at)',
    '=(p.company_id,p.id,p.source_message_id,gridex_billing_source.market_original_start_v1(p))',1);
  PERFORM pg_temp.n7_patch(civil,'SELECT p.id,p.source_message_id,p.market_start_at,',
    'SELECT p.id,p.source_message_id,p.market_start_at,gridex_billing_source.market_original_start_v1(p) AS received_start_at,',1);
  PERFORM pg_temp.n7_patch(civil,$a$(basis->>'marketStartAt')::timestamptz IS DISTINCT FROM supply.market_start_at$a$,
    $a$(basis->>'marketStartAt')::timestamptz IS DISTINCT FROM supply.received_start_at$a$,1);
  -- Bolaget levererar redan till anläggningen: inget leverantörsbyte, i stället ett avtalsbyte.
  PERFORM pg_temp.n7_patch(enqueue,E'  if v_site_id is null then\n    v_review_reason := case',
    E'  if gridex_billing_source.request_supply_contract_change_v1(new, v_site_id) then\n    return new;\n  end if;\n\n  if v_site_id is null then\n    v_review_reason := case',1);
  -- Ett signerat avtal är redan sålt. Att erbjudandet har stängts mellan underskriften och den dag
  -- avtalet börjar gälla får inte hindra att avtalet kunden skrev under aktiveras.
  PERFORM pg_temp.n7_patch('public.gridex_enforce_contract_availability_and_capacity()',
    E'  if new.contract_offer_id is null and new.contract_product_id is null and new.contract_product_version_id is null then\n    return new;\n  end if;\n',
    E'  if new.contract_offer_id is null and new.contract_product_id is null and new.contract_product_version_id is null then\n    return new;\n  end if;\n'
    || E'  if tg_op=\'UPDATE\' and old.status=\'signed\' and new.status=\'active\'\n     and (new.contract_offer_id,new.contract_product_id,new.contract_product_version_id)\n'
    || E'       is not distinct from (old.contract_offer_id,old.contract_product_id,old.contract_product_version_id) then\n    return new;\n  end if;\n',1);
END $patch$;

-- Rättsligt underlag: P som förut; H (den avslutade delen) härleds ur P.
ALTER FUNCTION gridex_received_sources.billing_supply_basis_v1(uuid,uuid,timestamptz,timestamptz)
  RENAME TO billing_supply_basis_before_contract_change_v1;
CREATE FUNCTION gridex_received_sources.billing_supply_basis_v1(p_company_id uuid, p_period_id uuid, p_start timestamptz, p_end timestamptz)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE c public.customer_supply_contract_changes%rowtype; h public.customer_supply_periods%rowtype; b jsonb; since record;
BEGIN
  SELECT * INTO c FROM public.customer_supply_contract_changes x
   WHERE x.closed_period_id=p_period_id AND x.company_id=p_company_id AND x.status='applied';
  IF FOUND THEN
    b:=gridex_received_sources.billing_supply_basis_before_contract_change_v1(p_company_id,c.supply_period_id,p_start,p_end);
    IF b IS NULL THEN RETURN NULL; END IF;
    SELECT * INTO h FROM public.customer_supply_periods WHERE id=p_period_id AND company_id=p_company_id FOR SHARE;
    IF h.status IS DISTINCT FROM 'ended' OR h.source_process IS DISTINCT FROM 'contract_change'
      OR h.customer_id IS DISTINCT FROM c.customer_id OR h.metering_point_id IS DISTINCT FROM c.metering_point_id
      OR h.contract_id IS DISTINCT FROM c.old_contract_id
      OR gridex_billing_source.supply_change_fields_v1(h) IS DISTINCT FROM c.previous_image
      OR h.market_end_at IS DISTINCT FROM (c.effective_on::timestamp AT TIME ZONE 'Europe/Stockholm')
      OR h.end_date IS DISTINCT FROM c.effective_on-1
      OR p_start<h.market_start_at OR p_end>h.market_end_at THEN RETURN NULL; END IF;
    RETURN b||jsonb_build_object('periodId',h.id,'contractChangeId',c.id,'contractChangePeriodId',c.supply_period_id);
  END IF;
  -- Ett beslutat byte som ännu inte är verkställt, eller som stoppades och granskas: dagar från bytesdagen väntar, de får inte
  -- faktureras enligt det gamla avtalet.
  IF EXISTS (SELECT FROM public.customer_supply_contract_changes x
     WHERE x.supply_period_id=p_period_id AND x.company_id=p_company_id AND x.status IN ('planned','needs_review')
       AND (x.effective_on::timestamp AT TIME ZONE 'Europe/Stockholm')<p_end) THEN RETURN NULL; END IF;
  b:=gridex_received_sources.billing_supply_basis_before_contract_change_v1(p_company_id,p_period_id,p_start,p_end);
  IF b IS NULL THEN RETURN NULL; END IF;
  -- Dagar efter ett byte: underlaget anger vilket byte och från när avtalet gäller. Dagar före bytet
  -- får exakt samma underlag som innan, så redan fakturerade underlag förblir giltiga.
  SELECT x.id,(x.applied_image->>'market_start_at')::timestamptz AS at INTO since FROM public.customer_supply_contract_changes x
   WHERE x.supply_period_id=p_period_id AND x.company_id=p_company_id AND x.status='applied'
     AND (x.applied_image->>'market_start_at')::timestamptz<=p_start ORDER BY x.effective_on DESC LIMIT 1;
  IF NOT FOUND THEN RETURN b; END IF;
  RETURN b||jsonb_build_object('contractChangeId',since.id,'contractStartAt',since.at);
END $$;

-- Avslutad leveransdel får faktureras: H med det gamla avtalet, eller P med det nya avtalet när
-- nätägaren senare har avslutat leveransen (kvittokedjan prövas då mot det avtal den gäller).
ALTER FUNCTION gridex_billing_source.ordinary_ended_supply_v1(public.customer_supply_periods,public.customer_contracts,timestamptz,timestamptz)
  RENAME TO ordinary_ended_supply_before_contract_change_v1;
CREATE FUNCTION gridex_billing_source.ordinary_ended_supply_v1(period public.customer_supply_periods, contract public.customer_contracts, start_at timestamptz, end_at timestamptz)
RETURNS boolean LANGUAGE sql STABLE SET search_path = pg_catalog AS $$
  SELECT coalesce(gridex_billing_source.ordinary_ended_supply_before_contract_change_v1(period,contract,start_at,end_at),false)
  OR coalesce(period.status='ended' AND period.source_process='contract_change' AND period.contract_id=contract.id
    AND period.company_id=contract.company_id AND period.customer_id=contract.customer_id AND period.metering_point_id=contract.metering_point_id
    AND period.market_start_at<=start_at AND start_at<end_at AND end_at<=period.market_end_at AND period.market_end_at<=statement_timestamp()
    AND contract.status='terminated' AND contract.status_reason_code='contract_change'
    AND EXISTS (SELECT FROM public.customer_supply_contract_changes x WHERE x.closed_period_id=period.id AND x.company_id=period.company_id
      AND x.old_contract_id=contract.id AND x.status='applied'),false)
  OR coalesce(period.status='ended' AND contract.status='terminated' AND contract.termination_reason='supply_end'
    AND period.contract_id=contract.id AND period.company_id=contract.company_id AND period.market_start_at<=start_at
    AND EXISTS (SELECT FROM public.customer_supply_contract_changes x
      JOIN public.customer_contracts received ON received.id=(x.market_image->>'contract_id')::uuid AND received.company_id=x.company_id
      WHERE x.supply_period_id=period.id AND x.company_id=period.company_id AND x.new_contract_id=contract.id AND x.status='applied'
        AND gridex_billing_source.ordinary_ended_supply_before_contract_change_v1(
          gridex_billing_source.market_period_image_v1(period),
          jsonb_populate_record(received,'{"status":"terminated","termination_reason":"supply_end"}'::jsonb),start_at,end_at)),false)
$$;

ALTER FUNCTION gridex_billing_source.ordinary_ended_pricing_v1(public.billing_underlays)
  RENAME TO ordinary_ended_pricing_before_contract_change_v1;
CREATE FUNCTION gridex_billing_source.ordinary_ended_pricing_v1(underlay public.billing_underlays)
RETURNS boolean LANGUAGE sql STABLE SET search_path = pg_catalog AS $$
  SELECT gridex_billing_source.ordinary_ended_pricing_before_contract_change_v1(underlay) OR EXISTS (
    SELECT FROM gridex_billing_source.underlay_bindings binding
    JOIN public.customer_supply_periods period ON period.company_id=underlay.company_id AND period.id=underlay.supply_period_id
    JOIN public.customer_supply_contract_changes change ON change.closed_period_id=period.id AND change.company_id=period.company_id AND change.status='applied'
    JOIN public.customer_supply_periods market ON market.id=change.supply_period_id AND market.company_id=change.company_id
    JOIN public.customer_contracts contract ON contract.company_id=underlay.company_id AND contract.id=underlay.contract_id
    JOIN public.contract_price_snapshots price
      ON price.company_id=underlay.company_id AND price.id=underlay.contract_price_snapshot_id AND price.contract_id=contract.id
    JOIN public.price_plan_versions version ON version.company_id=underlay.company_id AND version.id=price.price_plan_version_id
    WHERE binding.company_id=underlay.company_id AND binding.underlay_id=underlay.id
      AND underlay.energy_direction='consumption' AND binding.source_basis->>'energyDirection'='consumption'
      AND NOT EXISTS (SELECT FROM gridex_ediel_retention.finance_tombstones removed
        WHERE removed.company_id=underlay.company_id AND (
          (removed.retention_class IN ('billing_underlay_source_body','billing_underlay_payload_body') AND removed.target_id=underlay.id::text)
          OR (removed.retention_class='settlement_calculation_body' AND removed.target_id=underlay.portfolio_monthly_settlement_id::text)))
      AND NOT EXISTS (SELECT FROM gridex_ediel_retention.blob_tombstones removed
        WHERE removed.company_id=underlay.company_id AND removed.message_id IN (market.source_message_id,market.source_end_message_id))
      AND underlay.customer_id=period.customer_id AND underlay.metering_point_id=period.metering_point_id
      AND (underlay.customer_contract_id IS NULL OR underlay.customer_contract_id=contract.id)
      AND binding.exact_total_kwh=underlay.total_kwh
      AND binding.source_basis_hash=encode(sha256(convert_to(binding.source_basis::text,'UTF8')),'hex')
      AND binding.source_basis->>'contractId'=contract.id::text AND binding.source_basis->>'contractStatus'='terminated'
      AND binding.source_basis#>>'{supply,qualified}'='true'
      AND binding.source_basis#>>'{supply,periodId}'=period.id::text
      AND binding.source_basis#>>'{supply,contractChangeId}'=change.id::text
      AND binding.source_basis#>>'{supply,marketStateVersion}'=market.market_state_version::text
      AND binding.source_basis#>>'{price,id}'=price.id::text
      AND version.id=underlay.price_plan_version_id AND version.locked_at IS NOT NULL
      AND version.status IN ('active','approved','published') AND version.content_sha256=binding.source_basis->>'priceVersionHash'
      AND binding.source_basis#>'{price,snapshot_json}'=price.snapshot_json
      AND underlay.pricing_snapshot_id=price.id AND underlay.pricing_snapshot=price.snapshot_json
      AND (binding.source_basis->>'start')::timestamptz=(underlay.payload->>'billing_period_start_instant')::timestamptz
      AND (binding.source_basis->>'end')::timestamptz=(underlay.payload->>'billing_period_end_instant')::timestamptz
      AND gridex_billing_source.ordinary_ended_supply_v1(period,contract,(binding.source_basis->>'start')::timestamptz,(binding.source_basis->>'end')::timestamptz)
      AND NOT EXISTS (SELECT FROM gridex_billing_source.correction_journal correction WHERE correction.underlay_id=underlay.id))
$$;

-- Omdöpta och nya funktioner har samma behörighet som tidigare: bara databasens egna funktioner når dem.
DO $acl$
DECLARE f record;
BEGIN
  FOR f IN SELECT p.oid::regprocedure AS sig, n.nspname, p.proname FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
    WHERE (n.nspname,p.proname) IN (('gridex_billing_source','supply_change_fields_v1'),('gridex_billing_source','market_period_image_v1'),
      ('gridex_billing_source','market_state_image_v1'),('gridex_billing_source','market_original_start_v1'),
      ('gridex_billing_source','contract_closed_by_change_v1'),
      ('gridex_received_sources','billing_supply_basis_v1'),('gridex_received_sources','billing_supply_basis_before_contract_change_v1'),
      ('gridex_billing_source','ordinary_ended_supply_v1'),('gridex_billing_source','ordinary_ended_supply_before_contract_change_v1'),
      ('gridex_billing_source','ordinary_ended_pricing_v1'),('gridex_billing_source','ordinary_ended_pricing_before_contract_change_v1')) LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated, service_role', f.sig);
  END LOOP;
END $acl$;

-- ---------------------------------------------------------------------------------------------------
-- Bedömning
-- ---------------------------------------------------------------------------------------------------
CREATE FUNCTION gridex_billing_source.supply_contract_change_message_v1(p_code text, p_earliest date) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog AS $$
  SELECT CASE p_code
    WHEN 'supply_not_found' THEN 'Det finns ingen pågående leverans för det nya avtalets mätpunkt.'
    WHEN 'supply_not_started' THEN 'Leveransen har inte börjat ännu. Avtalet kan bytas när leveransen har startat.'
    WHEN 'supply_ending' THEN 'Leveransen har ett slutdatum. Avtalet kan inte bytas på en leverans som är på väg att avslutas.'
    WHEN 'supply_not_confirmed' THEN 'Leveransen saknar nätägarens bekräftelse. Rätta leveransens uppgifter innan avtalet byts.'
    WHEN 'old_contract_not_active' THEN 'Det nuvarande avtalet är inte aktivt. Granska kundens avtal innan avtalet byts.'
    WHEN 'new_contract_not_signed' THEN 'Det nya avtalet är inte signerat eller gäller inte längre.'
    WHEN 'new_contract_withdrawn' THEN 'Kunden har ångrat det nya avtalet. Det nuvarande avtalet fortsätter att gälla.'
    WHEN 'new_contract_scope' THEN 'Det nya avtalet gäller inte samma kund, anläggning och mätpunkt som den pågående leveransen.'
    WHEN 'new_contract_start_missing' THEN 'Det nya avtalet saknar startdatum. Upprätta avtalet på nytt med ett startdatum och låt kunden signera det.'
    WHEN 'new_contract_price_missing' THEN 'Det nya avtalet saknar ett fastställt pris från startdagen.'
    WHEN 'new_contract_too_short' THEN 'Det nya avtalet slutar innan bytet kan ske.'
    WHEN 'not_month_start' THEN 'Avtalet kan bara bytas den första i en månad, så att kunden inte får två månadsavgifter för samma månad. Tidigaste möjliga dag är '||p_earliest||'.'
    WHEN 'before_signature' THEN 'Avtalet kan inte bytas före den dag kunden skrev under. Tidigaste möjliga dag är '||p_earliest||'.'
    WHEN 'before_agreed_start' THEN 'Det nya avtalet börjar gälla senare. Tidigaste möjliga dag är '||p_earliest||'.'
    WHEN 'withdrawal_period' THEN 'Kundens ångerfrist har inte gått ut och kunden har inte bett om tidigare start. Tidigaste möjliga dag är '||p_earliest||'.'
    WHEN 'old_contract_bound' THEN 'Det nuvarande avtalet är bundet. Tidigaste möjliga dag är '||p_earliest||'.'
    WHEN 'already_billed' THEN 'Perioden är redan fakturerad eller låst. Tidigaste möjliga dag är '||p_earliest||'.'
    WHEN 'waiting_for_invoice' THEN 'Bytet väntar på att tidigare månader blir fakturerade enligt det nuvarande avtalet.'
    WHEN 'not_due' THEN 'Bytet är planerat till '||p_earliest||'.'
    WHEN 'several_supplies' THEN 'Kunden har flera pågående leveranser på anläggningen och avtalet anger inte vilken mätpunkt det gäller.'
    WHEN 'change_exists' THEN 'Det finns redan ett planerat avtalsbyte för leveransen. Avbryt det först.'
    ELSE 'Avtalsbytet kunde inte genomföras. Granska avtalen.' END
$$;

CREATE FUNCTION gridex_billing_source.next_month_start_v1(p_day date) RETURNS date
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog AS $$
  SELECT CASE WHEN extract(day FROM p_day)=1 THEN p_day ELSE (date_trunc('month',p_day::timestamp)+interval '1 month')::date END
$$;

-- Får bytet ske, och tidigast när? Läser bara. p_not_before: ett senare golv från applikationen
-- (ångerfristens sista dag flyttad från en helgdag).
CREATE FUNCTION gridex_billing_source.assess_supply_contract_change_v1(p_company_id uuid, p_period_id uuid, p_new_contract_id uuid,
  p_effective_on date, p_not_before date)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE p public.customer_supply_periods%rowtype; old_c public.customer_contracts%rowtype; new_c public.customer_contracts%rowtype;
  cust record; mp record; price_from date; bound record; earliest date; reason text; last_day date; early_start boolean:=false; v_day date;
  signed_day date;
BEGIN
  SELECT * INTO p FROM public.customer_supply_periods WHERE id=p_period_id AND company_id=p_company_id;
  IF NOT FOUND OR p.contract_id IS NULL OR p.status NOT IN ('active','confirmed_by_grid_owner','ending') THEN RETURN jsonb_build_object('ok',false,'code','supply_not_found'); END IF;
  IF p.status='ending' OR p.end_date IS NOT NULL OR p.actual_end_date IS NOT NULL OR p.market_end_at IS NOT NULL OR p.source_end_message_id IS NOT NULL THEN
    RETURN jsonb_build_object('ok',false,'code','supply_ending'); END IF;
  IF p.status<>'active' THEN RETURN jsonb_build_object('ok',false,'code','supply_not_started'); END IF;
  IF p.source<>'ediel_qualified_source' OR p.source_message_id IS NULL OR p.market_start_at IS NULL THEN
    RETURN jsonb_build_object('ok',false,'code','supply_not_confirmed'); END IF;
  SELECT * INTO old_c FROM public.customer_contracts WHERE id=p.contract_id AND company_id=p_company_id;
  IF NOT FOUND OR old_c.status NOT IN ('signed','active') OR old_c.energy_direction<>'consumption' THEN
    RETURN jsonb_build_object('ok',false,'code','old_contract_not_active'); END IF;
  SELECT * INTO new_c FROM public.customer_contracts WHERE id=p_new_contract_id AND company_id=p_company_id;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'code','new_contract_scope'); END IF;
  IF new_c.withdrawal_requested_at IS NOT NULL THEN RETURN jsonb_build_object('ok',false,'code','new_contract_withdrawn'); END IF;
  IF new_c.status<>'signed' OR new_c.signed_at IS NULL OR new_c.locked_at IS NULL THEN
    RETURN jsonb_build_object('ok',false,'code','new_contract_not_signed'); END IF;
  SELECT m.site_id,m.customer_site_id INTO mp FROM public.metering_points m WHERE m.id=p.metering_point_id AND m.company_id=p_company_id;
  IF new_c.id=old_c.id OR new_c.customer_id IS DISTINCT FROM p.customer_id OR new_c.metering_point_id IS DISTINCT FROM p.metering_point_id
    OR new_c.energy_direction<>'consumption'
    OR (coalesce(new_c.customer_site_id,new_c.site_id) IS NOT NULL AND coalesce(new_c.customer_site_id,new_c.site_id) NOT IN
      (SELECT s FROM unnest(ARRAY[mp.site_id,mp.customer_site_id,old_c.customer_site_id,old_c.site_id]) s WHERE s IS NOT NULL)) THEN
    RETURN jsonb_build_object('ok',false,'code','new_contract_scope'); END IF;
  IF new_c.starts_at IS NULL THEN RETURN jsonb_build_object('ok',false,'code','new_contract_start_missing'); END IF;
  SELECT s.valid_from INTO price_from FROM public.contract_price_snapshots s
   WHERE s.id=new_c.contract_price_snapshot_id AND s.company_id=p_company_id AND s.contract_id=new_c.id;
  IF price_from IS NULL THEN RETURN jsonb_build_object('ok',false,'code','new_contract_price_missing'); END IF;

  signed_day:=(new_c.signed_at AT TIME ZONE 'Europe/Stockholm')::date;
  -- Lag (2005:59) 2 kap. 10 § och 15 §: ingen start under ångerfristen utan kundens uttryckliga begäran.
  SELECT c.customer_type,c.org_number INTO cust FROM public.customers c WHERE c.id=p.customer_id AND c.company_id=p_company_id;
  IF public.gridex_customer_withdrawal_right_v1(cust.customer_type,cust.org_number,signed_day) IS NOT NULL
     AND (new_c.withdrawal_deadline_at IS NOT NULL OR new_c.is_distance_agreement) THEN
    SELECT coalesce((SELECT (e.evidence_snapshot->>'requested')='true' FROM public.customer_contract_evidence e
      WHERE e.company_id=p_company_id AND e.customer_contract_id=new_c.id AND e.evidence_type='signing_early_start_choice_v1'
        AND e.evidence_snapshot->>'signature_request_id'=new_c.metadata->>'signature_request_id' AND e.captured_at<=new_c.signed_at
      ORDER BY e.captured_at DESC LIMIT 1),false) INTO early_start;
    IF NOT early_start THEN
      v_day:=coalesce((new_c.withdrawal_deadline_at AT TIME ZONE 'Europe/Stockholm')::date,signed_day+14)+1;
    END IF;
  END IF;

  SELECT * INTO bound FROM (VALUES
    (signed_day,'before_signature',1),
    (greatest(new_c.starts_at,price_from),'before_agreed_start',2),
    (greatest(v_day,p_not_before),'withdrawal_period',3),
    -- Bindningen upphör samma datum N månader efter starten; ett avtal på bestämd tid gäller till och med ends_at.
    (greatest(CASE WHEN coalesce(old_c.binding_months,0)>0 THEN public.gridex_contract_binding_ends_on_v1(old_c) END,old_c.ends_at+1),'old_contract_bound',4),
    (greatest(p.start_date+1,
      -- Fakturerade och låsta dagar rörs aldrig.
      (SELECT max(((b.source_basis->>'end')::timestamptz AT TIME ZONE 'Europe/Stockholm')::date
          + CASE WHEN ((b.source_basis->>'end')::timestamptz AT TIME ZONE 'Europe/Stockholm')::time>'00:00' THEN 1 ELSE 0 END)
         FROM public.billing_underlays u JOIN gridex_billing_source.underlay_bindings b ON b.underlay_id=u.id AND b.company_id=u.company_id
        WHERE u.company_id=p_company_id AND u.metering_point_id=p.metering_point_id AND u.status<>'cancelled'),
      (SELECT max((make_date(l.billing_year,l.billing_month,1)+interval '1 month')::date) FROM public.billing_period_locks l
        WHERE l.company_id=p_company_id AND l.status IN ('locked','exported','closed'))),'already_billed',5)
  ) AS v(day,code,rank) WHERE v.day IS NOT NULL ORDER BY gridex_billing_source.next_month_start_v1(v.day) DESC, v.day DESC, v.rank LIMIT 1;
  earliest:=gridex_billing_source.next_month_start_v1(bound.day);
  v_day:=coalesce(p_effective_on,earliest);
  IF new_c.ends_at IS NOT NULL AND new_c.ends_at<v_day THEN RETURN jsonb_build_object('ok',false,'code','new_contract_too_short','earliestOn',earliest); END IF;
  IF v_day<earliest THEN RETURN jsonb_build_object('ok',false,'code',bound.code,'earliestOn',earliest); END IF;
  IF extract(day FROM v_day)<>1 THEN
    RETURN jsonb_build_object('ok',false,'code','not_month_start','earliestOn',gridex_billing_source.next_month_start_v1(v_day)); END IF;
  -- Slutar det gamla avtalet mitt i en månad finns dagar som inget avtal täcker. De faktureras inte automatiskt.
  last_day:=least(old_c.ends_at,(old_c.ended_at AT TIME ZONE 'Europe/Stockholm')::date);
  RETURN jsonb_build_object('ok',true,'effectiveOn',v_day,'earliestOn',earliest,'oldContractId',old_c.id,'customerId',p.customer_id,
    'meteringPointId',p.metering_point_id,'uncoveredFrom',CASE WHEN last_day<v_day-1 THEN last_day+1 END,
    'uncoveredTo',CASE WHEN last_day<v_day-1 THEN v_day-1 END,'earlyStartRequested',early_start);
END $$;

-- ---------------------------------------------------------------------------------------------------
-- Signerat avtal: begär ett avtalsbyte i stället för ett leverantörsbyte
-- ---------------------------------------------------------------------------------------------------
CREATE FUNCTION gridex_billing_source.request_supply_contract_change_v1(contract public.customer_contracts, p_site_id uuid) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE v_periods uuid[]; p public.customer_supply_periods%rowtype; v_id uuid;
BEGIN
  SELECT array_agg(sp.id ORDER BY sp.id) INTO v_periods FROM public.customer_supply_periods sp
    JOIN public.metering_points m ON m.id=sp.metering_point_id AND m.company_id=sp.company_id
    JOIN public.customer_contracts current ON current.id=sp.contract_id AND current.company_id=sp.company_id
      AND current.energy_direction='consumption' AND current.status IN ('signed','active')
   WHERE sp.company_id=contract.company_id AND sp.customer_id=contract.customer_id AND sp.contract_id<>contract.id
     AND sp.status IN ('active','confirmed_by_grid_owner') AND sp.end_date IS NULL AND sp.actual_end_date IS NULL
     AND sp.market_end_at IS NULL AND sp.source_end_message_id IS NULL
     AND CASE WHEN contract.metering_point_id IS NOT NULL THEN sp.metering_point_id=contract.metering_point_id
              ELSE p_site_id IS NOT NULL AND p_site_id IN (m.site_id,m.customer_site_id) END;
  IF coalesce(cardinality(v_periods),0)=0 THEN RETURN false; END IF;
  IF cardinality(v_periods)=1 THEN
    SELECT * INTO p FROM public.customer_supply_periods WHERE id=v_periods[1];
    INSERT INTO public.customer_supply_contract_changes(company_id,customer_id,metering_point_id,supply_period_id,old_contract_id,new_contract_id,status,origin,requested_by)
    VALUES(contract.company_id,contract.customer_id,p.metering_point_id,p.id,p.contract_id,contract.id,'requested','contract_signed',coalesce(contract.updated_by,contract.created_by))
    ON CONFLICT DO NOTHING RETURNING id INTO v_id;
  END IF;
  INSERT INTO public.customer_operation_events(company_id,customer_id,customer_site_id,metering_point_id,event_code,title,message,status,severity,
    action_required,action_url,source,visibility,payload,idempotency_key)
  VALUES(contract.company_id,contract.customer_id,p_site_id,coalesce(contract.metering_point_id,p.metering_point_id),'contract.signed.supply_contract_change',
    'Nytt avtal för en pågående leverans',
    CASE WHEN cardinality(v_periods)=1 THEN 'Vi levererar redan el till anläggningen. Inget leverantörsbyte skickas. Det nya avtalet tar över när det får börja gälla.'
      ELSE gridex_billing_source.supply_contract_change_message_v1('several_supplies',NULL) END,
    CASE WHEN cardinality(v_periods)=1 THEN 'in_progress' ELSE 'needs_review' END,CASE WHEN cardinality(v_periods)=1 THEN 'info' ELSE 'warning' END,
    cardinality(v_periods)>1,'/admin/customers/'||contract.customer_id::text||'?tab=contracts','supply_contract_change','tenant',
    jsonb_build_object('contract_id',contract.id,'supply_period_ids',to_jsonb(v_periods),'supply_contract_change_id',v_id),
    'contract-signed:'||contract.id::text)
  ON CONFLICT (company_id,idempotency_key) WHERE idempotency_key IS NOT NULL DO NOTHING;
  IF cardinality(v_periods)>1 THEN
    PERFORM gridex_billing_source.supply_contract_change_task_v1(contract.company_id,contract.customer_id,p_site_id,contract.metering_point_id,contract.id,'several_supplies',NULL);
  END IF;
  RETURN true;
END $$;

CREATE FUNCTION gridex_billing_source.supply_contract_change_task_v1(p_company_id uuid, p_customer_id uuid, p_site_id uuid, p_metering_point_id uuid,
  p_new_contract_id uuid, p_code text, p_earliest date) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog AS $$
  INSERT INTO public.customer_operation_tasks(company_id,customer_id,site_id,metering_point_id,task_type,status,priority,title,description,due_at,metadata)
  SELECT p_company_id,p_customer_id,p_site_id,p_metering_point_id,'supply_contract_change_review','open','high',
    'Nytt avtal kunde inte börja gälla automatiskt',gridex_billing_source.supply_contract_change_message_v1(p_code,p_earliest),now()+interval '1 day',
    jsonb_build_object('contract_id',p_new_contract_id,'reason_code',p_code)
  WHERE NOT EXISTS (SELECT FROM public.customer_operation_tasks t WHERE t.company_id=p_company_id AND t.customer_id=p_customer_id
    AND t.task_type='supply_contract_change_review' AND t.status IN ('open','in_progress','blocked') AND t.metadata->>'contract_id'=p_new_contract_id::text)
$$;

-- ---------------------------------------------------------------------------------------------------
-- Kommandon (bara service_role)
-- ---------------------------------------------------------------------------------------------------
CREATE FUNCTION gridex_billing_source.require_supply_contract_change_caller_v1(p_company_id uuid) RETURNS void
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF coalesce(current_setting('role',true),'')<>'service_role' AND session_user<>'service_role' THEN
    RAISE EXCEPTION 'service_role_required' USING ERRCODE='42501'; END IF;
  IF p_company_id IS NULL THEN RAISE EXCEPTION 'supply_contract_change_scope_required' USING ERRCODE='22023'; END IF;
  -- Samma ordning som leveransstart och leveransslut: marknadslåset före leveransraden.
  PERFORM gridex_bilateral_prodat.lock_supply_v1();
END $$;

CREATE FUNCTION gridex_billing_source.apply_supply_contract_change_v1(p_company_id uuid, p_change_id uuid, p_actor uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog SET "TimeZone" = 'UTC' AS $$
DECLARE c public.customer_supply_contract_changes%rowtype; p public.customer_supply_periods%rowtype; verdict jsonb; v_code text;
  change_at timestamptz; before_image jsonb; market jsonb; after_image jsonb; h_id uuid:=gen_random_uuid(); v_today date:=(now() AT TIME ZONE 'Europe/Stockholm')::date;
  v_next text; v_key text;
BEGIN
  SELECT * INTO c FROM public.customer_supply_contract_changes WHERE id=p_change_id AND company_id=p_company_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'supply_contract_change_not_found' USING ERRCODE='P0002'; END IF;
  IF c.status='applied' THEN RETURN jsonb_build_object('status','applied','changeId',c.id,'effectiveOn',c.effective_on,'closedPeriodId',c.closed_period_id,'existing',true); END IF;
  IF c.status<>'planned' THEN RETURN jsonb_build_object('status',c.status,'changeId',c.id,'code',c.result_code,'message',c.result_message); END IF;
  IF c.effective_on>v_today THEN
    RETURN jsonb_build_object('status','planned','changeId',c.id,'effectiveOn',c.effective_on,'code','not_due',
      'message',gridex_billing_source.supply_contract_change_message_v1('not_due',c.effective_on)); END IF;
  PERFORM 1 FROM public.customer_contracts x WHERE x.company_id=p_company_id AND x.id IN (c.old_contract_id,c.new_contract_id) ORDER BY x.id FOR UPDATE;
  SELECT * INTO p FROM public.customer_supply_periods WHERE id=c.supply_period_id AND company_id=p_company_id FOR UPDATE;
  verdict:=gridex_billing_source.assess_supply_contract_change_v1(p_company_id,c.supply_period_id,c.new_contract_id,c.effective_on,NULL);
  v_code:=verdict->>'code';
  IF (verdict->>'ok')::boolean AND p.contract_id IS DISTINCT FROM c.old_contract_id THEN v_code:='old_contract_not_active'; END IF;
  IF v_code IS NULL AND gridex_received_sources.billing_supply_basis_v1(p_company_id,p.id,p.market_start_at,
      c.effective_on::timestamp AT TIME ZONE 'Europe/Stockholm')->'qualified' IS DISTINCT FROM 'true'::jsonb THEN v_code:='supply_not_confirmed'; END IF;
  IF v_code IS NOT NULL THEN
    v_next:=CASE WHEN v_code IN ('new_contract_not_signed','new_contract_withdrawn') THEN 'cancelled' ELSE 'needs_review' END;
    UPDATE public.customer_supply_contract_changes SET status=v_next,result_code=v_code,checked_at=now(),
      result_message=gridex_billing_source.supply_contract_change_message_v1(v_code,(verdict->>'earliestOn')::date),
      cancelled_at=CASE WHEN v_next='cancelled' THEN now() END WHERE id=c.id RETURNING * INTO c;
    IF v_next='needs_review' THEN
      PERFORM gridex_billing_source.supply_contract_change_task_v1(p_company_id,c.customer_id,NULL,c.metering_point_id,c.new_contract_id,v_code,(verdict->>'earliestOn')::date);
    END IF;
    RETURN jsonb_build_object('status',c.status,'changeId',c.id,'code',v_code,'message',c.result_message,'earliestOn',verdict->'earliestOn');
  END IF;
  -- Färdiga underlag som ännu inte är fakturerade är bundna till leveransraden och det gamla avtalet.
  IF EXISTS (SELECT FROM public.billing_underlays u JOIN gridex_billing_source.underlay_bindings b ON b.underlay_id=u.id AND b.company_id=u.company_id
     WHERE u.company_id=p_company_id AND u.supply_period_id=p.id AND u.status<>'cancelled' AND u.invoice_export_locked_at IS NULL) THEN
    UPDATE public.customer_supply_contract_changes SET result_code='waiting_for_invoice',checked_at=now(),
      result_message=gridex_billing_source.supply_contract_change_message_v1('waiting_for_invoice',NULL) WHERE id=c.id RETURNING * INTO c;
    RETURN jsonb_build_object('status','planned','changeId',c.id,'effectiveOn',c.effective_on,'code','waiting_for_invoice','message',c.result_message);
  END IF;

  change_at:=c.effective_on::timestamp AT TIME ZONE 'Europe/Stockholm';
  before_image:=gridex_billing_source.supply_change_fields_v1(p);
  market:=gridex_billing_source.supply_change_fields_v1(gridex_billing_source.market_period_image_v1(p));
  v_key:='supply-contract-change:'||c.id::text;

  -- Gamla avtalet slutar dagen före. Kunden har själv skrivit under det nya avtalet: ingen uppsägning från bolaget.
  PERFORM public.gridex_record_customer_contract_event_v1(p_company_id,c.old_contract_id,c.customer_id,'terminated',now(),
    'Avtalet ersattes av ett nytt avtal från och med '||c.effective_on||'. Leveransen fortsätter.',
    jsonb_build_object('ended_at',(c.effective_on-1)::text||'T00:00:00Z','termination_reason','other','reason_code','contract_change',
      'termination_notice_date',(SELECT x.signed_at FROM public.customer_contracts x WHERE x.id=c.new_contract_id),
      'termination_initiator','customer','supply_contract_change_id',c.id,'replaced_by_contract_id',c.new_contract_id),
    p_actor,NULL,v_key||':terminated');

  -- Den avslutade delen infogas först när den pågående raden har fått sin nya start: aldrig två rader för samma dag.
  UPDATE public.customer_supply_periods SET contract_id=c.new_contract_id,customer_contract_id=c.new_contract_id,
    start_date=c.effective_on,actual_start_date=c.effective_on,market_start_at=change_at,updated_at=now()
   WHERE id=p.id AND company_id=p_company_id RETURNING gridex_billing_source.supply_change_fields_v1(customer_supply_periods) INTO after_image;
  INSERT INTO public.customer_supply_periods(id,company_id,customer_id,metering_point_id,contract_id,customer_contract_id,start_date,end_date,
    actual_start_date,actual_end_date,source,source_process,source_switch_request_id,status,metadata,market_start_at,market_end_at,market_state_version)
  VALUES(h_id,p.company_id,p.customer_id,p.metering_point_id,p.contract_id,p.customer_contract_id,p.start_date,c.effective_on-1,
    p.actual_start_date,c.effective_on-1,'contract_change','contract_change',NULL,'ended',
    jsonb_build_object('supply_contract_change_id',c.id,'continued_by_supply_period_id',p.id),p.market_start_at,change_at,p.market_state_version);

  UPDATE public.customer_contracts SET status='active',lifecycle_stage='active',actual_start_date=c.effective_on,
    confirmed_start_date=coalesce(confirmed_start_date,c.effective_on),billing_eligible_at=coalesce(billing_eligible_at,now()),
    billing_eligibility_source='activate_customer_supply_v1',updated_by=p_actor,updated_at=now(),
    metadata=coalesce(metadata,'{}'::jsonb)||jsonb_build_object('supply_period_id',p.id,'supply_contract_change_id',c.id,'replaces_contract_id',c.old_contract_id)
   WHERE id=c.new_contract_id AND company_id=p_company_id;
  INSERT INTO public.customer_contract_events(company_id,customer_contract_id,customer_id,event_type,happened_at,note,metadata,actor_user_id)
  VALUES(p_company_id,c.new_contract_id,c.customer_id,'activated',now(),'Avtalet gäller den pågående leveransen från och med '||c.effective_on||'.',
    jsonb_build_object('supply_contract_change_id',c.id,'replaces_contract_id',c.old_contract_id,'idempotency_key',v_key||':activated'),p_actor);

  UPDATE public.customer_supply_contract_changes SET status='applied',closed_period_id=h_id,market_image=market,previous_image=before_image,
    applied_image=after_image,applied_by=p_actor,applied_at=now(),checked_at=now(),result_code=NULL,result_message=NULL WHERE id=c.id RETURNING * INTO c;

  -- Ofakturerade mätvärden prövas om mot rätt del. Mätvärden i färdiga underlag rörs inte.
  UPDATE public.normalized_metering_values n SET supply_period_id=CASE WHEN n.period_end<=change_at THEN h_id ELSE p.id END,
    billing_status='pending_match',billing_gate_status='pending_match',billing_gate_reasons='[]'::jsonb,billing_gate_snapshot='{}'::jsonb,updated_at=now()
   WHERE n.company_id=p_company_id AND n.metering_point_id=p.metering_point_id AND n.supply_period_id=p.id AND n.revision_status='current'
     AND NOT EXISTS (SELECT FROM public.billing_underlay_items i JOIN gridex_billing_source.underlay_bindings b
       ON b.underlay_id=i.billing_underlay_id AND b.company_id=i.company_id
       WHERE i.company_id=p_company_id AND i.source_normalized_metering_value_id=n.id);
  UPDATE public.metering_values m SET billing_status=n.billing_status,billing_gate_status=n.billing_gate_status,billing_gate_reasons=n.billing_gate_reasons,
    billing_gate_snapshot=n.billing_gate_snapshot,supply_period_id=n.supply_period_id
    FROM public.normalized_metering_values n WHERE n.company_id=p_company_id AND n.metering_point_id=p.metering_point_id
     AND n.source_metering_value_id=m.id AND m.company_id=p_company_id AND n.revision_status='current'
     AND n.supply_period_id IN (h_id,p.id) AND n.billing_gate_status='pending_match';

  -- Kontroll i samma transaktion: leveransens underlag måste gälla i båda delarna, annars rullas allt tillbaka.
  IF gridex_received_sources.billing_supply_basis_v1(p_company_id,h_id,(before_image->>'market_start_at')::timestamptz,change_at)->'qualified' IS DISTINCT FROM 'true'::jsonb
    OR gridex_received_sources.billing_supply_basis_v1(p_company_id,p.id,change_at,change_at+interval '1 hour')->'qualified' IS DISTINCT FROM 'true'::jsonb THEN
    RAISE EXCEPTION 'supply_contract_change_supply_basis_lost' USING ERRCODE='23514';
  END IF;

  INSERT INTO public.audit_logs(company_id,actor_user_id,system_actor,actor_type,entity_type,entity_id,action,old_values,new_values,metadata)
  VALUES(p_company_id,p_actor,CASE WHEN p_actor IS NULL THEN 'supply_contract_change' END,CASE WHEN p_actor IS NULL THEN 'system' ELSE 'user' END,
    'customer_supply_period',p.id::text,'supply_contract_changed',before_image,after_image,
    jsonb_build_object('supply_contract_change_id',c.id,'closed_supply_period_id',h_id,'customer_id',c.customer_id));
  INSERT INTO public.customer_operation_events(company_id,customer_id,metering_point_id,event_code,title,message,status,severity,source,visibility,payload,idempotency_key)
  VALUES(p_company_id,c.customer_id,c.metering_point_id,'supply.contract_changed','Nytt avtal gäller',
    'Det nya avtalet gäller från och med '||c.effective_on||'. Leveransen fortsatte utan avbrott och inget meddelande skickades till nätägaren.',
    'completed','info','supply_contract_change','tenant',jsonb_build_object('supply_contract_change_id',c.id,'contract_id',c.new_contract_id,'previous_contract_id',c.old_contract_id),v_key)
  ON CONFLICT (company_id,idempotency_key) WHERE idempotency_key IS NOT NULL DO NOTHING;
  RETURN jsonb_build_object('status','applied','changeId',c.id,'effectiveOn',c.effective_on,'closedPeriodId',h_id,'supplyPeriodId',p.id,'existing',false);
END $$;

-- Planera ett byte, och verkställ det direkt om dagen redan är inne. Utan datum väljs första möjliga
-- månadsskifte. Samma begäran igen ger samma byte.
CREATE FUNCTION public.gridex_plan_supply_contract_change_v1(p_company_id uuid, p_new_contract_id uuid, p_effective_on date DEFAULT NULL,
  p_not_before date DEFAULT NULL, p_origin text DEFAULT 'staff', p_actor_user_id uuid DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE c public.customer_supply_contract_changes%rowtype; new_c public.customer_contracts%rowtype; v_period uuid; verdict jsonb; v_code text; v_message text; v_result jsonb;
BEGIN
  PERFORM gridex_billing_source.require_supply_contract_change_caller_v1(p_company_id);
  IF p_new_contract_id IS NULL OR p_origin IS NULL OR p_origin NOT IN ('staff','contract_signed') OR (p_origin='staff' AND p_actor_user_id IS NULL) THEN
    RAISE EXCEPTION 'supply_contract_change_payload_invalid' USING ERRCODE='22023'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('supply-contract-change:'||p_company_id::text||':'||p_new_contract_id::text,0));
  SELECT * INTO c FROM public.customer_supply_contract_changes WHERE company_id=p_company_id AND new_contract_id=p_new_contract_id AND status<>'cancelled' FOR UPDATE;
  IF c.status='applied' THEN RETURN gridex_billing_source.apply_supply_contract_change_v1(p_company_id,c.id,p_actor_user_id); END IF;
  SELECT * INTO new_c FROM public.customer_contracts WHERE id=p_new_contract_id AND company_id=p_company_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'supply_contract_change_contract_not_found' USING ERRCODE='P0002'; END IF;
  v_period:=c.supply_period_id;
  IF v_period IS NULL THEN
    SELECT CASE WHEN count(*)=1 THEN (array_agg(sp.id))[1] END INTO v_period FROM public.customer_supply_periods sp
     WHERE sp.company_id=p_company_id AND sp.customer_id=new_c.customer_id AND sp.metering_point_id=new_c.metering_point_id
       AND sp.contract_id IS NOT NULL AND sp.status IN ('active','confirmed_by_grid_owner','ending');
  END IF;
  verdict:=CASE WHEN v_period IS NULL THEN jsonb_build_object('ok',false,'code',CASE WHEN new_c.metering_point_id IS NULL THEN 'new_contract_scope' ELSE 'supply_not_found' END)
    ELSE gridex_billing_source.assess_supply_contract_change_v1(p_company_id,v_period,p_new_contract_id,p_effective_on,p_not_before) END;
  v_code:=verdict->>'code';
  IF v_code IS NULL AND EXISTS (SELECT FROM public.customer_supply_contract_changes x WHERE x.company_id=p_company_id AND x.supply_period_id=v_period
      AND x.status='planned' AND x.id IS DISTINCT FROM c.id) THEN v_code:='change_exists'; END IF;
  IF v_code IS NOT NULL THEN
    v_message:=gridex_billing_source.supply_contract_change_message_v1(v_code,(verdict->>'earliestOn')::date);
    -- Personalens försök med fel dag ändrar inte en redan sparad plan.
    IF c.id IS NOT NULL AND (p_origin='contract_signed' OR c.status IN ('requested','needs_review')) THEN
      UPDATE public.customer_supply_contract_changes SET
        status=CASE WHEN v_code IN ('new_contract_not_signed','new_contract_withdrawn') THEN 'cancelled'
          -- Leveransen har inte börjat: vänta, ingen åtgärd behövs.
          WHEN v_code='supply_not_started' THEN 'requested' ELSE 'needs_review' END,
        result_code=v_code,result_message=v_message,checked_at=now(),
        cancelled_at=CASE WHEN v_code IN ('new_contract_not_signed','new_contract_withdrawn') THEN now() END WHERE id=c.id RETURNING * INTO c;
      IF c.status='needs_review' THEN
        PERFORM gridex_billing_source.supply_contract_change_task_v1(p_company_id,c.customer_id,NULL,c.metering_point_id,c.new_contract_id,v_code,(verdict->>'earliestOn')::date);
      END IF;
    END IF;
    RETURN jsonb_build_object('status','refused','changeId',c.id,'code',v_code,'message',v_message,'earliestOn',verdict->'earliestOn');
  END IF;
  IF c.id IS NULL THEN
    INSERT INTO public.customer_supply_contract_changes(company_id,customer_id,metering_point_id,supply_period_id,old_contract_id,new_contract_id,effective_on,status,origin,requested_by,checked_at)
    VALUES(p_company_id,(verdict->>'customerId')::uuid,(verdict->>'meteringPointId')::uuid,v_period,(verdict->>'oldContractId')::uuid,p_new_contract_id,
      (verdict->>'effectiveOn')::date,'planned',p_origin,p_actor_user_id,now()) RETURNING * INTO c;
  ELSE
    UPDATE public.customer_supply_contract_changes SET status='planned',effective_on=(verdict->>'effectiveOn')::date,old_contract_id=(verdict->>'oldContractId')::uuid,
      result_code=NULL,result_message=NULL,checked_at=now(),requested_by=coalesce(p_actor_user_id,requested_by) WHERE id=c.id RETURNING * INTO c;
  END IF;
  INSERT INTO public.audit_logs(company_id,actor_user_id,system_actor,actor_type,entity_type,entity_id,action,new_values,metadata)
  VALUES(p_company_id,p_actor_user_id,CASE WHEN p_actor_user_id IS NULL THEN 'supply_contract_change' END,CASE WHEN p_actor_user_id IS NULL THEN 'system' ELSE 'user' END,
    'customer_contract',p_new_contract_id::text,'supply_contract_change_planned',
    jsonb_build_object('effective_on',c.effective_on,'supply_period_id',c.supply_period_id,'old_contract_id',c.old_contract_id),
    jsonb_build_object('supply_contract_change_id',c.id,'customer_id',c.customer_id,'origin',p_origin));
  UPDATE public.customer_operation_tasks t SET status='done',resolved_at=now(),updated_at=now() WHERE t.company_id=p_company_id AND t.customer_id=c.customer_id
    AND t.task_type='supply_contract_change_review' AND t.status IN ('open','in_progress','blocked') AND t.metadata->>'contract_id'=p_new_contract_id::text;
  v_result:=gridex_billing_source.apply_supply_contract_change_v1(p_company_id,c.id,p_actor_user_id);
  RETURN v_result||jsonb_strip_nulls(jsonb_build_object('uncoveredFrom',verdict->'uncoveredFrom','uncoveredTo',verdict->'uncoveredTo'));
END $$;

CREATE FUNCTION public.gridex_apply_supply_contract_change_v1(p_company_id uuid, p_change_id uuid, p_actor_user_id uuid DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  PERFORM gridex_billing_source.require_supply_contract_change_caller_v1(p_company_id);
  RETURN gridex_billing_source.apply_supply_contract_change_v1(p_company_id,p_change_id,p_actor_user_id);
END $$;

CREATE FUNCTION public.gridex_cancel_supply_contract_change_v1(p_company_id uuid, p_change_id uuid, p_reason text, p_actor_user_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE c public.customer_supply_contract_changes%rowtype;
BEGIN
  PERFORM gridex_billing_source.require_supply_contract_change_caller_v1(p_company_id);
  IF p_actor_user_id IS NULL OR length(btrim(coalesce(p_reason,''))) NOT BETWEEN 3 AND 500 THEN
    RAISE EXCEPTION 'supply_contract_change_payload_invalid' USING ERRCODE='22023'; END IF;
  SELECT * INTO c FROM public.customer_supply_contract_changes WHERE id=p_change_id AND company_id=p_company_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'supply_contract_change_not_found' USING ERRCODE='P0002'; END IF;
  IF c.status IN ('applied','cancelled') THEN RETURN jsonb_build_object('status',c.status,'changeId',c.id,'existing',true); END IF;
  UPDATE public.customer_supply_contract_changes SET status='cancelled',cancelled_at=now(),cancelled_by=p_actor_user_id,result_code='cancelled_by_staff',
    result_message=btrim(p_reason) WHERE id=c.id;
  INSERT INTO public.audit_logs(company_id,actor_user_id,actor_type,entity_type,entity_id,action,old_values,metadata)
  VALUES(p_company_id,p_actor_user_id,'user','customer_contract',c.new_contract_id::text,'supply_contract_change_cancelled',
    jsonb_build_object('effective_on',c.effective_on,'status',c.status),
    jsonb_build_object('supply_contract_change_id',c.id,'customer_id',c.customer_id,'reason',btrim(p_reason)));
  RETURN jsonb_build_object('status','cancelled','changeId',c.id,'existing',false);
END $$;

DO $acl2$
DECLARE f record;
BEGIN
  FOR f IN SELECT p.oid::regprocedure AS sig, n.nspname FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
    WHERE (n.nspname='gridex_billing_source' AND p.proname IN ('supply_contract_change_message_v1','next_month_start_v1','assess_supply_contract_change_v1',
        'request_supply_contract_change_v1','supply_contract_change_task_v1','require_supply_contract_change_caller_v1','apply_supply_contract_change_v1'))
      OR (n.nspname='public' AND p.proname IN ('gridex_plan_supply_contract_change_v1','gridex_apply_supply_contract_change_v1','gridex_cancel_supply_contract_change_v1')) LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated, service_role', f.sig);
    IF f.nspname='public' THEN EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', f.sig); END IF;
  END LOOP;
END $acl2$;

-- Produktionen har (utanför fångsten) ett unikt index som bara tillåter ett signerat eller aktivt avtal per
-- kund och anläggning. Det hindrar kunden från att skriva under ett nytt avtal medan det gamla gäller.
-- Skyddet behålls per status: högst ett aktivt och högst ett signerat avtal som väntar på att ta över.
DO $live_index$
BEGIN
  IF to_regclass('public.uq_customer_contracts_one_live_per_customer_site') IS NULL THEN RETURN; END IF;
  CREATE UNIQUE INDEX uq_customer_contracts_one_per_status_customer_site ON public.customer_contracts
    (customer_id, site_id, coalesce(nullif(lower(energy_direction),''),'consumption'), status)
    WHERE site_id IS NOT NULL AND status IN ('signed','active');
  DROP INDEX public.uq_customer_contracts_one_live_per_customer_site;
END $live_index$;
COMMIT;
