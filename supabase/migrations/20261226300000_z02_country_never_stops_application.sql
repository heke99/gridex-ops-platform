-- GR.08 och GR.20. Land för anläggningen (fält 237) och för elanvändaren (fält 316) är grå fält i PRODAT.
-- Saknas de, är de tomma eller blanka eller har de fel värde ska ett mottaget Z02 ändå tillämpas.
-- Felet finns kvar som en intern notering, och anläggningens land sparas i jobbets kontrolluppgifter.
-- Tidigare stannade svaret i granskning, och då gick inget APERAK alls eftersom det positiva svaret
-- väntar på att uppgifterna är införda. Övriga kontroller är oförändrade.
-- Migreringen stannar om någon av de två funktionerna inte har det väntade innehållet.
SET lock_timeout = '5s';

DO $z02_country$
DECLARE target record;
BEGIN
  FOR target IN SELECT * FROM (VALUES
    ('public.gridex_gate_inbound_z02_required_payload()', 'c08c2838d85a6a545459cb035ec70b2b', '55e857b74a9e062f7afba7f11af53f68'),
    ('gridex_received_sources.z02_core_wire_v1(text)', 'bf89ccda9cb797e99a232a55bc02de0c', 'e225e1013eb60d4f989ff505aa08fcad')
  ) AS functions(signature, before_md5, after_md5) LOOP
    IF (SELECT pg_catalog.md5(prosrc) IN (target.before_md5, target.after_md5) FROM pg_catalog.pg_proc
        WHERE oid = pg_catalog.to_regprocedure(target.signature)) IS NOT TRUE THEN
      RAISE EXCEPTION 'z02_country_prerequisite_changed: %', target.signature USING ERRCODE = '55000';
    END IF;
  END LOOP;
END
$z02_country$;

CREATE OR REPLACE FUNCTION public.gridex_gate_inbound_z02_required_payload() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_catalog'
    AS $$
declare
  v_request_id uuid;
  v_message_id uuid;
  v_request public.customer_info_requests%rowtype;
  v_message public.ediel_messages%rowtype;
  v_site public.customer_sites%rowtype;
  v_customer public.customers%rowtype;
  v_lin text;
  v_li text;
  v_grid_area text;
  v_measure_method text;
  v_reason text;
  v_ud_composite text;
  v_ud_id text;
  v_ud_qualifier text;
  v_ud_name text;
  v_ud_postcode text;
  v_ud_city text;
  v_it_composite text;
  v_it_id text;
  v_it_address text;
  v_it_postcode text;
  v_it_city text;
  v_it_country text;
  v_expected_customer_id text;
  v_expected_customer_qualifier text;
  v_expected_facility_id text;
  v_reason_code text := null;
  v_reason_text text := null;
  v_details jsonb := '{}'::jsonb;
