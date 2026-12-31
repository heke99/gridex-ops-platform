BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL search_path=pg_catalog;
SET LOCAL check_function_bodies=on;
DO $guard$
DECLARE
  target regprocedure;
  original text;
  replacement text;
  body text;
  anchor text;
  bound text;
  spec record;
BEGIN
  IF (SELECT count(*) FROM pg_attribute
    WHERE attrelid='public.powers_of_attorney'::regclass AND NOT attisdropped AND
      ((attname IN ('valid_from','valid_to') AND atttypid IN ('date'::regtype, 'timestamptz'::regtype))
       OR (attname='valid_until' AND atttypid='date'::regtype)
       OR (attname='expires_at' AND atttypid='timestamptz'::regtype))) <> 4
    OR (SELECT count(DISTINCT atttypid) FROM pg_attribute
      WHERE attrelid='public.powers_of_attorney'::regclass AND NOT attisdropped
        AND attname IN ('valid_from','valid_to')) <> 1
    OR (SELECT count(*) FROM pg_proc WHERE pronamespace='public'::regnamespace
      AND proname='gridex_poa_validity_end_v1') <> 1
    OR (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc
      WHERE oid='public.gridex_poa_validity_end_v1(date,date)'::regprocedure)
      IS DISTINCT FROM 'e9f1e48743413c67b8dffb9087c7c90cd2262ad0021fe309ca85364a8058fe21'
  THEN RAISE EXCEPTION 'poa_type_prerequisite_changed' USING ERRCODE='55000'; END IF;

  FOR spec IN SELECT * FROM (VALUES
    ('public.gridex_expire_overdue_powers_of_attorney_v1(integer)', '08027bec9c5d38d4e30ec9d2e76fefeb6083478f174efd0987e2d02befb8844c', '', 2, true),
    ('public.gridex_sync_poa_expires_at()', '07b639a40a808e0365ce8251d217a290e49b71c1027b575622b65cf2d793566d', 'new.', 1, false),
    ('public.gridex_finalize_signature_before_new_business_v1(text,text,text,text,boolean,text[],text)', 'f1c05963dcec01314b423bfc12828deee36cf1d10af3780cf18017447730ca93', NULL, 0, true)
  ) AS s(routine, digest, prefix, occurrences, definer)
  LOOP
    target := spec.routine::regprocedure;
    SELECT pg_get_functiondef(oid),prosrc INTO original,body FROM pg_proc
      WHERE oid=target AND prosecdef=spec.definer AND prolang=(SELECT oid FROM pg_language WHERE lanname='plpgsql');
    IF NOT FOUND OR encode(sha256(convert_to(body,'UTF8')),'hex') IS DISTINCT FROM spec.digest THEN
      RAISE EXCEPTION 'poa_function_prerequisite_changed' USING ERRCODE='55000';
    END IF;
    IF spec.prefix IS NOT NULL THEN
      anchor := format('public.gridex_poa_validity_end_v1(%1$svalid_to, %1$svalid_until)', spec.prefix);
      IF cardinality(string_to_array(original,anchor)) <> 1+spec.occurrences THEN
        RAISE EXCEPTION 'poa_boundary_anchor_changed' USING ERRCODE='55000';
      END IF;
      bound := format($expr$(CASE WHEN pg_typeof(%1$svalid_to)='date'::regtype
        THEN public.gridex_poa_validity_end_v1(%1$svalid_to::date, %1$svalid_until)
        ELSE least(%1$svalid_to::timestamptz,public.gridex_poa_validity_end_v1(NULL::date,%1$svalid_until)) END)$expr$,spec.prefix);
      replacement := replace(original,anchor,bound);
      IF spec.prefix='' THEN
        replacement := replace(replacement,'order by least(valid_to, valid_until), id','order by '||bound||', id');
      END IF;
    ELSE
      -- This writer knows its own input is an inclusive Swedish calendar day.
      -- The signed snapshot and original scope dates must stay date-only.
      replacement := replace(original,'  v_valid_to date;',
        E'  v_valid_to date;\n  v_poa_start_storage public.powers_of_attorney.valid_from%TYPE;\n  v_poa_end_storage public.powers_of_attorney.valid_to%TYPE;');
      replacement := replace(replacement,'    v_poa_snapshot:=jsonb_build_object(',
        $writer$    IF pg_typeof(v_poa_start_storage)='date'::regtype THEN
      v_poa_start_storage:=v_valid_from;
    ELSE
      v_poa_start_storage:=v_valid_from::timestamp AT TIME ZONE 'Europe/Stockholm';
    END IF;
    IF pg_typeof(v_poa_end_storage)='date'::regtype THEN
      v_poa_end_storage:=v_valid_to;
    ELSE
      v_poa_end_storage:=public.gridex_poa_validity_end_v1(v_valid_to,NULL::date);
    END IF;
    v_poa_snapshot:=jsonb_build_object($writer$);
      replacement := replace(replacement,',v_valid_from,v_valid_to,v_valid_to,',',v_poa_start_storage,v_poa_end_storage,v_valid_to,');
      IF cardinality(string_to_array(replacement,'v_poa_start_storage'))<>6
         OR cardinality(string_to_array(replacement,'v_poa_end_storage'))<>6 THEN
        RAISE EXCEPTION 'poa_writer_anchor_changed' USING ERRCODE='55000';
      END IF;
    END IF;
    IF replacement IS NOT DISTINCT FROM original THEN RAISE EXCEPTION 'poa_no_change'; END IF;
    EXECUTE replacement;
  END LOOP;
END $guard$;

-- Install the archive reader and the writer together so no mixed pair is exposed.
DO $guard$
DECLARE
  target regprocedure := 'public.gridex_complete_online_signature_poa_archive_v1(uuid,uuid,uuid,uuid,uuid,text,text,text,bigint)'::regprocedure;
  original text;
  body text;
  spot constant text := '  a:=p.metadata->''document_archive'';';
  comparison constant text := 's.valid_from is distinct from p.valid_from or s.valid_to is distinct from p.valid_to';
  insertion constant text := 'p.signed_scope_snapshot,p.valid_from,p.valid_to,';
BEGIN
  SELECT pg_get_functiondef(oid),prosrc INTO original,body FROM pg_proc WHERE oid=target
    AND prosecdef AND proconfig=ARRAY['search_path=pg_catalog'] AND prorettype='jsonb'::regtype
    AND prolang=(SELECT oid FROM pg_language WHERE lanname='plpgsql');
  IF NOT FOUND OR encode(sha256(convert_to(body,'UTF8')),'hex') IS DISTINCT FROM
    '2c1ef36fc7aa9e8cedd6f303594fd14883227e83dcacbf1ce13be72dea121d51'
    OR cardinality(string_to_array(original,spot))<>2 OR cardinality(string_to_array(original,comparison))<>2
    OR cardinality(string_to_array(original,insertion))<>2
    OR cardinality(string_to_array(original,'  v_document_id uuid;'))<>2
    OR (SELECT count(*) FROM pg_attribute WHERE attrelid='public.authorization_scopes'::regclass
      AND attname IN ('valid_from','valid_to') AND atttypid='date'::regtype AND NOT attisdropped)<>2
    OR (SELECT count(*) FROM pg_attribute WHERE attrelid='public.powers_of_attorney'::regclass
      AND attname IN ('valid_from','valid_to') AND atttypid IN ('date'::regtype,'timestamptz'::regtype) AND NOT attisdropped)<>2
    OR (SELECT count(DISTINCT atttypid) FROM pg_attribute WHERE attrelid='public.powers_of_attorney'::regclass
      AND attname IN ('valid_from','valid_to') AND NOT attisdropped)<>1
    THEN RAISE EXCEPTION 'poa_archive_source_changed' USING ERRCODE='55000'; END IF;
  original:=replace(original,'  v_document_id uuid;',E'  v_document_id uuid;\n  archive_from date;\n  archive_to date;');
  original:=replace(original,spot,$dates$
  IF pg_typeof(p.valid_from)='date'::regtype THEN
    archive_from:=p.valid_from;
    archive_to:=p.valid_to;
  ELSE
    -- The signed snapshot is checked against the contract above.
    -- Require its exact Stockholm midnights. Never round a partial day.
    archive_from:=(p.fullmakt_snapshot->>'valid_from')::date;
    archive_to:=(p.fullmakt_snapshot->>'valid_to')::date;
    IF archive_from IS NULL OR archive_to IS NULL OR NOT isfinite(archive_from)
      OR NOT isfinite(archive_to) OR archive_from>archive_to
      OR p.valid_from IS DISTINCT FROM (archive_from::timestamp AT TIME ZONE 'Europe/Stockholm')
      OR p.valid_to IS DISTINCT FROM ((archive_to+1)::timestamp AT TIME ZONE 'Europe/Stockholm')
      OR p.valid_until IS DISTINCT FROM archive_to OR p.expires_at IS DISTINCT FROM p.valid_to THEN
      RAISE EXCEPTION 'poa_archive_validity_conflict' USING ERRCODE='55000';
    END IF;
  END IF;
$dates$||spot);
  original:=replace(original,comparison,'s.valid_from is distinct from archive_from or s.valid_to is distinct from archive_to');
  EXECUTE replace(original,insertion,'p.signed_scope_snapshot,archive_from,archive_to,');
END
$guard$;
COMMIT;
