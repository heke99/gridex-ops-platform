-- r4456: SV.02. Är fält 311 fel eller tomt i en mottagen PRODAT får det negativa APERAK den kod som skulle ha
-- stått där. Koden och mottagarens roll hämtas ur den frysta processkatalogen med meddelandets egen kod och
-- undertyp. Hör undertypen inte till meddelandet, saknar bolaget rollen eller gäller koden en annan marknad
-- skapas inget svar. Fält 202 och 223 och redan sparade kvitton är oförändrade.
BEGIN;
SET LOCAL check_function_bodies = on;
SET LOCAL lock_timeout = '5s';

-- Z04 med orsak Z26 går till handläggare som förut. Att besvara 311 där är ett eget beslut.
CREATE FUNCTION gridex_ediel_header_negative_birth.application_process_v1(p_code text, p_reason text)
RETURNS jsonb LANGUAGE sql STABLE SET search_path = pg_catalog AS $function$
 SELECT CASE WHEN count(*) = 1 THEN jsonb_agg(x)->0 END
 FROM gridex_ediel_readiness.source_editions e CROSS JOIN LATERAL jsonb_array_elements(e.catalog) x
 WHERE e.source_version = '111385d7f0a83dd865de369ccee9aae3dc52098a5d3105cb3bacb4070ff7579b'
  AND x->>'family' = 'PRODAT' AND x->>'direction' = 'inbound' AND x->>'code' = p_code AND x->>'transactionReasonCode' = p_reason AND (p_code <> 'Z04' OR p_reason <> 'Z26')
  AND jsonb_array_length(x->'receiverRoles') = 1 AND jsonb_array_length(x->'applicationReferences') = 1
$function$;
CREATE FUNCTION gridex_ediel_header_negative_birth.application_actor_role_v1(p_process jsonb)
RETURNS text LANGUAGE sql IMMUTABLE SET search_path = pg_catalog AS $function$
 SELECT CASE p_process#>>'{receiverRoles,0}' WHEN 'supplier' THEN 'electricity_supplier' WHEN 'esco' THEN 'energy_service_company' END
$function$;
REVOKE ALL ON FUNCTION gridex_ediel_header_negative_birth.application_process_v1(text, text),
 gridex_ediel_header_negative_birth.application_actor_role_v1(jsonb) FROM PUBLIC, anon, authenticated, service_role;

DO $expected$
DECLARE
 -- De tidigare kropparna har koden för Z04 med orsak Z25 inskriven. Den läses ur samma katalog.
 ddq CONSTANT text := gridex_ediel_header_negative_birth.application_process_v1('Z04','Z25')#>>'{applicationReferences,0}';
 item record;
 change jsonb;
 fragment text;
 target regprocedure;
 original text;
 revised text;
 properties jsonb;
