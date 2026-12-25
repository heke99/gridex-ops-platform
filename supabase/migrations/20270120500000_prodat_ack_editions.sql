-- r4456: J10, J11, V03. PRODAT and its D.96A response have independent
-- envelopes. A reply made in April can refer to an unchanged March original.
BEGIN;
SET LOCAL check_function_bodies = on;
SET LOCAL lock_timeout = '5s';

-- Replace only verified clauses and keep the function OIDs, ownership, access,
-- volatility, search path, locking and all existing scope checks intact.
DO $editions$
DECLARE
 item record;
 target regprocedure;
 original text;
 revised text;
 properties jsonb;
 edit jsonb;
 -- Resolve at publication so immutable parsers and historical comparisons
 -- retain the witnessed technical identifiers across subsequent editions.
 prior_codes CONSTANT jsonb := gridex_ediel_rules.param('PRODAT-VERSION-SAND','versioner',TIMESTAMP '2027-03-31' AT TIME ZONE 'Europe/Stockholm');
 next_codes CONSTANT jsonb := gridex_ediel_rules.param('PRODAT-VERSION-SAND','versioner',TIMESTAMP '2027-04-01' AT TIME ZONE 'Europe/Stockholm');
 utilts_codes CONSTANT jsonb := gridex_ediel_rules.param('UTILTS-VERSION','versioner',TIMESTAMP '2027-04-01' AT TIME ZONE 'Europe/Stockholm');
 codes jsonb;
