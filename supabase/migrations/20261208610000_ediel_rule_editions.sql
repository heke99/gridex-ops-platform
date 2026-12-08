-- Ediel-regelregistrets utgåvor i databasen (rättningsplan 2026-12-07, steg 2).
-- Utgåvorna publiceras bara med genererade framåtmigreringar:
--   node scripts/generate-ediel-rule-edition-sql.cjs --migration <ny migrering>
-- Tabellen är oföränderlig. Bara service_role får läsa, och bara funktionerna
-- i schemat (SECURITY DEFINER med låst search_path) läser åt andra.
-- Ingen roll utom migreringens ägare kan skriva. Ägaren kan fortfarande ändra
-- tabellen med DDL (t.ex. stänga av triggers); det skyddet ligger i migreringsgranskningen.

CREATE SCHEMA gridex_ediel_rules;
REVOKE ALL ON SCHEMA gridex_ediel_rules FROM PUBLIC, anon, authenticated, service_role;
GRANT USAGE ON SCHEMA gridex_ediel_rules TO service_role;

CREATE TABLE gridex_ediel_rules.editions (
  ordinal bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  -- Datahash: det som publiceras (regeldata som påverkar beteendet, perioder, parametrar).
  -- Beredskapen jämför den med koden.
  edition_data_hash text NOT NULL CHECK (edition_data_hash ~ '^[0-9a-f]{64}$'),
  -- Källhash (EDIEL_RULE_EDITION_HASH) för spårbarhet till koden.
  edition_hash text NOT NULL CHECK (edition_hash ~ '^[0-9a-f]{64}$'),
  edition jsonb NOT NULL,
  published_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT editions_data_hash_matches CHECK (edition->>'editionDataHash' = edition_data_hash),
  CONSTRAINT editions_hash_matches CHECK (edition->>'editionHash' = edition_hash),
  CONSTRAINT editions_schema CHECK (edition->>'schema' = 'gridex-ediel-rule-edition-v1'),
  CONSTRAINT editions_rules_object CHECK (jsonb_typeof(edition->'regler') = 'object')
);
CREATE INDEX editions_data_hash_idx ON gridex_ediel_rules.editions (edition_data_hash, ordinal);
COMMENT ON TABLE gridex_ediel_rules.editions IS
  'Publicerade utgåvor av Ediel-regelregistret. Oföränderlig. Senaste ordinal är gällande utgåva. Skrivs bara av genererade migreringar.';

-- Strukturkontroll vid publicering: varje regel har perioder i ordning utan överlapp,
-- med datum eller null och params som objekt.
CREATE FUNCTION gridex_ediel_rules.validate_edition() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  rule record;
  period record;
  previous_end date;
  first_period boolean;
  period_start date;
  period_end date;
BEGIN
  FOR rule IN SELECT key, value FROM jsonb_each(NEW.edition->'regler') LOOP
    IF rule.key !~ '^[A-Z0-9][A-Z0-9-]*$' OR jsonb_typeof(rule.value->'perioder') IS DISTINCT FROM 'array'
       OR jsonb_array_length(rule.value->'perioder') = 0 THEN
      RAISE EXCEPTION 'ediel_rule_edition_invalid_rule:%', rule.key USING ERRCODE = '22023';
    END IF;
    previous_end := NULL;
    first_period := true;
    FOR period IN SELECT value FROM jsonb_array_elements(rule.value->'perioder') WITH ORDINALITY AS p(value, n) ORDER BY n LOOP
      IF jsonb_typeof(period.value->'params') IS DISTINCT FROM 'object'
         OR jsonb_typeof(period.value->'giltigFran') NOT IN ('string', 'null')
         OR jsonb_typeof(period.value->'giltigTill') NOT IN ('string', 'null')
         OR coalesce(period.value->>'giltigFran', '2000-01-01') !~ '^\d{4}-\d{2}-\d{2}$'
         OR coalesce(period.value->>'giltigTill', '2000-01-01') !~ '^\d{4}-\d{2}-\d{2}$' THEN
        RAISE EXCEPTION 'ediel_rule_edition_invalid_period:%', rule.key USING ERRCODE = '22023';
      END IF;
      period_start := (period.value->>'giltigFran')::date;
      period_end := (period.value->>'giltigTill')::date;
      IF period_start IS NOT NULL AND period_end IS NOT NULL AND period_start > period_end THEN
        RAISE EXCEPTION 'ediel_rule_edition_invalid_period:%', rule.key USING ERRCODE = '22023';
      END IF;
      IF NOT first_period AND (previous_end IS NULL OR period_start IS NULL OR period_start <= previous_end) THEN
        RAISE EXCEPTION 'ediel_rule_edition_overlapping_periods:%', rule.key USING ERRCODE = '22023';
      END IF;
      previous_end := period_end;
      first_period := false;
    END LOOP;
  END LOOP;
  RETURN NEW;