begin
  if new.job_type <> 'apply_inbound_grid_owner_response'
     or new.status not in ('queued', 'running')
     or coalesce(new.result ->> 'z02_correlation_status', '') <> 'exact' then
    return new;
  end if;

  begin
    v_request_id := nullif(new.payload ->> 'customer_info_request_id', '')::uuid;
    v_message_id := nullif(new.payload ->> 'ediel_message_id', '')::uuid;
  exception when others then
    v_reason_code := 'z02_payload_identifiers_invalid';
    v_reason_text := 'Z02 payload-gaten saknar giltiga request/message-ID.';
  end;

  if v_reason_code is null then
    select * into v_request from public.customer_info_requests where id = v_request_id and company_id = new.company_id;
    select * into v_message from public.ediel_messages
      where id = v_message_id and company_id = new.company_id
        and direction = 'inbound' and message_family = 'PRODAT' and upper(coalesce(message_code,'')) = 'Z02';
    select * into v_site from public.customer_sites
      where id = new.customer_site_id and company_id = new.company_id and customer_id = new.customer_id;
    select * into v_customer from public.customers where id = new.customer_id and company_id = new.company_id;
    if v_request.id is null or v_message.id is null or v_site.id is null or v_customer.id is null then
      v_reason_code := 'z02_payload_context_missing';
      v_reason_text := 'Z02 payload-gaten kunde inte läsa exakt request, meddelande, kund och anläggning.';
    end if;
  end if;

  if v_reason_code is null then
    v_lin := public.gridex_edifact_first_lin_item_id(v_message.raw_payload);
    v_li := public.gridex_edifact_rff_value(v_message.raw_payload, 'LI');
    v_grid_area := public.gridex_edifact_rff_value(v_message.raw_payload, 'Z05');
    v_measure_method := public.gridex_edifact_cci_cav_value(v_message.raw_payload, 'Z04');
    v_reason := public.gridex_edifact_cci_cav_value(v_message.raw_payload, 'Z13');

    v_ud_composite := public.gridex_edifact_nad_element(v_message.raw_payload, 'UD', 2);
    v_ud_id := nullif(btrim(split_part(coalesce(v_ud_composite,''), ':', 1)), '');
    v_ud_qualifier := nullif(btrim(split_part(coalesce(v_ud_composite,''), ':', 2)), '');
    v_ud_name := public.gridex_edifact_nad_element(v_message.raw_payload, 'UD', 4);
    v_ud_postcode := public.gridex_edifact_nad_element(v_message.raw_payload, 'UD', 8);
    v_ud_city := public.gridex_edifact_nad_element(v_message.raw_payload, 'UD', 6);

    v_it_composite := public.gridex_edifact_nad_element(v_message.raw_payload, 'IT', 2);
    v_it_id := nullif(btrim(split_part(coalesce(v_it_composite,''), ':', 1)), '');
    v_it_address := public.gridex_edifact_nad_element(v_message.raw_payload, 'IT', 5);
    v_it_postcode := public.gridex_edifact_nad_element(v_message.raw_payload, 'IT', 8);
    v_it_city := public.gridex_edifact_nad_element(v_message.raw_payload, 'IT', 6);
    v_it_country := public.gridex_edifact_nad_element(v_message.raw_payload, 'IT', 9);

    v_expected_customer_id := public.gridex_swedish_legal_identity_v1(v_customer.org_number,v_customer.personal_number,(statement_timestamp() AT TIME ZONE 'Europe/Stockholm')::date);
    v_expected_customer_qualifier := case
      when nullif(btrim(v_customer.org_number), '') is not null then 'SE1'
      when nullif(btrim(v_customer.personal_number), '') is not null then 'SE2'
      else null
    end;
    v_expected_facility_id := coalesce(nullif(btrim(v_site.normalized_facility_id), ''), nullif(btrim(v_site.facility_id), ''));

    if v_lin is null then
      v_reason_code := 'z02_required_line_item_missing'; v_reason_text := 'Z02 saknar obligatoriskt LIN anläggnings-/mätpunkts-ID (fält 209).';
    elsif v_li is null then
      v_reason_code := 'z02_required_line_reference_missing'; v_reason_text := 'Z02 saknar obligatorisk RFF+LI (fält 226).';
    elsif v_grid_area is null then
      v_reason_code := 'z02_required_grid_area_missing'; v_reason_text := 'Z02 saknar obligatoriskt nätområde RFF+Z05 (fält 260).';
    elsif v_measure_method is null then
      v_reason_code := 'z02_required_measure_method_missing'; v_reason_text := 'Z02 saknar obligatorisk mätmetod CCI++Z04/CAV (fält 217).';
    elsif v_reason is null then
      v_reason_code := 'z02_required_reason_missing'; v_reason_text := 'Z02 saknar obligatorisk transaktionsorsak CCI++Z13/CAV (fält 223).';
    elsif v_ud_id is null or v_ud_name is null or v_ud_postcode is null or v_ud_city is null then
      v_reason_code := 'z02_required_end_user_fields_missing'; v_reason_text := 'Z02 saknar obligatoriska elanvändaruppgifter i NAD+UD (fält 227/228/231/232).';
    elsif v_it_id is null or v_it_address is null then
      v_reason_code := 'z02_required_installation_fields_missing'; v_reason_text := 'Z02 saknar obligatoriskt anläggnings-ID eller anläggningsadress i NAD+IT (fält 233/234).';
    elsif regexp_replace(upper(v_it_id), '[^0-9A-Z]', '', 'g') <> regexp_replace(upper(v_lin), '[^0-9A-Z]', '', 'g') then
      v_reason_code := 'z02_installation_id_line_item_mismatch'; v_reason_text := 'Z02 NAD+IT anläggnings-ID matchar inte LIN fält 209.';
    elsif v_expected_facility_id is not null and regexp_replace(upper(v_expected_facility_id), '[^0-9A-Z]', '', 'g') <> regexp_replace(upper(v_lin), '[^0-9A-Z]', '', 'g') then
      v_reason_code := 'z02_facility_identifier_conflict'; v_reason_text := 'Z02 anläggnings-ID matchar inte den anläggning som Gridex frågade om.';
    elsif (v_expected_customer_qualifier is not null and v_expected_customer_id is null)
       or (v_expected_customer_id is not null and regexp_replace(upper(v_expected_customer_id), '[^0-9A-Z]', '', 'g') <> regexp_replace(upper(v_ud_id), '[^0-9A-Z]', '', 'g')) then
      v_reason_code := 'z02_end_user_identity_conflict'; v_reason_text := 'Z02 elanvändaridentitet matchar inte kunden i originating Z01.';
    elsif v_expected_customer_qualifier is not null and upper(coalesce(v_ud_qualifier,'')) <> v_expected_customer_qualifier then
      v_reason_code := 'z02_end_user_qualifier_conflict'; v_reason_text := 'Z02 elanvändarens ID-kvalificerare matchar inte kundens juridiska identitet.';
    elsif nullif(btrim(v_site.street), '') is not null and lower(regexp_replace(btrim(v_it_address), '[[:space:]]+', ' ', 'g')) <> lower(regexp_replace(btrim(v_site.street), '[[:space:]]+', ' ', 'g')) then
      v_reason_code := 'z02_installation_address_conflict'; v_reason_text := 'Z02 anläggningsadress matchar inte den canonical adress som originating Z01 avsåg.';
    elsif v_it_postcode is not null and regexp_replace(v_it_postcode, '[^0-9]', '', 'g') <> regexp_replace(coalesce(v_site.postal_code,''), '[^0-9]', '', 'g') then
      v_reason_code := 'z02_installation_postcode_conflict'; v_reason_text := 'Z02 anläggningens postnummer matchar inte originating site.';
    elsif v_it_city is not null and lower(btrim(v_it_city)) <> lower(btrim(coalesce(v_site.city,''))) then
      v_reason_code := 'z02_installation_city_conflict'; v_reason_text := 'Z02 anläggningens ort matchar inte originating site.';
    end if;
  end if;

  v_details := jsonb_build_object(
    'gate', 'gridex_gate_inbound_z02_required_payload',
    'inbound_message_id', v_message_id,
    'customer_info_request_id', v_request_id,
    'line_item_id', v_lin,
    'line_reference', v_li,
    'grid_area', v_grid_area,
    'measure_method', v_measure_method,
    'reason_for_transaction', v_reason,
    'end_user_id', v_ud_id,
    'end_user_qualifier', v_ud_qualifier,
    'installation_id', v_it_id,
    'installation_address', v_it_address,
    'installation_country', v_it_country,
    'evaluated_at', now()
  );

  if v_reason_code is not null then
    new.status := 'needs_review';
    new.result := coalesce(new.result, '{}'::jsonb) || jsonb_build_object(
      'reason', v_reason_code,
      'reason_code', v_reason_code,
      'blocker_reason', v_reason_text,
      'z02_payload_validation', v_details
    );
    if v_request_id is not null then
      update public.customer_info_requests
      set status = 'manual_review_required',
          blocker_code = v_reason_code,
          blocker_reason = v_reason_text,
          blocker_details = coalesce(blocker_details, '{}'::jsonb) || jsonb_build_object('z02_payload_validation', v_details),
          next_required_action = 'Granska Z02 required fields och identitetskonflikt innan svaret appliceras.',
          updated_at = now()
      where id = v_request_id and company_id = new.company_id;
    end if;
    return new;
  end if;

  new.result := coalesce(new.result, '{}'::jsonb) || jsonb_build_object(
    'z02_payload_validation_status', 'valid',
    'z02_payload_validation', v_details
  );
  return new;
