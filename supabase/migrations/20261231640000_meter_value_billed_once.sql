-- Rad 4v (samlad åtgärdsplan 2026-12-19, fakturakedjan FK-09): ett mätvärde får bara
-- ingå i ett fakturerat underlag per bolag och mätpunkt.
--
-- Tidigare fanns bara unikhet inom ett och samma underlag
-- (ux_billing_underlay_items_normalized_source, ux_billing_underlay_items_meter_value).
-- Motorn (FK-09) undviker dubbletter vid månadsgränsen, men databasen hindrade inte att
-- samma källvärde hamnade i två låsta underlag, till exempel om ett underlag skapas igen
-- för en annan period.
--
-- Ett underlag räknas som fakturerat när det har låsts mot sina källor
-- (gridex_billing_source.underlay_bindings). Låsningen skrivs i samma transaktion som
-- underlaget och dess rader (public.gridex_store_billing_underlay), och raderna kan
-- därefter inte ändras (billing_source_finalized_immutable). En ny tabell,
-- gridex_billing_source.billed_meter_values, får en rad per källvärde när underlaget
-- låses: bolag, mätpunkt, källa (normaliserat värde eller äldre mätvärde) och värdets ID.
-- Primärnyckeln gör att samma värde bara kan låsas en gång per bolag och mätpunkt, även
-- när två transaktioner försöker samtidigt. En krock stoppar låsningen med
-- billing_meter_value_already_billed (23505) och hela transaktionen rullas tillbaka. Felets
-- DETAIL namnger bolag och avtal, så att körningen kan hålla just det avtalet för granskning.
--
-- Befintliga data: alla redan låsta underlag förs in. Om något källvärde redan finns i
-- två låsta underlag, eller en rad saknar mätpunkt, stoppar migreringen med antalen.
-- Inget raderas eller ändras. Rapporten scripts/sql/meter-value-billed-once-conflicts.sql
-- (bara läsning) visar vilka underlag det gäller.
--
-- Migreringen förutsätter inte 20261029105939 (osignerade avtal), som saknas i ops-dev;
-- den kontrollerar bara de tabeller den själv läser.
BEGIN;
SET LOCAL lock_timeout = '5s';

DO $prerequisites$
BEGIN
  IF to_regclass('gridex_billing_source.underlay_bindings') IS NULL
    OR to_regclass('public.billing_underlays') IS NULL
    OR to_regclass('public.billing_underlay_items') IS NULL THEN
    RAISE EXCEPTION 'meter_value_billed_once_prerequisite_missing' USING ERRCODE = '55000';
  END IF;
END
$prerequisites$;

CREATE TABLE gridex_billing_source.billed_meter_values (
  company_id uuid NOT NULL,
  metering_point_id uuid NOT NULL,
  source_kind text NOT NULL CHECK (source_kind IN ('normalized_metering_value', 'metering_value')),
  source_value_id uuid NOT NULL,
  underlay_id uuid NOT NULL REFERENCES gridex_billing_source.underlay_bindings(underlay_id),
  recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT billed_meter_values_once PRIMARY KEY (company_id, metering_point_id, source_kind, source_value_id)
);
CREATE INDEX billed_meter_values_underlay_idx ON gridex_billing_source.billed_meter_values (underlay_id);
ALTER TABLE gridex_billing_source.billed_meter_values ENABLE ROW LEVEL SECURITY;
ALTER TABLE gridex_billing_source.billed_meter_values FORCE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE gridex_billing_source.billed_meter_values FROM PUBLIC, anon, authenticated, service_role;

-- Raderna är lika oföränderliga som låsningen de kommer från.
CREATE FUNCTION gridex_billing_source.billed_meter_values_immutable_v1() RETURNS trigger
  LANGUAGE plpgsql SET search_path TO 'pg_catalog' AS $$
BEGIN
  RAISE EXCEPTION 'billed_meter_values_immutable' USING ERRCODE = '55000';
END
$$;
CREATE TRIGGER billed_meter_values_immutable BEFORE UPDATE OR DELETE ON gridex_billing_source.billed_meter_values
  FOR EACH ROW EXECUTE FUNCTION gridex_billing_source.billed_meter_values_immutable_v1();
CREATE TRIGGER billed_meter_values_immutable_truncate BEFORE TRUNCATE ON gridex_billing_source.billed_meter_values
  FOR EACH STATEMENT EXECUTE FUNCTION gridex_billing_source.billed_meter_values_immutable_v1();

