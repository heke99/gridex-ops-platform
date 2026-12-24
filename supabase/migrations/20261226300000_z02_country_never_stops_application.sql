-- GR.08 och GR.20. Land för anläggningen (fält 237) och för elanvändaren (fält 316) är grå fält i PRODAT.
-- Saknas de, är de tomma eller blanka eller har de fel värde ska ett mottaget Z02 ändå tillämpas och besvaras.
-- Felet finns kvar som en intern notering, och anläggningens land sparas i jobbets kontrolluppgifter.
--
-- Grinden: saknat eller annat land stoppar inte längre. Ett blankt land sparas som tomt. Övriga kontroller är oförändrade.
-- Blanktecken sist i NAD+UD, NAD+IT och NAD+IV: de delade tokeniserarna håller hela meddelandet när ett segment
-- slutar med blanktecken. De är oförändrade. De funktioner som läser det mottagna Z02 vid mottagning, tillämpning
-- och kvittens läser i stället en text där bara dessa blanktecken är utelämnade, både efter ett ifyllt och i ett
-- blankt land. Saknas landet gäller det fältet före. Regeln finns i en enda funktion. Originalet och dess
-- kontrollsumma ändras aldrig, och alla andra texter lämnas orörda.
--
-- Migreringen stannar om någon av funktionerna inte har det väntade innehållet.
SET lock_timeout = '5s';

CREATE TEMP TABLE z02_country_functions (signature text, before_md5 text, after_md5 text);
INSERT INTO z02_country_functions VALUES
    ('public.gridex_gate_inbound_z02_required_payload()', 'c08c2838d85a6a545459cb035ec70b2b', '283aa267c9d9fe31b5238c93d047cfda'),
    ('gridex_received_sources.z02_core_wire_v1(text)', 'bf89ccda9cb797e99a232a55bc02de0c', '10c33b09c9b48df69e8078fda7758e07'),
    ('gridex_received_sources.z02_address_source_basis_v1(uuid,uuid)', '25aef468f1092f8defcc0141f30fbb54', '2905387820dfc06607c35da4ff8e005b'),
    ('gridex_ediel_inbound_context.derive_before_received_err_response_v1(public.ediel_messages,timestamptz)', '1ed8079531014a8a60a2137de56a5ba2', 'fb1222f8c534bd11e7caaea78504cc10'),
    ('gridex_received_sources.validate_prodat_responses_v1(text,jsonb,jsonb)', 'a4390f844918564effdacc2325d45cae', 'f677140b6eb6ee43aa9955159c35653d'),
    ('gridex_received_sources.append_prodat_validation_v2(uuid,text,uuid,text,text,text)', 'aeaf184f2a8e2c84db058e95db9505f7', 'b2d8555ce219548e63c949ea8798d1d0'),
    ('public.gridex_record_prodat_object_validation_v1(uuid,text,uuid,text,uuid,text)', '02bceaff5b15d7fdb7fa55c8d07ef7eb', 'e687f6466253ba2ddf5c380fe2683db5'),
    ('gridex_ack_authority.wire_v1(text)', '1a3d593ca52700cc0426fa3ecafa120e', 'b17fff77a2a37412d0fa8e6cca9f598a'),
    ('gridex_ediel_ack_guide.validate_prodat_planned_v1(text,text,jsonb,jsonb)', '05dee2a0dd9c29db92544a0269ff5291', 'daa0f88a26fcaaab6af095f794c6326d'),
    ('gridex_ediel_ack_guide.prodat_outcomes_v1(text,text)', '39f53ccc180e39f0afb5ec0905e591c3', 'b916578047a3f253eae830e1a0a1d40b'),
    ('gridex_ediel_ack_guide.validate_before_registered_responses_v1(text,text,jsonb)', '3f9d73f451ec4d2b5139b5fc63549f5f', '94a906add701b321d6cdd3a9ea320308'),
    ('gridex_ediel_duplicate_responses.require_wire_v1(text,text,jsonb)', 'e7fcf610baa73f28dbda7e95dbd28c4d', '459e1993e27068328a3eeb9f69146309'),
    ('gridex_received_sources.z02_readable_wire_v1(text)', NULL, '449e93b58c8dd8f2f2701d1b4add1c05');

DO $z02_country$
DECLARE target record;
BEGIN
  FOR target IN SELECT * FROM z02_country_functions LOOP
    IF pg_catalog.to_regprocedure(target.signature) IS NULL AND target.before_md5 IS NULL THEN CONTINUE; END IF;
    IF (SELECT pg_catalog.md5(prosrc) = target.after_md5 OR pg_catalog.md5(prosrc) IS NOT DISTINCT FROM target.before_md5
        FROM pg_catalog.pg_proc WHERE oid = pg_catalog.to_regprocedure(target.signature)) IS NOT TRUE THEN
      RAISE EXCEPTION 'z02_country_prerequisite_changed: %', target.signature USING ERRCODE = '55000';
    END IF;
  END LOOP;
END
$z02_country$;