end;
$$;

CREATE OR REPLACE FUNCTION gridex_received_sources.z02_core_wire_v1(p_raw text) RETURNS jsonb
    LANGUAGE plpgsql IMMUTABLE
    SET search_path TO 'pg_catalog'
    AS $$
DECLARE tokens jsonb:=gridex_received_sources.closure_wire_tokens_v2(p_raw);t jsonb;e jsonb;
 result jsonb:='{}';objects jsonb:='[]';obj jsonb;key text;value text;characteristic text;line_index integer:=-1;
 body text;advice text:='';marks text[]:=ARRAY['+','?',''''];part text;kept text:='';held text;
BEGIN
 -- The shared lexer holds a segment that ends in a blank. The country is the last element of NAD+UD and
 -- NAD+IT and is never read here, so only that value is left out before a second reading. Every other
 -- blank ending stays held.
 IF tokens IS NULL AND octet_length(p_raw)<=262144 THEN
  body:=p_raw;
  IF left(body,3)='UNA' THEN
   advice:=left(body,9);body:=substr(body,10);marks:=ARRAY[substr(advice,5,1),substr(advice,7,1),substr(advice,9,1)];
  END IF;
  IF (SELECT bool_and(mark ~ '^[!-~]$' AND mark !~ '[A-Za-z0-9]') FROM unnest(marks) mark) THEN
   body:=replace(replace(body,E'\r\n',''),E'\n','');
   -- Each mark is written as a code point, so no separator can act as a pattern character.
   SELECT array_agg('\u'||lpad(to_hex(ascii(mark)),4,'0') ORDER BY place) INTO marks FROM unnest(marks) WITH ORDINALITY listed(mark,place);
   value:='(?:'||marks[2]||'.|[^'||array_to_string(marks,'')||'])*';
   held:='^([ \t]*NAD'||marks[1]||'(?:UD|IT)(?:'||marks[1]||value||'){7}'||marks[1]||')'||value||'('||marks[3]||')$';
   SELECT string_agg(segment[1],'' ORDER BY place),string_agg(regexp_replace(segment[1],held,'\1\2'),'' ORDER BY place) INTO part,kept
    FROM regexp_matches(body,'((?:'||marks[2]||'.|[^'||marks[2]||marks[3]||'])*(?:'||marks[3]||'|'||marks[2]||'?$))','g') WITH ORDINALITY listed(segment,place);
   -- Every match ends in a terminator or at the end of the text, so the reading stays linear.
   IF part=body THEN tokens:=gridex_received_sources.closure_wire_tokens_v2(advice||kept);END IF;
  END IF;
 END IF;
 IF tokens IS NULL OR (SELECT count(*) FROM jsonb_array_elements(tokens) x WHERE x->>'tag'='UNH')<>1
 OR (SELECT count(*) FROM jsonb_array_elements(tokens) x WHERE x->>'tag'='BGM')<>1 THEN RETURN NULL; END IF;
 FOR t IN SELECT x FROM jsonb_array_elements(tokens) x ORDER BY (x->>'index')::integer LOOP
  e:=t->'elements';key:=NULL;value:=NULL;
  IF t->>'tag'='UNB' THEN
   IF result ? 'transportSender' OR jsonb_array_length(e->2)<>2 OR jsonb_array_length(e->3)<>2
    OR (e#>>'{2,1}' IN ('14','ZZ')) IS NOT TRUE OR (e#>>'{3,1}' IN ('14','ZZ')) IS NOT TRUE THEN RETURN NULL; END IF;
   result:=result||jsonb_build_object('transportSender',e#>>'{2,0}','transportReceiver',e#>>'{3,0}');
  ELSIF t->>'tag'='UNH' THEN result:=result||jsonb_build_object('messageReference',e#>>'{1,0}');
  ELSIF t->>'tag'='BGM' THEN result:=result||jsonb_build_object('code',e#>>'{1,0}');
  ELSIF t->>'tag'='NAD' AND obj IS NULL AND e#>>'{1,0}' IN ('FR','DO') THEN
   key:=CASE e#>>'{1,0}' WHEN 'FR' THEN 'sender' ELSE 'receiver' END;
   IF result ? key OR e#>>'{2,1}' IS DISTINCT FROM '160' OR e#>>'{2,2}' IS DISTINCT FROM 'SVK' THEN RETURN NULL; END IF;
   result:=result||jsonb_build_object(key,e#>>'{2,0}');
  END IF;
  IF t->>'tag'='LIN' THEN
   IF obj IS NOT NULL THEN objects:=objects||jsonb_build_array(obj); END IF;
   line_index:=line_index+1;characteristic:=NULL;
   obj:=jsonb_build_object('objectId',e#>>'{3,0}','identityAgency',e#>>'{3,3}','lineIndex',line_index,'lineNumber',e#>>'{1,0}','segmentIndex',(t->>'index')::integer);
  ELSIF obj IS NOT NULL AND t->>'tag' NOT IN ('UNT','UNZ') THEN
   key:=NULL;value:=NULL;
   IF t->>'tag'='RFF' AND e#>>'{1,0}' IN ('LI','Z05') THEN key:=CASE e#>>'{1,0}' WHEN 'LI' THEN 'lineReference' ELSE 'gridArea' END;value:=e#>>'{1,1}';
   ELSIF t->>'tag'='CCI' THEN characteristic:=e#>>'{2,0}';
   ELSIF t->>'tag'='CAV' AND characteristic='Z13' THEN key:='reason';value:=e#>>'{1,0}';characteristic:=NULL;
   ELSIF t->>'tag'='NAD' AND e#>>'{1,0}'='UD' THEN
    IF obj ? 'customerId' THEN RETURN NULL; END IF;
    obj:=obj||jsonb_build_object('customerId',e#>>'{2,0}','customerQualifier',e#>>'{2,1}','customerAgency',e#>>'{2,2}','customerName',e#>>'{4,0}');
   ELSIF t->>'tag'='NAD' AND e#>>'{1,0}'='IT' THEN
    IF obj ? 'installationAddress' THEN RETURN NULL; END IF;
    obj:=obj||jsonb_build_object('installationAddress',e#>>'{5,0}','installationPostcode',e#>>'{8,0}','installationCity',e#>>'{6,0}');
   END IF;
   IF key IS NOT NULL THEN IF obj ? key THEN RETURN NULL; END IF;obj:=obj||jsonb_build_object(key,nullif(value,''));END IF;
  END IF;
 END LOOP;
 IF obj IS NOT NULL THEN objects:=objects||jsonb_build_array(obj); END IF;
 IF (result->>'code' IN ('Z01','Z02')) IS NOT TRUE OR nullif(result->>'sender','') IS NULL OR nullif(result->>'receiver','') IS NULL
 OR jsonb_array_length(objects)=0 THEN RETURN NULL; END IF;
 RETURN result||jsonb_build_object('objects',objects);
END $$;

REVOKE ALL ON FUNCTION public.gridex_gate_inbound_z02_required_payload() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_gate_inbound_z02_required_payload() TO service_role;
REVOKE ALL ON FUNCTION gridex_received_sources.z02_core_wire_v1(text) FROM PUBLIC, anon, authenticated, service_role;
