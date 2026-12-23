-- Ett avtal utan vald mätpunkt gäller anläggningens enda mätpunkt.
--
-- "Ingen specifik mätpunkt" är förvalt när avtal upprättas. Avtalsbytet stannade då i granskning och mätpunkten går inte
-- att rätta efter signering (gridex_lock_signed_customer_contract, oförändrad).
--   * Före signering fylls mätpunkten i när anläggningen har exakt en.
--   * Ett redan signerat avtal utan mätpunkt godtas vid bytet när kund och anläggning stämmer och anläggningen har exakt en
--     mätpunkt. Avtalet ändras inte: den genomförda bytesraden visar vilken mätpunkt det gäller, och faktureringen läser den.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL check_function_bodies = on;

-- Anläggningens enda mätpunkt för kunden, annars null. Arkiverade och avslutade mätpunkter räknas inte.
CREATE FUNCTION gridex_billing_source.site_single_metering_point_v1(p_company uuid, p_customer uuid, p_site uuid) RETURNS uuid
LANGUAGE sql STABLE SET search_path = pg_catalog AS $f$
  SELECT CASE WHEN count(*) = 1 AND bool_and(m.customer_id = p_customer) THEN (array_agg(m.id))[1] END
  FROM public.metering_points m
  WHERE m.company_id = p_company AND p_site IN (m.site_id, m.customer_site_id) AND m.archived_at IS NULL AND m.closed_at IS NULL
$f$;

-- Gäller avtalet mätpunkten? Egen uppgift i avtalet, eller ett genomfört byte där avtalet saknade mätpunkt.
CREATE FUNCTION gridex_billing_source.contract_covers_point_v1(contract public.customer_contracts, p_point uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog AS $f$
  SELECT coalesce(CASE WHEN contract.metering_point_id IS NOT NULL THEN contract.metering_point_id = p_point
    ELSE EXISTS (SELECT FROM public.customer_supply_contract_changes x WHERE x.company_id = contract.company_id AND x.customer_id = contract.customer_id
      AND x.new_contract_id = contract.id AND x.metering_point_id = p_point AND x.status = 'applied') END, false)
$f$;
REVOKE ALL ON FUNCTION gridex_billing_source.site_single_metering_point_v1(uuid, uuid, uuid), gridex_billing_source.contract_covers_point_v1(public.customer_contracts, uuid)
  FROM PUBLIC, anon, authenticated, service_role;

-- Körs före avtalets prisområde (ac_), som läser mätpunkten. Rör aldrig ett signerat eller låst avtal.
CREATE FUNCTION public.gridex_fill_contract_single_metering_point_v1() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $f$
BEGIN
  IF tg_op = 'UPDATE' THEN
    -- Under signering ändras inget kunden redan kan ha framför sig, utom när anläggningen själv kopplas nu.
    IF old.signed_at IS NOT NULL OR old.locked_at IS NOT NULL OR old.status NOT IN ('draft', 'pending_signature')
      OR (old.status <> 'draft' AND coalesce(new.customer_site_id, new.site_id) IS NOT DISTINCT FROM coalesce(old.customer_site_id, old.site_id)) THEN
      RETURN new;
    END IF;
  END IF;
  new.metering_point_id := gridex_billing_source.site_single_metering_point_v1(new.company_id, new.customer_id, coalesce(new.customer_site_id, new.site_id));
  RETURN new;
END
$f$;
REVOKE ALL ON FUNCTION public.gridex_fill_contract_single_metering_point_v1() FROM PUBLIC, anon, authenticated, service_role;
CREATE TRIGGER aa_customer_contracts_single_metering_point_v1 BEFORE INSERT OR UPDATE ON public.customer_contracts
  FOR EACH ROW WHEN (new.metering_point_id IS NULL AND new.signed_at IS NULL AND new.locked_at IS NULL AND new.energy_direction = 'consumption'
    AND new.status IN ('draft', 'pending_signature') AND coalesce(new.customer_site_id, new.site_id) IS NOT NULL)
  EXECUTE FUNCTION public.gridex_fill_contract_single_metering_point_v1();

DO $patch$
DECLARE
  edit text[];
  definition text;
BEGIN
  FOREACH edit SLICE 1 IN ARRAY ARRAY[
    ['gridex_billing_source.assess_supply_contract_change_v1(uuid,uuid,uuid,date,date)',
     'new_c.metering_point_id IS DISTINCT FROM p.metering_point_id',
     'coalesce(new_c.metering_point_id,gridex_billing_source.site_single_metering_point_v1(p_company_id,new_c.customer_id,coalesce(new_c.customer_site_id,new_c.site_id))) IS DISTINCT FROM p.metering_point_id'],
    ['public.gridex_plan_supply_contract_change_v1(uuid,uuid,date,date,text,uuid)',
     'sp.metering_point_id=new_c.metering_point_id',
     'sp.metering_point_id=coalesce(new_c.metering_point_id,gridex_billing_source.site_single_metering_point_v1(p_company_id,new_c.customer_id,coalesce(new_c.customer_site_id,new_c.site_id)))'],
    ['gridex_billing_source.ordinary_ended_supply_v1(public.customer_supply_periods,public.customer_contracts,timestamptz,timestamptz)',
     'AND period.company_id=contract.company_id AND period.customer_id=contract.customer_id AND period.metering_point_id=contract.metering_point_id',
     'AND period.company_id=contract.company_id AND period.customer_id=contract.customer_id AND gridex_billing_source.contract_covers_point_v1(contract,period.metering_point_id)'],
    ['gridex_billing_source.supply_contract_change_message_v1(text,date)',
     'Det nya avtalet gäller inte samma kund, anläggning och mätpunkt som den pågående leveransen.',
     'Det nya avtalet gäller inte samma kund, anläggning och mätpunkt som den pågående leveransen, eller så saknar det mätpunkt trots att anläggningen har flera. Upprätta avtalet på nytt med rätt mätpunkt och låt kunden signera det.'],
    ['public.gridex_set_metering_billing_gate(uuid,uuid,uuid,jsonb)',
     'ct.metering_point_id IS DISTINCT FROM n.metering_point_id',
     'NOT gridex_billing_source.contract_covers_point_v1(ct,n.metering_point_id)'],
    ['public.gridex_store_billing_underlay(uuid,jsonb,jsonb,uuid)',
     'sp.metering_point_id IS DISTINCT FROM ct.metering_point_id',
     'NOT gridex_billing_source.contract_covers_point_v1(ct,sp.metering_point_id)'],
    ['gridex_billing_source.lock_price_series_members_v1(uuid,uuid,uuid,uuid,uuid,text,jsonb)',
     'c.metering_point_id=p_point',
     'gridex_billing_source.contract_covers_point_v1(c,p_point)'],
    -- Bara dygnets täckning (20261223200000): leveransraden själv pekar på avtalet och mätpunkten.
    ['public.gridex_metering_day_direction_v1(uuid,uuid,uuid,timestamptz,timestamptz)',
     'ct.metering_point_id = sp.metering_point_id',
     'coalesce(ct.metering_point_id, sp.metering_point_id) = sp.metering_point_id']
  ] LOOP
    definition := pg_get_functiondef(edit[1]::regprocedure);
    IF length(definition) - length(replace(definition, edit[2], '')) <> length(edit[2]) THEN
      RAISE EXCEPTION 'contract_point_anchor_missing: %', edit[1] USING ERRCODE = '55000';
    END IF;
    EXECUTE replace(definition, edit[2], edit[3]);
  END LOOP;
END
$patch$;

COMMIT;