BEGIN
 FOR item IN SELECT * FROM (VALUES
  ('gridex_ediel_header_negative_birth.classify_v1(text)',
   '340ea9c3a3ac2de5092bbd7a709cb81a08dd937b3456adeaf6e9e8636c7cf507',
   jsonb_build_array(
    jsonb_build_array($old$li text;missing integer;$old$, $new$li text;missing integer;cav jsonb;process jsonb;app text;expected text;$new$),
    jsonb_build_array($old$  IF reason IS DISTINCT FROM 'Z25' THEN RETURN NULL;END IF;$old$,
     $new$  SELECT x INTO cav FROM jsonb_array_elements(t)x WHERE x->>'tag'='CAV' AND (x->>'index')::int=(selector->>'index')::int+1;$new$),
    jsonb_build_array($old$ IF missing<>1 THEN RETURN NULL;END IF;$old$, $new$ IF missing>1 THEN RETURN NULL;END IF;$new$),
    jsonb_build_array($old$WHEN nullif(u->>'applicationReference','') IS NULL THEN '311' ELSE '223' END;$old$,
     $new$WHEN selector IS NULL THEN '223' ELSE '311' END;$new$),
    jsonb_build_array($old$ IF field IN('311','223') AND code IS DISTINCT FROM 'Z04' THEN RETURN NULL;END IF;$old$,
     $new$ IF field='223' AND code IS DISTINCT FROM 'Z04' THEN RETURN NULL;END IF;$new$),
    jsonb_build_array($old$ IF field='311' AND reason IS DISTINCT FROM 'Z25' THEN RETURN NULL;END IF;$old$,
     $new$ IF field='311' THEN
  -- Rätt kod följer meddelandets egen kod och undertyp. Ett ifyllt värde ska säkert vara fel och höra till elmarknaden.
  process:=gridex_ediel_header_negative_birth.application_process_v1(code,reason);
  app:=nullif(u->>'applicationReference','');expected:=process#>>'{applicationReferences,0}';
  IF expected IS NULL OR jsonb_array_length(b#>'{elements,1}')<>1 OR jsonb_array_length(b#>'{elements,2}')<>1
   OR selector#>'{elements,2}' IS DISTINCT FROM '["Z13"]'::jsonb OR cav#>'{elements,1}' IS DISTINCT FROM jsonb_build_array(reason)
   OR EXISTS(SELECT FROM jsonb_array_elements(t)x WHERE x->>'tag'='CAV' AND (x->>'index')::int=(selector->>'index')::int+2)
   OR app=expected OR app!~'^[0-9A-Za-z-]{1,14}$' OR (app~'^[0-9]{2}-' AND left(app,3)<>left(expected,3)) THEN RETURN NULL;END IF;
 END IF;$new$),
    jsonb_build_array($old$ ELSE NULL END);
END$old$, $new$ ELSE NULL END)
  ||CASE WHEN field='311' THEN jsonb_build_object('applicationProcess',process) ELSE '{}'::jsonb END;
END$new$))),
  ('gridex_ediel_header_negative_birth.family_basis_v1(uuid,text,text,timestamptz,timestamptz,jsonb)',
   '2521961a7689d7ce2198abba6f1fefdba7eb72776158c8fd348dea41ac50ffad',
   jsonb_build_array(
    jsonb_build_array($old$reply_app text:=nullif(classification#>>'{originalUNB,applicationReference}','');$old$,
     $new$original_app text:=nullif(classification#>>'{originalUNB,applicationReference}','');reply_app text:=original_app;actor_role text;$new$),
    jsonb_build_array($old$correction. The actual source remains missing APP and receives no role grant.$old$,
     $new$correction. The actual source keeps its missing or wrong APP and receives no role grant.$new$),
    jsonb_build_array($old$  SELECT x INTO STRICT process FROM gridex_ediel_readiness.source_editions e CROSS JOIN LATERAL jsonb_array_elements(e.catalog)x WHERE e.source_version=process_version AND x->>'family'='PRODAT' AND x->>'code'='Z04' AND x->>'subtype'='H' AND x->>'transactionReasonCode'='Z25' AND x->>'direction'='inbound' AND x->'receiverRoles'='["supplier"]'::jsonb AND x->'applicationReferences'='["{{ddq}}"]'::jsonb;$old$,
     $new$  process:=gridex_ediel_header_negative_birth.application_process_v1(classification->>'physicalCode',classification#>>'{applicationProcess,transactionReasonCode}');
  actor_role:=gridex_ediel_header_negative_birth.application_actor_role_v1(process);
  IF process IS NULL OR actor_role IS NULL OR process IS DISTINCT FROM classification->'applicationProcess' THEN RAISE EXCEPTION 'assigned_prodat_negative_311_supplier_process_required';END IF;$new$),
    jsonb_build_array($old$r.role_code='electricity_supplier'$old$, $new$r.role_code=actor_role$new$),
    jsonb_build_array($old$'originalApplicationReference',NULL,$old$, $new$'originalApplicationReference',original_app,$new$),
    jsonb_build_array($old$'actorRole','electricity_supplier'$old$, $new$'actorRole',actor_role$new$),
    jsonb_build_array($old$'41','text',(edition#>>ARRAY['catalog','ackConstraints','fieldLabels',field])||' saknas')$old$,
     $new$CASE WHEN field='311' AND original_app IS NOT NULL THEN '42' ELSE '41' END,'text',CASE WHEN field='311' AND original_app IS NOT NULL
   THEN 'Felaktigt '||(edition#>>ARRAY['catalog','ackConstraints','fieldLabels',field])||' '||original_app ELSE (edition#>>ARRAY['catalog','ackConstraints','fieldLabels',field])||' saknas' END)$new$))),
  ('gridex_ediel_header_negative_birth.reply_application_v1(public.ediel_messages,jsonb)',
   '1e67515166180cc5b0ff427e5e0346691e74c012e10a11a3a195bd259ad0eabc',
   jsonb_build_array(
    jsonb_build_array($old$DECLARE retained jsonb;correction jsonb;$old$, $new$DECLARE retained jsonb;correction jsonb;classification jsonb;process jsonb;$new$),
    jsonb_build_array($old$ correction:=retained->'applicationReferenceCorrection';$old$,
     $new$ correction:=retained->'applicationReferenceCorrection';classification:=gridex_ediel_header_negative_birth.classify_v1(m.raw_payload);process:=classification->'applicationProcess';$new$),
    jsonb_build_array($old$m.application_reference IS NOT NULL OR gridex_ediel_header_negative_birth.classify_v1(m.raw_payload)->>'fieldCode' IS DISTINCT FROM '311'$old$,
     $new$process IS NULL OR classification->>'fieldCode' IS DISTINCT FROM '311' OR correction->'canonicalProjection' IS DISTINCT FROM process
  OR m.application_reference IS DISTINCT FROM nullif(classification#>>'{originalUNB,applicationReference}','')$new$),
    jsonb_build_array($old$correction->>'expectedApplicationReference' IS DISTINCT FROM '{{ddq}}'$old$,
     $new$correction->>'expectedApplicationReference' IS DISTINCT FROM process#>>'{applicationReferences,0}'$new$),
    jsonb_build_array($old$correction->'originalApplicationReference' IS DISTINCT FROM 'null'::jsonb OR correction->>'actorRole' IS DISTINCT FROM 'electricity_supplier'$old$,
     $new$correction->'originalApplicationReference' IS DISTINCT FROM coalesce(to_jsonb(m.application_reference),'null'::jsonb) OR correction->>'actorRole' IS DISTINCT FROM gridex_ediel_header_negative_birth.application_actor_role_v1(process)$new$))),
  ('gridex_ediel_header_negative_birth.require_fresh_reply_process_v1(public.ediel_messages,jsonb)',
   'f4c98a0dac104a8871b9c25b9b4844474f47321f15f624a3d2e87395250dc5c1',
   jsonb_build_array(
    -- reply_application_v1 ovanför har redan prövat koden och originalets värde mot meddelandet.
    jsonb_build_array($old$ OR correction->>'expectedApplicationReference' IS DISTINCT FROM '{{ddq}}'
  OR m.application_reference IS NOT NULL OR$old$,
     $new$ OR correction->>'expectedApplicationReference' IS DISTINCT FROM correction#>>'{canonicalProjection,applicationReferences,0}'
  OR m.application_reference IS DISTINCT FROM correction->>'originalApplicationReference' OR$new$),
    jsonb_build_array($old$r.role_code='electricity_supplier'$old$,
     $new$r.role_code=gridex_ediel_header_negative_birth.application_actor_role_v1(correction->'canonicalProjection')$new$))),
  ('gridex_ediel_header_negative_birth.source_wire_v1(public.ediel_messages)',
   'b971c92f51031f639d857cab7b19a3aa62062f4f5170cf2d9494377932986bdd',
   jsonb_build_array(
    jsonb_build_array($old$ -- Missing APP is an original$old$, $new$ -- Missing or wrong APP is an original$new$),
    jsonb_build_array($old$'app',NULL,$old$, $new$'app',nullif(u->>'applicationReference',''),$new$))),
  ('gridex_ediel_header_negative_birth.source_matches_v1(jsonb,jsonb,public.ediel_messages)',
   'e27c2c26ce2c10ce8cb85c96a341c2d06bc0ac6c7da3bf2652925db5c0824162',
   jsonb_build_array(
    jsonb_build_array($old$a->'erc' IS DISTINCT FROM '["41"]'::jsonb$old$, $new$a->'erc' IS DISTINCT FROM jsonb_build_array(e#>>'{negativeField,ercCode}')$new$)))
 ) AS v(signature, before_hash, changes)
 LOOP
  target := item.signature::regprocedure;
  SELECT p.prosrc, to_jsonb(p) - 'prosrc' INTO STRICT original, properties FROM pg_proc p WHERE p.oid = target;
  IF encode(sha256(convert_to(original, 'UTF8')), 'hex') <> item.before_hash THEN
   RAISE EXCEPTION 'prodat_311_source_changed:%', item.signature;
  END IF;
  revised := original;
  FOR change IN SELECT value FROM jsonb_array_elements(item.changes) LOOP
   fragment := replace(change->>0, '{{ddq}}', ddq);
   IF cardinality(string_to_array(original, fragment)) IS DISTINCT FROM 2 THEN
    RAISE EXCEPTION 'prodat_311_fragment_changed:%:%', item.signature, left(change->>0, 60);
   END IF;
   revised := replace(revised, fragment, change->>1);
  END LOOP;
  EXECUTE replace(pg_get_functiondef(target), original, revised);
  IF NOT EXISTS (SELECT FROM pg_proc p WHERE p.oid = target AND p.prosrc = revised AND to_jsonb(p) - 'prosrc' = properties) THEN
   RAISE EXCEPTION 'prodat_311_properties_changed:%', item.signature;
  END IF;
 END LOOP;
END $expected$;
COMMIT;