CREATE OR REPLACE FUNCTION gridex_received_sources.z02_readable_wire_v1(p_raw text) RETURNS text
    LANGUAGE plpgsql IMMUTABLE
    SET search_path TO 'pg_catalog'
    AS $$
DECLARE body text;advice text:='';marks text[]:=ARRAY['+','?',''''];ending text;readable text;tokens jsonb;
BEGIN
 -- Returns a received Z02 without blanks last in NAD+UD, NAD+IT and NAD+IV. The country (316, 237) stands last there,
 -- and when it is missing the field before it does. Values and any other text are returned as they are.
 IF p_raw IS NULL OR octet_length(p_raw)>262144 THEN RETURN p_raw;END IF;
 body:=p_raw;
 IF left(body,3)='UNA' THEN
  advice:=left(body,9);body:=substr(body,10);marks:=ARRAY[substr(advice,5,1),substr(advice,7,1),substr(advice,9,1)];
 END IF;
 body:=replace(replace(body,E'\r\n',''),E'\n','');
 IF strpos(body,' '||marks[3])=0 AND strpos(body,E'\t'||marks[3])=0 AND strpos(body,E'\r'||marks[3])=0 THEN RETURN p_raw;END IF;
 -- Each mark is written as a code point, so no separator can act as a pattern character.
 SELECT array_agg('\u'||lpad(to_hex(ascii(mark)),4,'0') ORDER BY place) INTO marks FROM unnest(marks) WITH ORDINALITY listed(mark,place);
 ending:='^([ \t]*NAD'||marks[1]||'(?:UD|IT|IV)(?:'||marks[1]||'(?:(?:'||marks[2]||'.|[^'||marks[2]||marks[3]||'])*(?:'||marks[2]||'[^ \t\r]|[^'||marks[2]||marks[3]||' \t\r]))?)?)(?:'||marks[2]||'?[ \t\r])+('||marks[3]||')$';
 -- Every match ends in a terminator or at the end of the text: nothing is left out and the reading stays linear.
 -- The shared lexer below refuses the text when its separators are not allowed.
 SELECT string_agg(regexp_replace(segment[1],ending,'\1\2'),'' ORDER BY place) INTO readable
  FROM regexp_matches(body,'((?:'||marks[2]||'.|[^'||marks[2]||marks[3]||'])*(?:'||marks[3]||'|'||marks[2]||'?$))','g') WITH ORDINALITY listed(segment,place);
 IF readable=body THEN RETURN p_raw;END IF;
 tokens:=gridex_received_sources.closure_wire_tokens_v2(advice||readable);
 IF tokens IS NULL OR (SELECT count(*) FROM jsonb_array_elements(tokens) t WHERE t->>'tag' IN ('UNH','BGM'))<>2
  OR NOT EXISTS(SELECT FROM jsonb_array_elements(tokens) t WHERE t->>'tag'='UNH' AND t#>>'{elements,2,0}'='PRODAT')
  OR NOT EXISTS(SELECT FROM jsonb_array_elements(tokens) t WHERE t->>'tag'='BGM' AND t#>>'{elements,1,0}'='Z02') THEN RETURN p_raw;END IF;
 RETURN advice||readable;
END$$;

REVOKE ALL ON FUNCTION gridex_received_sources.z02_readable_wire_v1(text) FROM PUBLIC, anon, authenticated, service_role;

-- Varje funktion ändras genom att text som ska finnas exakt en gång byts ut. Är den redan utbytt händer inget.
-- Resten av funktionen, ägaren och rättigheterna är orörda. Därefter kontrolleras att funktionen har det väntade innehållet.
DO $z02_country$
DECLARE part record; target record; definition text; changed boolean; places integer;
BEGIN
  FOR target IN SELECT * FROM z02_country_functions LOOP
    definition := pg_catalog.pg_get_functiondef(pg_catalog.to_regprocedure(target.signature));
    changed := false;
    FOR part IN SELECT * FROM (VALUES
      ('public.gridex_gate_inbound_z02_required_payload()', $x$  v_ud_country text;
$x$, $x$$x$),
      ('public.gridex_gate_inbound_z02_required_payload()', $x$    v_ud_country := public.gridex_edifact_nad_element(v_message.raw_payload, 'UD', 9);
$x$, $x$$x$),
      ('public.gridex_gate_inbound_z02_required_payload()', $x$ or v_ud_country is null$x$, $x$$x$),
      ('public.gridex_gate_inbound_z02_required_payload()', $x$(fält 227/228/231/232/316)$x$, $x$(fält 227/228/231/232)$x$),
      ('public.gridex_gate_inbound_z02_required_payload()', $x$    elsif v_it_country is not null and upper(btrim(v_it_country)) <> upper(btrim(coalesce(v_site.country,'SE'))) then
      v_reason_code := 'z02_installation_country_conflict'; v_reason_text := 'Z02 anläggningens land matchar inte originating site.';
$x$, $x$$x$),
      ('public.gridex_gate_inbound_z02_required_payload()', $x$v_it_address,
    'evaluated_at'$x$, $x$v_it_address,
    'installation_country', v_it_country,
    'evaluated_at'$x$),
      ('public.gridex_gate_inbound_z02_required_payload()', $x$gridex_edifact_nad_element(v_message.raw_payload, 'IT', 9)$x$, $x$gridex_edifact_nad_element(gridex_received_sources.z02_readable_wire_v1(v_message.raw_payload), 'IT', 9)$x$),
      ('gridex_received_sources.z02_core_wire_v1(text)', $x$gridex_received_sources.closure_wire_tokens_v2(p_raw)$x$, $x$gridex_received_sources.closure_wire_tokens_v2(gridex_received_sources.z02_readable_wire_v1(p_raw))$x$),
      ('gridex_received_sources.z02_address_source_basis_v1(uuid,uuid)', $x$gridex_received_sources.closure_wire_tokens_v2(s.raw_payload)$x$, $x$gridex_received_sources.closure_wire_tokens_v2(gridex_received_sources.z02_readable_wire_v1(s.raw_payload))$x$),
      ('gridex_ediel_inbound_context.derive_before_received_err_response_v1(public.ediel_messages,timestamptz)', $x$gridex_utilts_binding.wire_tokens_v1(m.raw_payload)$x$, $x$gridex_utilts_binding.wire_tokens_v1(gridex_received_sources.z02_readable_wire_v1(m.raw_payload))$x$),
      ('gridex_received_sources.validate_prodat_responses_v1(text,jsonb,jsonb)', $x$gridex_utilts_binding.wire_tokens_v1(raw)$x$, $x$gridex_utilts_binding.wire_tokens_v1(gridex_received_sources.z02_readable_wire_v1(raw))$x$),
      ('gridex_received_sources.append_prodat_validation_v2(uuid,text,uuid,text,text,text)', $x$gridex_received_sources.closure_wire_tokens_v2(s.raw_payload)$x$, $x$gridex_received_sources.closure_wire_tokens_v2(gridex_received_sources.z02_readable_wire_v1(s.raw_payload))$x$),
      ('public.gridex_record_prodat_object_validation_v1(uuid,text,uuid,text,uuid,text)', $x$gridex_received_sources.closure_wire_tokens_v2(m.raw_payload)$x$, $x$gridex_received_sources.closure_wire_tokens_v2(gridex_received_sources.z02_readable_wire_v1(m.raw_payload))$x$),
      ('gridex_ack_authority.wire_v1(text)', $x$gridex_utilts_binding.wire_tokens_v1(p_raw)$x$, $x$gridex_utilts_binding.wire_tokens_v1(gridex_received_sources.z02_readable_wire_v1(p_raw))$x$),
      ('gridex_ediel_ack_guide.validate_prodat_planned_v1(text,text,jsonb,jsonb)', $x$gridex_utilts_binding.wire_tokens_v1(p_source_raw)$x$, $x$gridex_utilts_binding.wire_tokens_v1(gridex_received_sources.z02_readable_wire_v1(p_source_raw))$x$),
      ('gridex_ediel_ack_guide.prodat_outcomes_v1(text,text)', $x$gridex_utilts_binding.wire_tokens_v1(source_raw)$x$, $x$gridex_utilts_binding.wire_tokens_v1(gridex_received_sources.z02_readable_wire_v1(source_raw))$x$),
      ('gridex_ediel_ack_guide.validate_before_registered_responses_v1(text,text,jsonb)', $x$gridex_utilts_binding.wire_tokens_v1(p_source_raw)$x$, $x$gridex_utilts_binding.wire_tokens_v1(gridex_received_sources.z02_readable_wire_v1(p_source_raw))$x$),
      ('gridex_ediel_duplicate_responses.require_wire_v1(text,text,jsonb)', $x$gridex_received_sources.closure_wire_tokens_v2(source_raw)$x$, $x$gridex_received_sources.closure_wire_tokens_v2(gridex_received_sources.z02_readable_wire_v1(source_raw))$x$)
    ) AS parts(signature, before_text, after_text) WHERE parts.signature = target.signature LOOP
      places := (pg_catalog.length(definition) - pg_catalog.length(pg_catalog.replace(definition, part.before_text, ''))) / pg_catalog.length(part.before_text);
      CONTINUE WHEN places = 0;
      IF places <> 1 THEN RAISE EXCEPTION 'z02_country_text_not_unique: %', part.signature USING ERRCODE = '55000'; END IF;
      definition := pg_catalog.replace(definition, part.before_text, part.after_text);
      changed := true;
    END LOOP;
    IF changed THEN EXECUTE definition; END IF;
    IF (SELECT pg_catalog.md5(prosrc) = target.after_md5 FROM pg_catalog.pg_proc
        WHERE oid = pg_catalog.to_regprocedure(target.signature)) IS NOT TRUE THEN
      RAISE EXCEPTION 'z02_country_result_unexpected: %', target.signature USING ERRCODE = '55000';
    END IF;
  END LOOP;
END
$z02_country$;

DROP TABLE z02_country_functions;

-- The function above reads or changes the wire tokens that decide the message keys, so the ledger of keys from
-- before the reservation is compared again and rebuilt when its fingerprint has changed.
SELECT gridex_ediel_wire_namespace.inspect_legacy_v1();
