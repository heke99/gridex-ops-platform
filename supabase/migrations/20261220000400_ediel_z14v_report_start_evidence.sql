-- R44.3 R15, Handbok 11.3.3. Only fresh positive Z14V approvals.
-- Preserve prior receipts, other installations, Z14N, VH and Z15.
DO $migration$
DECLARE
  signature CONSTANT text := 'gridex_received_sources.apply_permission_group_v1(uuid,uuid,uuid,uuid,jsonb,uuid,jsonb,boolean)';
  predecessor_sha256 CONSTANT text := 'f51d566f50337fd3375430eac77b0560687e399f2c4e588c99af2c7e30d7c506';
  qualified_sha256 CONSTANT text := '48be4ff071fc25d8a6030fd161f74fcd3d460a033bf1ef7e9aa0b9e572f9e355';
  needle CONSTANT text := $needle$   ELSE RETURN jsonb_build_object('applied',false,'reason','permission_business_reason_unqualified'); END IF;$needle$;
  guard CONSTANT text := $guard$    -- R44.3 R15 / F302. Compare the correct physical Z13 request, even
    -- when multiple installations share an LI. Keep the existing unique
    -- customer-bound unspecified-point case. Never infer a later contract
    -- from the reply itself. Unexplained starts require individual review.
    IF mode='S17' THEN
     DECLARE requested jsonb; src record; segment jsonb; own_line boolean; found_start boolean;
     BEGIN
      SELECT x INTO STRICT requested FROM jsonb_array_elements(original->'objects') x
       WHERE x->>'li'=p.rff_li_reference AND (x->>'point' IS NULL OR
        (x->>'point'=a->>'point' AND x->>'identityAgency' IS NOT DISTINCT FROM a->>'identityAgency'));
      IF requested->>'reportStart' IS DISTINCT FROM a->>'reportStart'
         OR (a->>'reportStart' ~ '^[0-9]{8}([01][0-9]|2[0-3])[0-5][0-9]$') IS NOT TRUE THEN
       RETURN jsonb_build_object('applied',false,'reason','permission_report_start_review_required');
      END IF;
      -- The projection retains the value but not the DTM format qualifier.
      -- Use the same UNA-aware lexer for every fragment of this point.
      FOR src IN SELECT * FROM (VALUES (origin.raw_payload,requested),(m.raw_payload,a)) AS inputs(payload,obj) LOOP
       own_line:=false; found_start:=false;
       FOR segment IN SELECT value FROM jsonb_array_elements(gridex_received_sources.closure_wire_tokens_v2(src.payload))
                      ORDER BY (value->>'index')::integer LOOP
        IF segment->>'tag'='LIN' THEN
         own_line:=(src.obj->'lineIndexes') @> jsonb_build_array(segment->'index');
        ELSIF own_line AND segment->>'tag'='DTM' AND segment#>>'{elements,1,0}'='90' THEN
         IF segment#>'{elements,1}' IS DISTINCT FROM jsonb_build_array('90',src.obj->>'reportStart','203') THEN
          RETURN jsonb_build_object('applied',false,'reason','permission_report_start_review_required');
         END IF;
         found_start:=true;
        END IF;
       END LOOP;
       IF NOT found_start THEN
        RETURN jsonb_build_object('applied',false,'reason','permission_report_start_review_required');
       END IF;
      END LOOP;
     END;
    END IF;
$guard$;
  function_id pg_catalog.regprocedure := pg_catalog.to_regprocedure(signature);
  original pg_catalog.pg_proc%ROWTYPE;
  qualified pg_catalog.pg_proc%ROWTYPE;
  definition text;
  body text;
  actual_sha256 text;
BEGIN
  IF function_id IS NULL THEN
    RAISE EXCEPTION 'permission_r15_predecessor_required' USING ERRCODE = '55000';
  END IF;
  SELECT * INTO STRICT original FROM pg_catalog.pg_proc WHERE oid = function_id;
  IF original.prokind IS DISTINCT FROM 'f'
    OR original.prolang IS DISTINCT FROM (SELECT oid FROM pg_catalog.pg_language WHERE lanname = 'plpgsql')
    OR original.prorettype IS DISTINCT FROM 'pg_catalog.jsonb'::pg_catalog.regtype
    OR original.prosecdef IS DISTINCT FROM true
    OR original.proconfig IS DISTINCT FROM ARRAY['search_path=pg_catalog','TimeZone=UTC']
  THEN
    RAISE EXCEPTION 'permission_r15_predecessor_required' USING ERRCODE = '55000';
  END IF;

  actual_sha256 := pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(original.prosrc,'UTF8')),'hex');
  IF actual_sha256 = qualified_sha256 THEN RETURN; END IF;
  IF actual_sha256 IS DISTINCT FROM predecessor_sha256
    OR length(original.prosrc)-length(replace(original.prosrc,needle,'')) <> length(needle)
  THEN
    RAISE EXCEPTION 'permission_r15_predecessor_required' USING ERRCODE = '55000';
  END IF;

  body := replace(original.prosrc,needle,guard||needle);
  definition := pg_catalog.pg_get_functiondef(function_id);
  IF length(definition)-length(replace(definition,original.prosrc,'')) <> length(original.prosrc)
    OR pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(body,'UTF8')),'hex') IS DISTINCT FROM qualified_sha256
  THEN
    RAISE EXCEPTION 'permission_r15_definition_changed' USING ERRCODE = '55000';
  END IF;
  EXECUTE replace(definition,original.prosrc,body);
  SELECT * INTO STRICT qualified FROM pg_catalog.pg_proc WHERE oid = function_id;
  IF qualified.prosrc IS DISTINCT FROM body
    OR (to_jsonb(qualified)-'prosrc') IS DISTINCT FROM (to_jsonb(original)-'prosrc')
  THEN
    RAISE EXCEPTION 'permission_r15_authority_changed' USING ERRCODE = '55000';
  END IF;
END
$migration$;
