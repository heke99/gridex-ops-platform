-- U 25.A-5 pp.94–97,127. This is a review of one IDE containing two
-- different quantities. It never grants either quantity a billing effect.
BEGIN;
SET LOCAL lock_timeout='3s';

-- Compile the immutable wire constants from the pinned edition once.
DO $compile$
DECLARE
  rules CONSTANT jsonb := gridex_ediel_rules.current_edition();
  utilts CONSTANT text := rules#>>'{regler,UTILTS-VERSION,perioder,2,params,versioner,0}';
  definition text := $definition$
CREATE FUNCTION gridex_e66_intake.is_peak_energy_v1(p_raw text,p_application text,p_tx text)
RETURNS boolean LANGUAGE plpgsql IMMUTABLE SET search_path TO pg_catalog AS $pair$
DECLARE
  tokens jsonb := gridex_utilts_binding.wire_tokens_v1(p_raw);
  mark text := CASE WHEN left(p_raw,3)='UNA' THEN substr(p_raw,6,1) ELSE '.' END;
  t jsonb;
  pos integer;
  ide integer;
  seq_ids text[] := ARRAY[]::text[];
  seq_id text;
  qty integer;
  peak integer;
  energy integer;
  amount text;
  stamp text;
BEGIN
  IF mark NOT IN ('.',',') OR jsonb_typeof(tokens) IS DISTINCT FROM 'array'
    OR nullif(btrim(p_tx),'') IS NULL
    OR (p_application ~ '^23-(DDQ|DGI)-E66-(S|T)$') IS NOT TRUE
    OR tokens#>>'{0,tag}' IS DISTINCT FROM 'UNB'
    OR tokens#>'{0,elements,7}' IS DISTINCT FROM jsonb_build_array(p_application)
    OR tokens#>>'{1,tag}' IS DISTINCT FROM 'UNH'
    OR tokens#>'{1,elements,2}' IS DISTINCT FROM '["UTILTS","D","02B","UN","@utilts@"]'::jsonb
    OR tokens#>>'{2,tag}' IS DISTINCT FROM 'BGM'
    OR tokens#>>'{2,elements,1,0}' IS DISTINCT FROM 'E66'
    OR tokens#>>'{-2,tag}' IS DISTINCT FROM 'UNT'
    OR tokens#>>'{-1,tag}' IS DISTINCT FROM 'UNZ'
  THEN RETURN false; END IF;

  FOR t IN SELECT value FROM jsonb_array_elements(tokens) LOOP
    pos := (t->>'index')::integer;
    CASE t->>'tag'
      WHEN 'UNB' THEN IF pos<>0 THEN RETURN false; END IF;
      WHEN 'UNH' THEN IF pos<>1 THEN RETURN false; END IF;
      WHEN 'BGM' THEN IF pos<>2 THEN RETURN false; END IF;
      WHEN 'UNT' THEN IF pos<>jsonb_array_length(tokens)-2 THEN RETURN false; END IF;
      WHEN 'UNZ' THEN IF pos<>jsonb_array_length(tokens)-1 THEN RETURN false; END IF;
      WHEN 'IDE' THEN
        IF ide IS NOT NULL OR t#>'{elements,1}' IS DISTINCT FROM '["24"]'::jsonb
          OR t#>'{elements,2}' IS DISTINCT FROM jsonb_build_array(p_tx)
        THEN RETURN false; END IF;
        ide := pos;
      WHEN 'SEQ' THEN
        seq_id := t#>>'{elements,2,0}';
        IF ide IS NULL OR nullif(btrim(seq_id),'') IS NULL OR seq_id=ANY(seq_ids)
          OR cardinality(seq_ids)>=2 OR (cardinality(seq_ids)>0 AND qty IS NULL)
        THEN RETURN false; END IF;
        seq_ids := array_append(seq_ids,seq_id);
        qty := NULL;
      WHEN 'QTY' THEN
        IF cardinality(seq_ids)=0 OR qty IS NOT NULL THEN RETURN false; END IF;
        qty := pos;
        IF peak IS NULL AND t->'elements'='[["QTY"],["42","NULL"]]'::jsonb THEN
          peak := pos;
        ELSE
          amount := t#>>'{elements,1,1}';
          IF energy IS NOT NULL OR amount IS NULL OR length(amount)>35
            OR t->'elements' IS DISTINCT FROM jsonb_build_array(jsonb_build_array('QTY'),jsonb_build_array('136',amount))
            OR amount !~ (CASE mark WHEN ',' THEN '^-?[0-9]+(,[0-9]+)?$' ELSE '^-?[0-9]+([.][0-9]+)?$' END)
          THEN RETURN false; END IF;
          energy := pos;
        END IF;
      WHEN 'DTM' THEN
        -- SG5 registration precedes both observations. F530b is optional
        -- for the peak. An unused inbound energy time is never its time.
        IF (cardinality(seq_ids)>0 AND t#>>'{elements,1,0}'='597') OR qty IS NOT NULL THEN
          IF qty IS NULL OR pos<>qty+1 OR t#>>'{elements,1,0}' IS DISTINCT FROM '597'
          THEN RETURN false; END IF;
          IF qty=peak THEN
            stamp := t#>>'{elements,1,1}';
            IF (stamp ~ '^[0-9]{12}$') IS NOT TRUE
              OR t->'elements' IS DISTINCT FROM jsonb_build_array(jsonb_build_array('DTM'),jsonb_build_array('597',stamp,'203'))
              OR substr(stamp,9,2)::integer>23 OR right(stamp,2)::integer>59
            THEN RETURN false; END IF;
            PERFORM make_date(left(stamp,4)::integer,substr(stamp,5,2)::integer,substr(stamp,7,2)::integer);
          END IF;
        END IF;
      ELSE NULL;
    END CASE;
  END LOOP;
  RETURN cardinality(seq_ids)=2 AND peak IS NOT NULL AND energy IS NOT NULL;
EXCEPTION WHEN datetime_field_overflow OR invalid_text_representation THEN RETURN false;
END
$pair$;
$definition$;
BEGIN
  IF rules->>'editionDataHash' IS DISTINCT FROM '8dddc773d751cf4d04f77f993801854ef73388b360f55f3c7f1ed195431a88af'
     OR utilts IS NULL OR utilts !~ '^[A-Z0-9]{6}$'
  THEN RAISE EXCEPTION 'Unexpected Ediel wire profile edition'; END IF;
  definition := replace(definition, '@utilts@', utilts);
  EXECUTE definition;
END
$compile$;
REVOKE ALL ON FUNCTION gridex_e66_intake.is_peak_energy_v1(text,text,text)
  FROM PUBLIC,anon,authenticated,service_role;

-- Freeze the 717 authorization, assessment, locking and receipt behavior for
-- a separate operation. Neither entry can create or replay the other's hold.
DO $derive$
DECLARE
  body text;
  original constant text := 'gridex_e66_intake.is_missing_peak_v1(';
  phase_name constant text := '''missing_peak_review''';
BEGIN
  SELECT p.prosrc INTO STRICT body FROM pg_catalog.pg_proc p
    WHERE p.oid='gridex_e66_intake.hold_missing_peak_v1(uuid,text,uuid,uuid,uuid,uuid,uuid,text)'::regprocedure;
  IF encode(sha256(convert_to(body,'UTF8')),'hex')
       IS DISTINCT FROM 'b9be6504a4606c4d721f51040625145420664862b19b28708cf106596492bfec'
    OR cardinality(string_to_array(body,original))<>2
    OR cardinality(string_to_array(body,phase_name))<>4
  THEN RAISE EXCEPTION 'e66_peak_energy_predecessor_changed'; END IF;
  body := replace(replace(body,original,'gridex_e66_intake.is_peak_energy_v1('),
                  phase_name,'''peak_energy_review''');
  EXECUTE format($ddl$
    CREATE FUNCTION gridex_e66_intake.hold_peak_energy_v1(
      p_company uuid, p_environment text, p_mailbox uuid, p_source uuid,
      p_actor uuid, p_lease uuid, p_assessment uuid, p_tx text
    ) RETURNS jsonb LANGUAGE plpgsql SET search_path TO pg_catalog AS %L
  $ddl$,body);
END
$derive$;
REVOKE ALL ON FUNCTION gridex_e66_intake.hold_peak_energy_v1(uuid,text,uuid,uuid,uuid,uuid,uuid,text)
  FROM PUBLIC,anon,authenticated,service_role;

-- Add a disjoint command to the existing service-role RPC. All original
-- operations keep their full bodies, OID and permissions.
DO $adapter$
DECLARE
  owner oid := 'public.gridex_commit_e66_qualification_v1(uuid,text,uuid,uuid,uuid,uuid,jsonb)'::regprocedure;
  before_metadata jsonb;
  body text;
  definition text;
  anchor text := $anchor$ IF p_transactions->>'operation'='hold_missing_peak_review' THEN$anchor$;
  addition text := $entry$ IF p_transactions->>'operation'='hold_peak_energy_review' THEN
  IF jsonb_typeof(p_transactions->'transactionId') IS DISTINCT FROM 'string'
    OR jsonb_typeof(p_transactions->'assessmentId') IS DISTINCT FROM 'string'
    OR (p_transactions->>'assessmentId')::uuid::text IS DISTINCT FROM p_transactions->>'assessmentId'
    OR p_transactions - ARRAY['operation','assessmentId','transactionId'] <> '{}'::jsonb
  THEN RAISE EXCEPTION 'e66_peak_energy_command_invalid' USING ERRCODE='22023'; END IF;
  RETURN gridex_e66_intake.hold_peak_energy_v1(
    p_company,p_environment,p_mailbox,p_source,p_actor,p_lease,
    (p_transactions->>'assessmentId')::uuid,p_transactions->>'transactionId');
 END IF;
$entry$;
BEGIN
  SELECT p.prosrc,pg_get_functiondef(owner),to_jsonb(p)-'prosrc'
    INTO STRICT body,definition,before_metadata FROM pg_catalog.pg_proc p WHERE p.oid=owner;
  IF encode(sha256(convert_to(body,'UTF8')),'hex')
    IS DISTINCT FROM '2405010dc854be0b1f494a5c99df706facec8be3f3fb5acd96ac976a44c01666'
    OR cardinality(string_to_array(body,anchor))<>2 THEN
    RAISE EXCEPTION 'e66_peak_energy_adapter_owner_changed';
  END IF;
  EXECUTE replace(definition,body,replace(body,anchor,addition||anchor));
  IF (SELECT to_jsonb(p)-'prosrc' FROM pg_catalog.pg_proc p WHERE p.oid=owner)
       IS DISTINCT FROM before_metadata
    OR (SELECT p.prosrc FROM pg_catalog.pg_proc p WHERE p.oid=owner)
       IS DISTINCT FROM replace(body,anchor,addition||anchor)
  THEN RAISE EXCEPTION 'e66_peak_energy_adapter_changed'; END IF;
END
$adapter$;
SELECT gridex_ediel_wire_namespace.inspect_legacy_v1();
COMMIT;