-- Källvärdena i ett låst underlag, med underlagets mätpunkt. Samma läsning används av
-- låsningen, av inläsningen av befintliga data och av rapporten.
CREATE FUNCTION gridex_billing_source.underlay_meter_values_v1(p_company uuid, p_underlay uuid)
  RETURNS TABLE (metering_point_id uuid, source_kind text, source_value_id uuid, scope_ok boolean)
  LANGUAGE sql STABLE SET search_path TO 'pg_catalog' AS $$
  SELECT DISTINCT u.metering_point_id, s.kind, s.value_id,
    u.metering_point_id IS NOT NULL AND u.company_id = p_company AND i.company_id = p_company
      AND (i.metering_point_id IS NULL OR i.metering_point_id = u.metering_point_id) AS scope_ok
  FROM public.billing_underlay_items i
  JOIN public.billing_underlays u ON u.id = i.billing_underlay_id
  CROSS JOIN LATERAL (VALUES ('normalized_metering_value', i.source_normalized_metering_value_id),
                             ('metering_value', i.meter_value_id)) AS s(kind, value_id)
  WHERE i.billing_underlay_id = p_underlay AND s.value_id IS NOT NULL
$$;
REVOKE ALL ON FUNCTION gridex_billing_source.underlay_meter_values_v1(uuid, uuid) FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION gridex_billing_source.record_billed_meter_values_v1() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
BEGIN
  IF EXISTS (SELECT FROM gridex_billing_source.underlay_meter_values_v1(NEW.company_id, NEW.underlay_id) v
             WHERE NOT v.scope_ok) THEN
    RAISE EXCEPTION 'billing_meter_value_scope_mismatch' USING ERRCODE = '23514';
  END IF;
  BEGIN
    INSERT INTO gridex_billing_source.billed_meter_values (company_id, metering_point_id, source_kind, source_value_id, underlay_id)
    SELECT NEW.company_id, v.metering_point_id, v.source_kind, v.source_value_id, NEW.underlay_id
    FROM gridex_billing_source.underlay_meter_values_v1(NEW.company_id, NEW.underlay_id) v;
  EXCEPTION WHEN unique_violation THEN
    RAISE EXCEPTION 'billing_meter_value_already_billed' USING ERRCODE = '23505',
      DETAIL = jsonb_build_object('companyId', NEW.company_id, 'contractId',
        (SELECT u.contract_id FROM public.billing_underlays u WHERE u.id = NEW.underlay_id AND u.company_id = NEW.company_id))::text;
  END;
  RETURN NULL;
END
$$;
REVOKE ALL ON FUNCTION gridex_billing_source.record_billed_meter_values_v1() FROM PUBLIC, anon, authenticated, service_role;

-- Befintliga låsta underlag. Krockar stoppar migreringen med antal; inget raderas.
DO $existing$
DECLARE
  conflicting_values bigint;
  conflicting_underlays bigint;
  unscoped_items bigint;
BEGIN
  WITH existing AS (
    SELECT b.company_id, b.underlay_id, v.*
    FROM gridex_billing_source.underlay_bindings b
    CROSS JOIN LATERAL gridex_billing_source.underlay_meter_values_v1(b.company_id, b.underlay_id) v
  ), clashes AS (
    SELECT e.company_id, e.metering_point_id, e.source_kind, e.source_value_id, array_agg(e.underlay_id) AS underlays
    FROM existing e WHERE e.scope_ok
    GROUP BY e.company_id, e.metering_point_id, e.source_kind, e.source_value_id
    HAVING count(*) > 1
  )
  SELECT (SELECT count(*) FROM clashes),
    (SELECT count(DISTINCT u) FROM clashes c CROSS JOIN LATERAL unnest(c.underlays) u),
    (SELECT count(*) FROM existing e WHERE NOT e.scope_ok)
  INTO conflicting_values, conflicting_underlays, unscoped_items;
  IF conflicting_values > 0 OR unscoped_items > 0 THEN
    RAISE EXCEPTION 'meter_value_billed_once_existing_conflicts: % källvärden i % låsta underlag, % värden utan giltig mätpunkt',
      conflicting_values, conflicting_underlays, unscoped_items
      USING ERRCODE = '23505',
        HINT = 'Kör scripts/sql/meter-value-billed-once-conflicts.sql (bara läsning) och rätta underlagen innan migreringen körs igen.';
  END IF;
  INSERT INTO gridex_billing_source.billed_meter_values (company_id, metering_point_id, source_kind, source_value_id, underlay_id)
  SELECT b.company_id, v.metering_point_id, v.source_kind, v.source_value_id, b.underlay_id
  FROM gridex_billing_source.underlay_bindings b
  CROSS JOIN LATERAL gridex_billing_source.underlay_meter_values_v1(b.company_id, b.underlay_id) v;
END
$existing$;

CREATE TRIGGER billed_meter_values_record AFTER INSERT ON gridex_billing_source.underlay_bindings
  FOR EACH ROW EXECUTE FUNCTION gridex_billing_source.record_billed_meter_values_v1();

COMMIT;