END
$$;

CREATE FUNCTION gridex_ediel_rules.immutable() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  RAISE EXCEPTION 'ediel_rule_edition_immutable' USING ERRCODE = '55000';
END
$$;

CREATE TRIGGER validate_edition BEFORE INSERT ON gridex_ediel_rules.editions
  FOR EACH ROW EXECUTE FUNCTION gridex_ediel_rules.validate_edition();
CREATE TRIGGER immutable_rows BEFORE UPDATE OR DELETE ON gridex_ediel_rules.editions
  FOR EACH ROW EXECUTE FUNCTION gridex_ediel_rules.immutable();
CREATE TRIGGER immutable_truncate BEFORE TRUNCATE ON gridex_ediel_rules.editions
  FOR EACH STATEMENT EXECUTE FUNCTION gridex_ediel_rules.immutable();

ALTER TABLE gridex_ediel_rules.editions ENABLE ROW LEVEL SECURITY;
ALTER TABLE gridex_ediel_rules.editions FORCE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE gridex_ediel_rules.editions FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON TABLE gridex_ediel_rules.editions TO service_role;
-- Bara läsning för service_role (rolbypassrls) och schemats SECURITY DEFINER-funktioner.
-- Ingen policy: anon och authenticated saknar både grants och policy och nekas.

-- Gällande utgåva: senast publicerad.
CREATE FUNCTION gridex_ediel_rules.current_edition() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT e.edition FROM gridex_ediel_rules.editions e ORDER BY e.ordinal DESC LIMIT 1
$$;

-- Parametern `p_key` i regelns period som gäller den svenska kalenderdagen för `p_at`.
-- Samma periodval som registret i TS (lib/ediel/rules/registry.ts). Fail closed.
CREATE FUNCTION gridex_ediel_rules.param(p_rule_id text, p_key text, p_at timestamptz) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  edition jsonb;
  day date;
  selected jsonb;
BEGIN
  IF p_rule_id IS NULL OR p_key IS NULL OR p_at IS NULL OR NOT isfinite(p_at) THEN
    RAISE EXCEPTION 'ediel_rule_param_input_invalid' USING ERRCODE = '22023';
  END IF;
  edition := gridex_ediel_rules.current_edition();
  IF edition IS NULL THEN
    RAISE EXCEPTION 'ediel_rule_edition_missing' USING ERRCODE = 'P0002';
  END IF;
  IF NOT (edition->'regler') ? p_rule_id THEN
    RAISE EXCEPTION 'ediel_rule_unknown:%', p_rule_id USING ERRCODE = 'P0002';
  END IF;
  day := (p_at AT TIME ZONE 'Europe/Stockholm')::date;
  SELECT p.value INTO selected
  FROM jsonb_array_elements(edition->'regler'->p_rule_id->'perioder') WITH ORDINALITY AS p(value, n)
  WHERE (p.value->>'giltigFran' IS NULL OR (p.value->>'giltigFran')::date <= day)
    AND (p.value->>'giltigTill' IS NULL OR day <= (p.value->>'giltigTill')::date)
  ORDER BY p.n
  LIMIT 1;
  IF selected IS NULL THEN
    RAISE EXCEPTION 'ediel_rule_not_valid:%:%', p_rule_id, day USING ERRCODE = 'P0002';
  END IF;
  IF NOT (selected->'params') ? p_key THEN
    RAISE EXCEPTION 'ediel_rule_param_unknown:%:%', p_rule_id, p_key USING ERRCODE = 'P0002';
  END IF;
  RETURN selected->'params'->p_key;
END
$$;

-- Beredskapen i TS: gällande utgåva och om kodens datahash finns i historiken.
CREATE FUNCTION public.gridex_ediel_rule_edition_status_v1(p_data_hash text) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT jsonb_build_object(
    'currentDataHash', current_edition.edition_data_hash,
    'currentSourceHash', current_edition.edition_hash,
    'currentOrdinal', current_edition.ordinal,
    'codeOrdinal', (SELECT max(e.ordinal) FROM gridex_ediel_rules.editions e WHERE e.edition_data_hash = p_data_hash))
  FROM (SELECT NULL::int AS one) seed
  LEFT JOIN LATERAL (
    SELECT e.edition_data_hash, e.edition_hash, e.ordinal FROM gridex_ediel_rules.editions e ORDER BY e.ordinal DESC LIMIT 1
  ) current_edition ON true
$$;

REVOKE ALL ON ALL FUNCTIONS IN SCHEMA gridex_ediel_rules FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION gridex_ediel_rules.param(text, text, timestamptz) TO service_role;
GRANT EXECUTE ON FUNCTION gridex_ediel_rules.current_edition() TO service_role;
REVOKE ALL ON FUNCTION public.gridex_ediel_rule_edition_status_v1(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_ediel_rule_edition_status_v1(text) TO service_role;
