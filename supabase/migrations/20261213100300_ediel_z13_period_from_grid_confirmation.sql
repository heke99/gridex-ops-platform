-- Steg 11, G2-D-Z13-NATAVTALSSTART: Gridex Z13 som energitjänsteföretag hölls när nätavtalets
-- startdatum saknades i det granskade nätavtalsunderlaget (authentic_dso_network_contract_period_required).
-- Nätägarens bekräftelse (Z14) kan fastställa perioden när datumet saknas (härlett ur EIFS
-- 2025:1 12 kap.). Nu prövas perioden utan nätavtalsstart mot treårsgränsen, och resultatet
-- anger networkStartFromGridConfirmation = true. Ett angivet startdatum prövas som förut.
-- Bara villkoren byts i de två funktionerna; förkropparna är pinnade.
DO $z13$
DECLARE
  target record;
  function_id pg_catalog.regprocedure;
  before_update pg_catalog.pg_proc%ROWTYPE;
  after_update pg_catalog.pg_proc%ROWTYPE;
  definition text;
  updated_body text;
  pair text[];
BEGIN
  FOR target IN SELECT * FROM (VALUES
    ('gridex_service_permission.evaluate_request_period_v1(text,timestamp with time zone,timestamp with time zone,date,date,date)',
     '0eb75b13cb9c7040b922aae6bb6c5a204b058362caf798de92000b5f4d02020f',
     ARRAY[
       ' OR network_start IS NULL OR NOT isfinite(day) OR NOT isfinite(network_start)', ' OR NOT isfinite(day) OR network_start IS NOT NULL AND NOT isfinite(network_start)', '1',
       '''networkStart'',network_start,', '''networkStart'',network_start,''networkStartFromGridConfirmation'',network_start IS NULL,', '1'
     ]),
    ('gridex_service_permission.current_request_timing_v1(uuid,uuid,uuid,bigint,boolean)',
     'a3e32fe9ba8cfdd0a9842ee92aa202031536f6177e68a9c345ee5bd898eec4bb',
     ARRAY['x.permission_network_contract_start IS NOT NULL AND ', '', '2'])
  ) AS targets(signature, body_sha256, replacements)
  LOOP
    function_id := pg_catalog.to_regprocedure(target.signature);
    IF function_id IS NULL THEN
      RAISE EXCEPTION 'ediel_z13_network_start_prerequisite_missing: %', target.signature USING ERRCODE = '55000';
    END IF;
    SELECT * INTO STRICT before_update FROM pg_catalog.pg_proc WHERE oid = function_id;
    IF before_update.prorettype IS DISTINCT FROM 'pg_catalog.jsonb'::pg_catalog.regtype
      OR pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(before_update.prosrc, 'UTF8')), 'hex') IS DISTINCT FROM target.body_sha256
    THEN
      RAISE EXCEPTION 'ediel_z13_network_start_prerequisite_changed: %', target.signature USING ERRCODE = '55000';
    END IF;
    updated_body := before_update.prosrc;
    FOR i IN 0 .. (array_length(target.replacements, 1) / 3) - 1 LOOP
      pair := target.replacements[i * 3 + 1 : i * 3 + 3];
      IF (length(updated_body) - length(replace(updated_body, pair[1], ''))) <> pair[3]::int * length(pair[1]) THEN
        RAISE EXCEPTION 'ediel_z13_network_start_predicate_changed: %', target.signature USING ERRCODE = '55000';
      END IF;
      updated_body := replace(updated_body, pair[1], pair[2]);
    END LOOP;
    definition := pg_catalog.pg_get_functiondef(function_id);
    IF length(definition) - length(replace(definition, before_update.prosrc, '')) <> length(before_update.prosrc) THEN
      RAISE EXCEPTION 'ediel_z13_network_start_definition_changed: %', target.signature USING ERRCODE = '55000';
    END IF;
    EXECUTE replace(definition, before_update.prosrc, updated_body);
    SELECT * INTO STRICT after_update FROM pg_catalog.pg_proc WHERE oid = function_id;
    IF after_update.prosrc IS DISTINCT FROM updated_body
      OR (to_jsonb(after_update) - 'prosrc') IS DISTINCT FROM (to_jsonb(before_update) - 'prosrc') THEN
      RAISE EXCEPTION 'ediel_z13_network_start_authority_changed: %', target.signature USING ERRCODE = '55000';
    END IF;
  END LOOP;
END
$z13$;
