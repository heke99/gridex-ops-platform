-- r4456: 12.4, R5.22, FK-PF-Z14N-209, GR.15. Keep the physical source intact.
BEGIN;
SET LOCAL check_function_bodies=on;
SET LOCAL lock_timeout='5s';

-- Reader for an incoming source only. The strict lexer still qualifies the
-- complete text. Neither stored bytes nor the sender's own answer are changed.
CREATE FUNCTION gridex_received_sources.received_prodat_spacing_v1(source_text text)
RETURNS text LANGUAGE plpgsql IMMUTABLE STRICT SET search_path=pg_catalog AS $fn$
DECLARE
 body text:=source_text; advice text:=''; marks text[]:=ARRAY['+','?',''''];
 segment_pattern text; party_pattern text; line_pattern text; readable text; lines boolean; tokens jsonb;
BEGIN
 IF octet_length(body)>8388608 THEN RETURN source_text; END IF;
 IF left(body,3)='UNA' THEN
  IF length(body)<9 THEN RETURN source_text; END IF;
  advice:=left(body,9); body:=substr(body,10);
  marks:=ARRAY[substr(advice,5,1),substr(advice,7,1),substr(advice,9,1)];
 END IF;
 IF strpos(body,' '||marks[3])=0 OR strpos(body,'PRODAT')=0 THEN RETURN source_text; END IF;
 -- Use the advice's literal separators. A released separator is always
 -- consumed together with its release character, never as a boundary.
 IF EXISTS(SELECT FROM unnest(marks) m WHERE ascii(m) NOT BETWEEN 33 AND 126) THEN RETURN source_text; END IF;
 SELECT array_agg('\u'||lpad(to_hex(ascii(m)),4,'0') ORDER BY i) INTO marks FROM unnest(marks) WITH ORDINALITY t(m,i);
 segment_pattern:='((?:'||marks[2]||'.|[^'||marks[2]||marks[3]||'])*(?:'||marks[3]||'|'||marks[2]||'?$))';
 -- Only space-only final fields in the specified parties. Never make an
 -- invalid identifier, partial value, or released trailing space valid.
 party_pattern:='^([ \t\r\n]*NAD'||marks[1]||'(?:UD|IT|IV)(?:'||marks[1]||'(?:'||marks[2]||'.|[^'||marks[1]||marks[2]||marks[3]||'])*){7}'||marks[1]||') +('||marks[3]||')$';
 line_pattern:='^([ \t\r\n]*LIN'||marks[1]||'[0-9]+)'||marks[1]||'{0,2} +('||marks[3]||')$';
 SELECT string_agg(regexp_replace(regexp_replace(part[1],party_pattern,'\1\2'),line_pattern,'\1\2'),'' ORDER BY i),
        bool_or(part[1]~line_pattern)
 INTO readable,lines FROM regexp_matches(body,segment_pattern,'g') WITH ORDINALITY t(part,i);
 IF readable IS NULL OR readable=body THEN RETURN source_text; END IF;
 tokens:=gridex_utilts_binding.wire_tokens_v1(advice||readable);
 IF tokens IS NULL OR NOT EXISTS(SELECT FROM jsonb_array_elements(tokens) t WHERE t->>'tag'='UNH')
  OR EXISTS(SELECT FROM jsonb_array_elements(tokens) t WHERE t->>'tag'='UNH' AND t#>>'{elements,2,0}' IS DISTINCT FROM 'PRODAT')
  OR NOT EXISTS(SELECT FROM jsonb_array_elements(tokens) t WHERE t->>'tag'='BGM')
  OR EXISTS(SELECT FROM jsonb_array_elements(tokens) t WHERE t->>'tag'='BGM' AND (t#>>'{elements,1,0}' IN ('Z04','Z14')) IS NOT TRUE)
 THEN RETURN source_text; END IF;
 IF lines AND (
    EXISTS(SELECT FROM jsonb_array_elements(tokens) t WHERE t->>'tag'='BGM' AND t#>>'{elements,1,0}' IS DISTINCT FROM 'Z14')
    OR EXISTS(
     WITH physical AS (
       SELECT t,lead(t) OVER (ORDER BY i) AS following,
        count(*) FILTER(WHERE t->>'tag'='LIN') OVER (ORDER BY i) AS line
       FROM jsonb_array_elements(tokens) WITH ORDINALITY p(t,i)
     )
     SELECT FROM physical WHERE line>0 GROUP BY line
     HAVING count(*) FILTER(WHERE t->>'tag'='CCI' AND t#>>'{elements,2,0}'='Z13')<>1
        OR count(*) FILTER(WHERE t->>'tag'='CCI' AND t#>>'{elements,2,0}'='Z13'
             AND following->>'tag'='CAV' AND following#>>'{elements,1,0}'='Z96')<>1
    )
 ) THEN RETURN source_text; END IF;
 RETURN advice||readable;
END $fn$;
REVOKE ALL ON FUNCTION gridex_received_sources.received_prodat_spacing_v1(text) FROM PUBLIC,anon,authenticated,service_role;

-- Only wrap the original, in its existing source read. Matching, validation
-- of replies and comparisons against the original's physical hash stay put.
DO $change$
DECLARE
 p record; target regprocedure; src text; props jsonb; revised text;
BEGIN
 FOR p IN SELECT * FROM (VALUES
  ('gridex_bilateral_prodat.apply_supply_before_h_v1(uuid,uuid,uuid)',
   'd269d3373b878424ab67a7e35688e35663ed2aa5ea401aa028145ad7915e707e',
   'gridex_received_sources.closure_wire_tokens_v2(m.raw_payload)',
   'gridex_received_sources.closure_wire_tokens_v2(gridex_received_sources.received_prodat_spacing_v1(m.raw_payload))'),
  ('gridex_received_sources.supply_wire_for_scope_v1(text,jsonb)',
   '0211545eed8f67f3fce88fb0ed4acb258655bb77501aaef6af7dd723cf94f795',
   'gridex_received_sources.closure_wire_tokens_v2(raw)',
   'gridex_received_sources.closure_wire_tokens_v2(gridex_received_sources.received_prodat_spacing_v1(raw))'),
  ('gridex_received_sources.supply_reception_objects_v1(text)',
   'e2cd0573aaccfd31f398403f771f32b407892675d8eea5e32ce1c82322cbd341',
   'gridex_received_sources.closure_wire_tokens_v2(p_raw)',
   'gridex_received_sources.closure_wire_tokens_v2(gridex_received_sources.received_prodat_spacing_v1(p_raw))'),
  ('gridex_unattributed_intake.selection_v1(public.inbound_ediel_parse_results)',
   'eb53953d97d81ce0f7f53f6315827a458baac7c4320d2231259f55e900348b22',
   'gridex_utilts_binding.wire_tokens_v1(p.raw_payload)',
   'gridex_utilts_binding.wire_tokens_v1(gridex_received_sources.received_prodat_spacing_v1(p.raw_payload))'),
  ('gridex_ediel_technical_ack.capture_source()',
   'f86f55aadc341615b9d3cd2e9d4ac467eed7b6a469f921522f60d9b6a209fbd7',
   'gridex_utilts_binding.wire_tokens_v1(NEW.raw_payload)',
   'gridex_utilts_binding.wire_tokens_v1(gridex_received_sources.received_prodat_spacing_v1(NEW.raw_payload))'),
  ('gridex_unattributed_intake.prodat_receiver_v1(text)',
   '203528efcd4a5021169665f5b4d27a61d6c78480a168c4e5fc369ec3ff7e0326',
   'gridex_utilts_binding.wire_tokens_v1(p_raw)',
   'gridex_utilts_binding.wire_tokens_v1(gridex_received_sources.received_prodat_spacing_v1(p_raw))'),
  ('gridex_ediel_inbound_context.derive_before_received_err_response_v1(public.ediel_messages,timestamp with time zone)',
   '78c475d6acc705866b8d653e56139894e7e137124a255063e21ee8a422715c7f',
   'gridex_utilts_binding.wire_tokens_v1(gridex_received_sources.z02_readable_wire_v1(m.raw_payload))',
   'gridex_utilts_binding.wire_tokens_v1(gridex_received_sources.z02_readable_wire_v1(gridex_received_sources.received_prodat_spacing_v1(m.raw_payload)))'),
  ('gridex_received_sources.identity_omission_scope_v1(text,jsonb)',
   '9926aa732046b94b059757554fa8b13f3fc965d4c7b2a7cac47afd4f667f912c',
   'gridex_received_sources.closure_wire_tokens_v2(raw)',
   'gridex_received_sources.closure_wire_tokens_v2(gridex_received_sources.received_prodat_spacing_v1(raw))'),
  ('gridex_received_sources.permission_partition_wire_v1(text)',
   'a0c90a2d53ef6374c05a459cafeaa5d483c3bdd9be5de6dd1a366a5685b37215',
   'gridex_received_sources.closure_wire_tokens_v2(raw)',
   'gridex_received_sources.closure_wire_tokens_v2(gridex_received_sources.received_prodat_spacing_v1(raw))'),
  ('gridex_received_sources.append_prodat_validation_v2(uuid,text,uuid,text,text,text)',
   'fc2cf676780ec35dcbff5801cd8588986d6cf3735dfa46ca228d7f32620366ca',
   'gridex_received_sources.closure_wire_tokens_v2(gridex_received_sources.z02_readable_wire_v1(s.raw_payload))',
   'gridex_received_sources.closure_wire_tokens_v2(gridex_received_sources.z02_readable_wire_v1(gridex_received_sources.received_prodat_spacing_v1(s.raw_payload)))'),
  ('gridex_received_sources.validate_prodat_responses_v1(text,jsonb,jsonb)',
   '2126cb2be6143e8acdbee7420cf932f25bc8fb2f34daab8db988d14fcc4a1a56',
   'gridex_utilts_binding.wire_tokens_v1(gridex_received_sources.z02_readable_wire_v1(raw))',
   'gridex_utilts_binding.wire_tokens_v1(gridex_received_sources.z02_readable_wire_v1(gridex_received_sources.received_prodat_spacing_v1(raw)))'),
  ('public.gridex_record_prodat_object_validation_v1(uuid,text,uuid,text,uuid,text)',
   '90ae861cc3995e6677e760c88e8b378b784eb1b9b3b98af3129de836e960d687',
   'gridex_received_sources.closure_wire_tokens_v2(gridex_received_sources.z02_readable_wire_v1(m.raw_payload))',
   'gridex_received_sources.closure_wire_tokens_v2(gridex_received_sources.z02_readable_wire_v1(gridex_received_sources.received_prodat_spacing_v1(m.raw_payload)))'),
  ('gridex_ack_authority.wire_v1(text)',
   '58b424f7f6c70f7516acaa3606ab21714d0b6a019a50aac402c8db37bc46ec19',
   'gridex_utilts_binding.wire_tokens_v1(gridex_received_sources.z02_readable_wire_v1(p_raw))',
   'gridex_utilts_binding.wire_tokens_v1(gridex_received_sources.z02_readable_wire_v1(gridex_received_sources.received_prodat_spacing_v1(p_raw)))'),
  ('gridex_ediel_ack_guide.validate_prodat_planned_v1(text,text,jsonb,jsonb)',
   'b9124bc6810147a3d86e33a3187034c6d8baac7fbd6c1a23150bfad01d44b1dd',
   'gridex_utilts_binding.wire_tokens_v1(gridex_received_sources.z02_readable_wire_v1(p_source_raw))',
   'gridex_utilts_binding.wire_tokens_v1(gridex_received_sources.z02_readable_wire_v1(gridex_received_sources.received_prodat_spacing_v1(p_source_raw)))'),
  ('gridex_ediel_ack_guide.validate_before_registered_responses_v1(text,text,jsonb)',
   'df86c40972a1c8dc39a11ae94ee1908d1b85c2e367f0b7b19bf9d06c9bb46d40',
   'gridex_utilts_binding.wire_tokens_v1(gridex_received_sources.z02_readable_wire_v1(p_source_raw))',
   'gridex_utilts_binding.wire_tokens_v1(gridex_received_sources.z02_readable_wire_v1(gridex_received_sources.received_prodat_spacing_v1(p_source_raw)))'),
  ('gridex_ediel_ack_guide.prodat_outcomes_v1(text,text)',
   '42dc64b64d2524a13c7cc92b8cebb6507e9e03ed1ff8b6d097bc80d3668838b6',
   'gridex_utilts_binding.wire_tokens_v1(gridex_received_sources.z02_readable_wire_v1(source_raw))',
   'gridex_utilts_binding.wire_tokens_v1(gridex_received_sources.z02_readable_wire_v1(gridex_received_sources.received_prodat_spacing_v1(source_raw)))')
 ) AS patches(signature,expected,before_text,after_text) LOOP
  target:=p.signature::regprocedure;
  SELECT f.prosrc,to_jsonb(f)-'prosrc' INTO STRICT src,props FROM pg_proc f WHERE oid=target;
  -- Also accept the independently verified 4.2b predecessor for these two readers.
  IF (encode(sha256(convert_to(src,'UTF8')),'hex') IS DISTINCT FROM p.expected
      AND NOT (p.signature='gridex_received_sources.append_prodat_validation_v2(uuid,text,uuid,text,text,text)'
        AND encode(sha256(convert_to(src,'UTF8')),'hex')='e3269245a913c288250dab9116a520815f65c79418fea06ae4b6641a05b4973d')
      AND NOT (p.signature='gridex_ediel_ack_guide.prodat_outcomes_v1(text,text)'
        AND encode(sha256(convert_to(src,'UTF8')),'hex')='892c20025f0ebbc05d4e1243f69d5653b229384e854718856ae35e3c4410905d'))
     OR cardinality(string_to_array(src,p.before_text))<>2
  THEN RAISE EXCEPTION 'prodat_spacing_predecessor_changed: %',p.signature; END IF;
  revised:=replace(src,p.before_text,p.after_text);
  EXECUTE replace(pg_get_functiondef(target),src,revised);
  IF NOT EXISTS(SELECT FROM pg_proc f WHERE oid=target AND f.prosrc=revised AND to_jsonb(f)-'prosrc'=props)
  THEN RAISE EXCEPTION 'prodat_spacing_properties_changed: %',p.signature; END IF;
 END LOOP;
END $change$;

-- Nyckelfunktionerna bygger på texterna ovan. Räkna om de äldre raderna i samma transaktion.
SELECT gridex_ediel_wire_namespace.inspect_legacy_v1();
COMMIT;