BEGIN
 FOREACH codes IN ARRAY ARRAY[prior_codes,next_codes,utilts_codes] LOOP
  IF (jsonb_array_length(codes)=1 AND jsonb_typeof(codes->0)='string' AND codes->>0 ~ '^[A-Z0-9]{1,6}$') IS NOT TRUE THEN
   RAISE EXCEPTION 'prodat_27b_association_unavailable';
  END IF;
 END LOOP;
 IF prior_codes=next_codes OR prior_codes=utilts_codes OR next_codes=utilts_codes THEN
  RAISE EXCEPTION 'prodat_27b_association_ambiguous';
 END IF;
 EXECUTE replace(replace($helpers$
-- Match physical evidence by its own date, never by the date of a replay.
-- Canonical admission still owns the incoming transition and observation mode.
CREATE FUNCTION gridex_ack_authority.prodat_envelope_edition_v1(tokens jsonb, family text)
RETURNS text LANGUAGE plpgsql IMMUTABLE STRICT SET search_path TO pg_catalog AS $$
DECLARE
 header jsonb;
 stamp text;
 day date;
BEGIN
 IF family NOT IN ('PRODAT','APERAK') OR jsonb_typeof(tokens)<>'array' THEN RETURN NULL; END IF;
 SELECT t#>'{elements,2}' INTO STRICT header FROM jsonb_array_elements(tokens)t WHERE t->>'tag'='UNH';
 IF header->>0 IS DISTINCT FROM family THEN RETURN NULL; END IF;
 IF header->>4='@PRODAT26@' THEN RETURN '26.A:r3'; END IF;
 IF header IS DISTINCT FROM jsonb_build_array(family,'D',CASE family WHEN 'PRODAT' THEN '97A' ELSE '96A' END,'UN','@PRODAT27@')
 THEN RETURN NULL; END IF;
 SELECT t#>>'{elements,4,0}' INTO STRICT stamp FROM jsonb_array_elements(tokens)t WHERE t->>'tag'='UNB';
 IF (stamp ~ '^(20)?[0-9]{6}$') IS NOT TRUE THEN RETURN NULL; END IF;
 day:=make_date(2000+left(right(stamp,6),2)::int,left(right(stamp,4),2)::int,right(stamp,2)::int);
 IF gridex_ediel_source_rules.prodat_send_edition_v1(day)='27.A:r1' THEN RETURN '27.A:r1'; END IF;
 RETURN NULL;
EXCEPTION WHEN no_data_found OR too_many_rows OR datetime_field_overflow THEN RETURN NULL;
END $$;

CREATE FUNCTION gridex_ack_authority.prodat_original_edition_v1(raw text, family text)
RETURNS text LANGUAGE sql IMMUTABLE STRICT SET search_path TO pg_catalog AS $$
 SELECT gridex_ack_authority.prodat_envelope_edition_v1(
   gridex_utilts_binding.wire_tokens_v1(gridex_received_sources.z02_readable_wire_v1(raw)),family)
$$;

-- The no-argument function identifies historical projections. Do not rewrite
-- those receipts. For 27.A pin the physical LIN projector that actually ran.
CREATE FUNCTION gridex_ack_authority.prodat_physical_source_projection_version_v1(raw text)
RETURNS jsonb LANGUAGE plpgsql STABLE SET search_path TO pg_catalog AS $$
DECLARE
 edition text:=gridex_ack_authority.prodat_original_edition_v1(raw,'PRODAT');
BEGIN
 IF edition='27.A:r1' THEN
  RETURN (SELECT jsonb_build_object('edition',edition,'projector',encode(sha256(convert_to(prosrc,'UTF8')),'hex'))
   FROM pg_proc WHERE oid='gridex_ack_authority.prodat_physical_source_objects_v1(text)'::regprocedure);
 END IF;
 IF edition IS NULL AND gridex_ack_authority.wire_v1(raw)#>>'{type,4}'='@PRODAT27@' THEN
  RAISE EXCEPTION 'ack_prodat_physical_projection_version_unavailable';
 END IF;
 RETURN gridex_ack_authority.prodat_physical_source_projection_version_v1();
END $$;

CREATE FUNCTION gridex_received_sources.prodat_ignored_rule_v1(tokens jsonb)
RETURNS text LANGUAGE sql IMMUTABLE STRICT SET search_path TO pg_catalog AS $$
 SELECT CASE gridex_ack_authority.prodat_envelope_edition_v1(tokens,'PRODAT')
   WHEN '26.A:r3' THEN 'PRODAT26A:P119'
   WHEN '27.A:r1' THEN '27.A:r1'
   -- Preserve existing gas evidence without making it an electricity edition.
   ELSE (SELECT 'PRODAT26A:P119' FROM jsonb_array_elements(tokens)t WHERE t->>'tag'='UNH'
     HAVING count(*)=1 AND bool_and(t#>'{elements,2}'='["PRODAT","D","97A","UN","E2SE6B"]'::jsonb))
 END
$$;

REVOKE ALL ON FUNCTION gridex_ack_authority.prodat_envelope_edition_v1(jsonb,text),
 gridex_ack_authority.prodat_original_edition_v1(text,text),
 gridex_ack_authority.prodat_physical_source_projection_version_v1(text),
 gridex_received_sources.prodat_ignored_rule_v1(jsonb) FROM PUBLIC,anon,authenticated,service_role;

$helpers$,'@PRODAT26@',prior_codes->>0),'@PRODAT27@',next_codes->>0);

 FOR item IN SELECT * FROM (VALUES
  ('gridex_ack_authority.apply_v1(uuid,text,uuid,uuid,uuid)',
   'd2399eefb500c6dce1cf32feb969c3379616919db3ad8f3187b1cb58fae2418f', jsonb_build_array(
    jsonb_build_array($old$a#>>'{type,4}'='@PRODAT26@'$old$, $new$a#>>'{type,4}' IN ('@PRODAT26@','@PRODAT27@')$new$),
    jsonb_build_array($old$gridex_ack_authority.prodat_physical_source_projection_version_v1()$old$, $new$gridex_ack_authority.prodat_physical_source_projection_version_v1(source.raw_payload)$new$))),
  ('gridex_ack_authority.apply_before_committed_replay_v1(uuid,text,uuid,uuid,uuid)',
   '0ece4624d36237d80e8e91519546f3c61a252fe4f5778e46fe122ff7ae424ba1', jsonb_build_array(
    jsonb_build_array($old$a#>>'{type,4}'='@PRODAT26@'$old$, $new$a#>>'{type,4}' IN ('@PRODAT26@','@PRODAT27@')$new$),
    jsonb_build_array($old$a:=gridex_ack_authority.wire_v1(ack.raw_payload);s:=gridex_ack_authority.wire_v1(source.raw_payload);$old$, $new$a:=gridex_ack_authority.wire_v1(ack.raw_payload);s:=gridex_ack_authority.wire_v1(source.raw_payload);
 IF a->>'family'='APERAK' AND a#>>'{type,4}'='@PRODAT27@' AND
  (gridex_ack_authority.prodat_original_edition_v1(ack.raw_payload,'APERAK') IS DISTINCT FROM '27.A:r1'
   OR (captured.source_received_at AT TIME ZONE 'Europe/Stockholm')::date<DATE '2027-04-01'
   OR gridex_ack_authority.prodat_original_edition_v1(source.raw_payload,'PRODAT') IS DISTINCT FROM
    gridex_ediel_source_rules.prodat_send_edition_v1((source.message_sent_at AT TIME ZONE 'Europe/Stockholm')::date))
 THEN RAISE EXCEPTION 'ack_physical_original_scope_mismatch' USING ERRCODE='23514'; END IF;$new$))),
  ('gridex_ack_authority.prodat_physical_scoped_outcomes_v1(text,text)',
   '0b6ad6beb567d2f8686632bc33fb83594330bd80ee5a5e3c9162a48fd419d065', jsonb_build_array(
    jsonb_build_array($old$a#>>'{type,4}'<>'@PRODAT26@'$old$, $new$gridex_ack_authority.prodat_original_edition_v1(raw,'APERAK') IS NULL
  OR (s#>>'{type,4}'='@PRODAT27@' AND gridex_ack_authority.prodat_original_edition_v1(source_raw,'PRODAT') IS DISTINCT FROM '27.A:r1')$new$))),
  ('gridex_ack_authority.source_match_v1(jsonb,jsonb)',
   '2fa455ee0056cbf7fd12a97d44ba1daf11da2a47140af25e5819438e75fb6605', jsonb_build_array(
    jsonb_build_array($old$a#>>'{type,4}'='@PRODAT26@'$old$, $new$a#>>'{type,4}' IN ('@PRODAT26@','@PRODAT27@')$new$),
    jsonb_build_array($old$RETURN s->>'family'='PRODAT'$old$, $new$RETURN s->>'family'='PRODAT'
   AND ((a#>>'{type,4}'='@PRODAT26@' AND s#>>'{type,4}' IS DISTINCT FROM '@PRODAT27@') OR
    (a->'type'='["APERAK","D","96A","UN","@PRODAT27@"]'::jsonb AND
     s->'type' IN ('["PRODAT","D","97A","UN","@PRODAT26@"]'::jsonb,'["PRODAT","D","97A","UN","@PRODAT27@"]'::jsonb)))$new$))),
  ('gridex_ediel_ack_guide.lock_prodat_scope_before_insert()',
   '8f2e21390f7dc784d92d9d5cce1086450abdab4f23f83f3c217c01416d7bbee3', jsonb_build_array(
    jsonb_build_array($old$a#>>'{type,4}'='@PRODAT26@'$old$, $new$a#>>'{type,4}' IN ('@PRODAT26@','@PRODAT27@')$new$))),
  ('gridex_ediel_ack_guide.message_reference_profile_violation_v1(text)',
   'ac310bb7ba5d599960a05ef539d3d52ccc739bf8b76322563988077a17b288cc', jsonb_build_array(
    jsonb_build_array($old$IF tokens IS NULL THEN RETURN false;END IF;$old$, $new$IF tokens IS NULL THEN RETURN false;END IF;
 cfg:=jsonb_set(cfg,'{profiles}',(cfg->'profiles')||
  '[{"technicalProfile":["PRODAT","D","97A","UN","@PRODAT27@"]},{"technicalProfile":["APERAK","D","96A","UN","@PRODAT27@"]}]'::jsonb);
 $new$))),
  ('gridex_ediel_ack_guide.prodat_outcomes_v1(text,text)',
   '42dc64b64d2524a13c7cc92b8cebb6507e9e03ed1ff8b6d097bc80d3668838b6', jsonb_build_array(
    jsonb_build_array($old$a#>>'{type,4}'<>'@PRODAT26@'$old$, $new$gridex_ack_authority.prodat_original_edition_v1(raw,'APERAK') IS NULL
  OR (s#>>'{type,4}'='@PRODAT27@' AND gridex_ack_authority.prodat_original_edition_v1(source_raw,'PRODAT') IS DISTINCT FROM '27.A:r1')$new$))),
  ('gridex_ediel_ack_guide.prodat_outcomes_v2(text,text,jsonb)',
   '36167640ed4ab88df3ee7082cdc3e697f3c1bfba64824228c25b8730aebbb3a6', jsonb_build_array(
    jsonb_build_array($old$a#>>'{type,4}'<>'@PRODAT26@'$old$, $new$gridex_ack_authority.prodat_original_edition_v1(raw,'APERAK') IS NULL
  OR (s#>>'{type,4}'='@PRODAT27@' AND gridex_ack_authority.prodat_original_edition_v1(source_raw,'PRODAT') IS DISTINCT FROM '27.A:r1')$new$))),
  ('gridex_ediel_ack_guide.prodat_wire_responses_v1(text,jsonb)',
   '80443223ecbbc877aeec493e3862d1a6c23d53c84040ba1ba4a6c277385fbe92', jsonb_build_array(
    jsonb_build_array($old$a#>>'{type,4}' IS DISTINCT FROM '@PRODAT26@'$old$, $new$gridex_ack_authority.prodat_original_edition_v1(raw,'APERAK') IS NULL$new$))),
  ('gridex_ediel_ack_guide.require_prodat_scope_v1(public.ediel_messages)',
   'cb97340c1c83cc34e3e1b9112ffc12e94a7612327698e9d315a07a83caa0b0ed', jsonb_build_array(
    jsonb_build_array($old$IF gridex_ediel_duplicate_responses.allows_message_v1(m) THEN RETURN;END IF;$old$, $new$-- Verify envelope before the independently witnessed duplicate path.$new$),
    jsonb_build_array($old$IF a IS NULL OR a#>>'{type,2}' IS DISTINCT FROM '96A' OR a#>>'{type,4}' IS DISTINCT FROM '@PRODAT26@' THEN RETURN;END IF;$old$, $new$IF a->'type'='["APERAK","D","04A","UN","@UTILTS@"]'::jsonb AND NOT EXISTS (
   SELECT FROM public.ediel_messages p WHERE p.id=m.related_message_id AND p.company_id=m.company_id
    AND p.environment=m.environment AND p.message_family='PRODAT') THEN RETURN; END IF;
 IF a IS NULL OR a->>'family' IS DISTINCT FROM 'APERAK' OR a#>>'{type,2}' IS DISTINCT FROM '96A'
   OR gridex_ack_authority.prodat_original_edition_v1(m.raw_payload,'APERAK') IS NULL
 THEN RAISE EXCEPTION 'ediel_prodat_ack_source_scope_required'; END IF;
 IF m.message_sent_at IS NULL AND gridex_ack_authority.prodat_original_edition_v1(m.raw_payload,'APERAK')
    IS DISTINCT FROM gridex_ediel_source_rules.prodat_send_edition_v1((clock_timestamp() AT TIME ZONE 'Europe/Stockholm')::date)
 THEN RAISE EXCEPTION 'outbound_dispatch_prodat_edition_expired' USING ERRCODE='23514'; END IF;
 IF gridex_ediel_duplicate_responses.allows_message_v1(m) THEN RETURN;END IF;$new$),
    jsonb_build_array($old$source_hash:=encode(sha256(convert_to(source.raw_payload,'UTF8')),'hex');ack_hash:=encode(sha256(convert_to(m.raw_payload,'UTF8')),'hex');own_scopes:=gridex_ediel_ack_guide.prodat_original_outcomes_v1(m,source);$old$, $new$source_hash:=encode(sha256(convert_to(source.raw_payload,'UTF8')),'hex');ack_hash:=encode(sha256(convert_to(m.raw_payload,'UTF8')),'hex');own_scopes:=gridex_ediel_ack_guide.prodat_original_outcomes_v1(m,source);
 IF (jsonb_typeof(own_scopes)='array' AND jsonb_array_length(own_scopes)>0) IS NOT TRUE
 THEN RAISE EXCEPTION 'ediel_prodat_ack_scope_original_changed'; END IF;$new$))),
  ('gridex_ediel_ack_guide.unused_unh_violation_v1(text,text)',
   '9cc14f250799c8dbbb29b03509c1ecafdc851fd80e49ee241d01a62e102b6d5c', jsonb_build_array(
    jsonb_build_array($old$IF tokens IS NULL THEN RETURN false;END IF;$old$, $new$IF tokens IS NULL THEN RETURN false;END IF;
 cfg:=jsonb_set(cfg,'{profiles}',(cfg->'profiles')||
  '[{"technicalProfile":["PRODAT","D","97A","UN","@PRODAT27@"]},{"technicalProfile":["APERAK","D","96A","UN","@PRODAT27@"]}]'::jsonb);
 $new$))),
  ('gridex_ediel_ack_replay.require_readonly_prodat_ledger_v2(public.ediel_messages)',
   'cd2f651928a847e5cf7134e3b8fb2decd67033ffe201d46005b993d55ee82871', jsonb_build_array(
    jsonb_build_array($old$IF m.message_family IS DISTINCT FROM 'APERAK' OR a#>>'{type,2}' IS DISTINCT FROM '96A' OR a#>>'{type,4}' IS DISTINCT FROM '@PRODAT26@' THEN RETURN;END IF;$old$, $new$IF m.message_family IS DISTINCT FROM 'APERAK' THEN RETURN; END IF;
 IF a->'type'='["APERAK","D","04A","UN","@UTILTS@"]'::jsonb AND NOT EXISTS (
   SELECT FROM public.ediel_messages p WHERE p.id=m.related_message_id AND p.company_id=m.company_id
    AND p.environment=m.environment AND p.message_family='PRODAT') THEN RETURN; END IF;
 IF a IS NULL OR a->>'family' IS DISTINCT FROM 'APERAK' OR a#>>'{type,2}' IS DISTINCT FROM '96A'
   OR gridex_ack_authority.prodat_original_edition_v1(m.raw_payload,'APERAK') IS NULL
 THEN RAISE EXCEPTION 'ediel_prodat_ack_source_scope_required'; END IF;$new$),
    jsonb_build_array($old$scopes:=gridex_ediel_ack_guide.prodat_original_outcomes_v1(m,source);$old$, $new$scopes:=gridex_ediel_ack_guide.prodat_original_outcomes_v1(m,source);
 IF (jsonb_typeof(scopes)='array' AND jsonb_array_length(scopes)>0) IS NOT TRUE
 THEN RAISE EXCEPTION 'ediel_prodat_ack_scope_original_changed'; END IF;$new$),
    jsonb_build_array($old$IF n=0 THEN RETURN;END IF;$old$, $new$IF n=0 AND a#>>'{type,4}'='@PRODAT26@' THEN RETURN;END IF;$new$))),
  ('gridex_ediel_outbound_owner.prepare_before_fresh_ack_envelope_v1(jsonb)',
   '1739506e3905a6bb1514349f9cb0736ebb74822897f7b2747e7d0d7167dbdc11', jsonb_build_array(
    jsonb_build_array($old$a#>>'{type,4}'='@PRODAT26@'$old$, $new$a#>>'{type,4}' IN ('@PRODAT26@','@PRODAT27@')$new$),
    jsonb_build_array($old$a:=gridex_ack_authority.wire_v1(i->>'rawPayload');$old$, $new$a:=gridex_ack_authority.wire_v1(i->>'rawPayload');
 IF a->>'family'='APERAK' AND a#>>'{type,2}'='96A' AND
  gridex_ack_authority.prodat_original_edition_v1(i->>'rawPayload','APERAK') IS DISTINCT FROM gridex_ediel_source_rules.prodat_send_edition_v1((clock_timestamp() AT TIME ZONE 'Europe/Stockholm')::date)
 THEN RAISE EXCEPTION 'outbound_dispatch_prodat_edition_expired' USING ERRCODE='23514'; END IF;$new$))),
  ('gridex_bilateral_prodat.scope_v1(uuid,jsonb)',
   '04b81929e54a54a8abe85d631a44535fb6e42e4e294590c469f8d902a6e0e40c', jsonb_build_array(
    jsonb_build_array($old$valid_from<=current_date AND(valid_to IS NULL OR current_date<=valid_to) FOR SHARE;$old$, $new$valid_from<=(statement_timestamp() AT TIME ZONE 'Europe/Stockholm')::date AND(valid_to IS NULL OR (statement_timestamp() AT TIME ZONE 'Europe/Stockholm')::date<=valid_to) FOR SHARE;$new$),
    -- AV05 approval remains mandatory. All three kinds now require the
    -- same registered revision when binding a new ground, including start H.
    jsonb_build_array($old$(CASE WHEN kind='normal_start_h' THEN gridex_bilateral_prodat.guide_applies_v1(pack.guide_version,pack.guide_revision,(now() AT TIME ZONE 'Europe/Stockholm')::date) ELSE pack.guide_version='26.A' AND pack.guide_revision='3' END) IS NOT TRUE$old$,
      $new$(pack.guide_version||':r'||pack.guide_revision) IS DISTINCT FROM gridex_ediel_source_rules.prodat_send_edition_v1((statement_timestamp() AT TIME ZONE 'Europe/Stockholm')::date)$new$),
    jsonb_build_array($old$WHERE r.message_family='PRODAT' AND coalesce(r.is_active,true) AND coalesce(r.enabled,true)$old$, $new$WHERE r.message_family='PRODAT' AND coalesce(r.is_active,true) AND coalesce(r.enabled,true)
   AND (coalesce(r.version,'')='27A' AND r.valid_from IS NOT DISTINCT FROM DATE '2027-04-01'
     AND starts_with(coalesce(r.rule_key,''),'prodat_27a_'))=(pack.guide_version='27.A')$new$))),
  ('public.gridex_materialize_company_operational_routes(uuid,text,text,uuid,uuid,text,boolean)',
   'd52bd6e766f5bc3b3fb77b1b599a4b4e4c7e02b710a49132311ea646b90655f3', jsonb_build_array(
    jsonb_build_array($old$then '26A' else null end$old$, $new$then case when (v_now at time zone 'Europe/Stockholm')::date>=date '2027-04-01' then '27A' else '26A' end else null end$new$),
    jsonb_build_array($old$message_code = v_message_code,
        transport_type = 'smtp',$old$, $new$message_code = v_message_code,
        default_message_version = case when upper(r.message_family)='PRODAT' and
          (v_now at time zone 'Europe/Stockholm')::date>=date '2027-04-01' then '27A'
          else ediel_route_profiles.default_message_version end,
        transport_type = 'smtp',$new$))),
  ('gridex_prodat_object_batch.require_wire_projection_v1(text,jsonb,jsonb,text,uuid)',
   'a1db0fa58fdd0998e9f50b0b12d872f97be21724579ce1a22cb0a12d756eed1a', jsonb_build_array(
    jsonb_build_array($old$occ jsonb;$old$, $new$occ jsonb;ignored_rule text;$new$),
    jsonb_build_array($old$FOR field IN SELECT value FROM jsonb_array_elements(fields) LOOP$old$, $new$ignored_rule:=gridex_received_sources.prodat_ignored_rule_v1(tokens);
  FOR field IN SELECT value FROM jsonb_array_elements(fields) LOOP$new$),
    jsonb_build_array($old$field->>'sourceRule' IS DISTINCT FROM 'PRODAT26A:P119'$old$, $new$field->>'sourceRule' IS NULL OR field->>'sourceRule' IS DISTINCT FROM ignored_rule$new$))),
  ('gridex_received_sources.append_prodat_validation_v2(uuid,text,uuid,text,text,text)',
   'fc2cf676780ec35dcbff5801cd8588986d6cf3735dfa46ca228d7f32620366ca', jsonb_build_array(
    jsonb_build_array($old$occ jsonb;$old$, $new$occ jsonb;ignored_rule text;$new$),
    jsonb_build_array($old$FOR field IN SELECT value FROM jsonb_array_elements(fields) LOOP$old$, $new$ignored_rule:=gridex_received_sources.prodat_ignored_rule_v1(tokens);
  FOR field IN SELECT value FROM jsonb_array_elements(fields) LOOP$new$),
    jsonb_build_array($old$field->>'sourceRule' IS DISTINCT FROM 'PRODAT26A:P119'$old$, $new$field->>'sourceRule' IS NULL OR field->>'sourceRule' IS DISTINCT FROM ignored_rule$new$))),
  ('gridex_ack_authority.prodat_physical_receipt_v1(uuid,text,uuid,uuid)',
   '18beed12de4c167be8b3c750c8248bec8048272d6840bf5cc7b098e63caea6a9', jsonb_build_array(
    jsonb_build_array($old$IF r.source_projection_version IS DISTINCT FROM gridex_ack_authority.prodat_physical_source_projection_version_v1() THEN RAISE EXCEPTION 'ack_prodat_physical_projection_version_unavailable';END IF;$old$, $new$-- Verify against the stored original below.$new$),
    jsonb_build_array($old$SELECT * INTO source FROM public.ediel_messages WHERE id=source_id FOR SHARE;$old$, $new$SELECT * INTO source FROM public.ediel_messages WHERE id=source_id FOR SHARE;
 IF r.source_projection_version IS DISTINCT FROM gridex_ack_authority.prodat_physical_source_projection_version_v1(source.raw_payload) THEN RAISE EXCEPTION 'ack_prodat_physical_projection_version_unavailable';END IF;$new$)))
 ) v(signature,before_hash,edits)
 LOOP
  target:=item.signature::regprocedure;
  SELECT p.prosrc,to_jsonb(p)-'prosrc' INTO STRICT original,properties FROM pg_proc p WHERE oid=target;
  IF encode(sha256(convert_to(original,'UTF8')),'hex')<>item.before_hash THEN
    RAISE EXCEPTION 'prodat_27b_predecessor:%',target;
  END IF;
  revised:=original;
  FOR edit IN SELECT value FROM jsonb_array_elements(
    replace(replace(replace(item.edits::text,'@PRODAT26@',prior_codes->>0),
      '@PRODAT27@',next_codes->>0),'@UTILTS@',utilts_codes->>0)::jsonb) LOOP
   IF cardinality(string_to_array(revised,edit->>0)) IS DISTINCT FROM 2 THEN
    RAISE EXCEPTION 'prodat_27b_clause:% %',target,edit->>0;
   END IF;
   revised:=replace(revised,edit->>0,edit->>1);
  END LOOP;
  EXECUTE replace(pg_get_functiondef(target),original,revised);
  IF NOT EXISTS(SELECT FROM pg_proc p WHERE p.oid=target AND p.prosrc=revised AND to_jsonb(p)-'prosrc'=properties)
  THEN RAISE EXCEPTION 'prodat_27b_properties:%',target; END IF;
 END LOOP;
END $editions$;

-- Nyckelfunktionerna bygger på texterna ovan. Räkna om de äldre raderna i samma transaktion.
SELECT gridex_ediel_wire_namespace.inspect_legacy_v1();
COMMIT;
