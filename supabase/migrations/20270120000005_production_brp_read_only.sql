-- r4456: NY.53, NY.60, PB.03, PB.04
BEGIN;
SET LOCAL check_function_bodies = on;
SET LOCAL lock_timeout = '5s';

-- Derive the two private snapshot checks from the installed register checks.
-- Only this read path may omit the four FOR SHARE clauses. The source functions
-- and the write path for enabling an offer retain the original locking protocol.
DO $change$
DECLARE
  basis regprocedure := 'gridex_brp_sources.registry_basis_v1(uuid,text,text,text,text,timestamptz,uuid)';
  registered regprocedure := 'gridex_brp_changes.registered_brp_v1(uuid,text,text,text,text,timestamptz)';
  gaps regprocedure := 'gridex_production_settings.production_brp_gaps_v1(uuid)';
  source text; definition text; properties jsonb;
  basis_call constant text := 'gridex_brp_sources.registry_basis_v1(c, env, dso, grid, g.brp_ediel_id, at, g.id)';
  check_call constant text := $check$gridex_brp_changes.registered_brp_v1(
     p_company,'production',g.dso_ediel_id,a.area,'production',statement_timestamp())$check$;
BEGIN
  SELECT p.prosrc, pg_get_functiondef(p.oid) INTO STRICT source, definition FROM pg_proc p WHERE p.oid=basis;
  IF encode(sha256(convert_to(source,'UTF8')),'hex') <> '188b5633adb45e051772cb4f047cecbe686492d7f6d114ee9de7cbe8b9c53dbd'
    OR cardinality(string_to_array(source,' FOR SHARE;')) <> 5
    OR NOT starts_with(definition,'CREATE OR REPLACE FUNCTION gridex_brp_sources.registry_basis_v1(')
  THEN RAISE EXCEPTION 'production_registry_basis_predecessor_changed'; END IF;
  definition := replace(definition,'CREATE OR REPLACE FUNCTION gridex_brp_sources.registry_basis_v1(',
    'CREATE FUNCTION gridex_production_settings.read_registry_basis_v1(');
  EXECUTE replace(definition,source,replace(source,' FOR SHARE;',';'));

  SELECT p.prosrc, pg_get_functiondef(p.oid) INTO STRICT source, definition FROM pg_proc p WHERE p.oid=registered;
  IF encode(sha256(convert_to(source,'UTF8')),'hex') <> 'ebd6f640b4fe1bd418844ea4df02c5aa0e4d9d48e243a67faa73d14d4cbb36a2'
    OR strpos(source,basis_call)=0
    OR NOT starts_with(definition,'CREATE OR REPLACE FUNCTION gridex_brp_changes.registered_brp_v1(')
  THEN RAISE EXCEPTION 'production_registered_brp_predecessor_changed'; END IF;
  definition := replace(definition,'CREATE OR REPLACE FUNCTION gridex_brp_changes.registered_brp_v1(',
    'CREATE FUNCTION gridex_production_settings.read_registered_brp_v1(');
  EXECUTE replace(definition,basis_call,replace(basis_call,'gridex_brp_sources.registry_basis_v1',
    'gridex_production_settings.read_registry_basis_v1'));

  SELECT p.prosrc, pg_get_functiondef(p.oid), to_jsonb(p)-'prosrc' INTO STRICT source, definition, properties
    FROM pg_proc p WHERE p.oid=gaps;
  IF encode(sha256(convert_to(source,'UTF8')),'hex') <> 'ed0ba5ad48e80de001a362ad30844c63c00849e9bcc170ac082ea6d14ba6dcf6'
    OR strpos(source,check_call)=0
  THEN RAISE EXCEPTION 'production_brp_gaps_predecessor_changed'; END IF;
  EXECUTE replace(definition,check_call,
    '(CASE WHEN current_setting(''transaction_read_only'') = ''on'' THEN ' ||
    replace(check_call,'gridex_brp_changes.registered_brp_v1','gridex_production_settings.read_registered_brp_v1') ||
    ' ELSE ' || check_call || ' END)');
  IF NOT EXISTS (SELECT FROM pg_proc p WHERE p.oid=gaps AND to_jsonb(p)-'prosrc'=properties AND p.prosrc<>source)
  THEN RAISE EXCEPTION 'production_brp_gaps_catalog_changed'; END IF;
END $change$;

ALTER FUNCTION gridex_production_settings.read_registry_basis_v1(uuid,text,text,text,text,timestamptz,uuid) STABLE;
ALTER FUNCTION gridex_production_settings.read_registered_brp_v1(uuid,text,text,text,text,timestamptz) STABLE;
REVOKE ALL ON FUNCTION gridex_production_settings.read_registry_basis_v1(uuid,text,text,text,text,timestamptz,uuid),
  gridex_production_settings.read_registered_brp_v1(uuid,text,text,text,text,timestamptz)
  FROM PUBLIC, anon, authenticated, service_role;
COMMIT;
