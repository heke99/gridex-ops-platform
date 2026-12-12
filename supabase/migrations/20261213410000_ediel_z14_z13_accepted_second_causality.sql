-- EDIEL Z14/Z13 servicebehörighet: uppföljning av #1361 (20261208840000) och 20261212000100.
-- received_z14_reporting_source_basis_v1 kräver att Z13-originalets accepterade transportförsök
-- (accepted->>'observedAt', mikrosekunder) inte är senare än den mottagna källans source_received_at
-- (IMAP INTERNALDATE, hela sekunder). Ett svar inom samma sekund som acceptansen räknades som mottaget
-- före originalet. Acceptansens tid trunkeras nu till sekund i just denna kausala jämförelse.
-- Skyddat förkroppsmönster: nuvarande prosrc-sha256 (efter 20261212000100), prolang, prorettype,
-- prosecdef och proconfig pinnas; ACL får inte ge PUBLIC/anon/authenticated EXECUTE; predikatet måste
-- förekomma exakt en gång; endast prosrc ändras.
DO $migration$
DECLARE
  function_id pg_catalog.regprocedure;
  before_update pg_catalog.pg_proc%ROWTYPE;
  after_update pg_catalog.pg_proc%ROWTYPE;
  definition text;
  updated_body text;
  signature CONSTANT text := 'gridex_received_sources.received_z14_reporting_source_basis_v1(uuid,uuid)';
  body_sha256 CONSTANT text := 'fda19a091a2dba4e7e644496c0f81d945511620f405b06a678f04cdfc82b3217';
  old_predicate CONSTANT text := 'OR (accepted->>''observedAt'')::timestamptz>s.source_received_at';
  new_predicate CONSTANT text := 'OR pg_catalog.date_trunc(''second'',(accepted->>''observedAt'')::timestamptz)>s.source_received_at';
BEGIN
  function_id := pg_catalog.to_regprocedure(signature);
  IF function_id IS NULL THEN
    RAISE EXCEPTION 'ediel_z14_accepted_second_causality_prerequisite_missing: %', signature USING ERRCODE = '55000';
  END IF;
  SELECT * INTO STRICT before_update FROM pg_catalog.pg_proc WHERE oid = function_id;
  IF before_update.prokind IS DISTINCT FROM 'f'
    OR before_update.prolang IS DISTINCT FROM (SELECT oid FROM pg_catalog.pg_language WHERE lanname = 'plpgsql')
    OR before_update.prorettype IS DISTINCT FROM 'pg_catalog.jsonb'::pg_catalog.regtype
    OR before_update.prosecdef IS DISTINCT FROM true
    OR before_update.proconfig IS DISTINCT FROM ARRAY['search_path=pg_catalog', 'TimeZone=UTC']
    OR before_update.proacl IS NULL
    OR EXISTS (SELECT 1 FROM pg_catalog.aclexplode(before_update.proacl) acl
      WHERE acl.privilege_type = 'EXECUTE' AND (acl.grantee = 0
        OR acl.grantee IN (SELECT oid FROM pg_catalog.pg_roles WHERE rolname IN ('anon', 'authenticated'))))
    OR pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(before_update.prosrc, 'UTF8')), 'hex')
      IS DISTINCT FROM body_sha256
  THEN
    RAISE EXCEPTION 'ediel_z14_accepted_second_causality_prerequisite_changed: %', signature USING ERRCODE = '55000';
  END IF;
  IF length(before_update.prosrc) - length(replace(before_update.prosrc, old_predicate, '')) <> length(old_predicate) THEN
    RAISE EXCEPTION 'ediel_z14_accepted_second_causality_predicate_changed: %', signature USING ERRCODE = '55000';
  END IF;
  updated_body := replace(before_update.prosrc, old_predicate, new_predicate);
  definition := pg_catalog.pg_get_functiondef(function_id);
  IF length(definition) - length(replace(definition, before_update.prosrc, '')) <> length(before_update.prosrc) THEN
    RAISE EXCEPTION 'ediel_z14_accepted_second_causality_definition_changed: %', signature USING ERRCODE = '55000';
  END IF;
  EXECUTE replace(definition, before_update.prosrc, updated_body);
  SELECT * INTO STRICT after_update FROM pg_catalog.pg_proc WHERE oid = function_id;
  IF after_update.prosrc IS DISTINCT FROM updated_body
    OR (to_jsonb(after_update) - 'prosrc') IS DISTINCT FROM (to_jsonb(before_update) - 'prosrc') THEN
    RAISE EXCEPTION 'ediel_z14_accepted_second_causality_authority_changed: %', signature USING ERRCODE = '55000';
  END IF;
END
$migration$;
