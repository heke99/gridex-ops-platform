-- GR.08 och GR.20. Land för anläggningen (fält 237) och för elanvändaren (fält 316) är grå fält i PRODAT.
-- Saknas de, är de tomma eller blanka eller har de fel värde ska ett mottaget Z02 ändå tillämpas och besvaras.
-- Felet finns kvar som en intern notering, och anläggningens land sparas i jobbets kontrolluppgifter.
--
-- Grinden: saknat eller annat land stoppar inte längre. Ett blankt land sparas som tomt. Övriga kontroller är oförändrade.
-- Blankt land och blankt sista fält för fakturamottagaren (NAD+IV): de delade tokeniserarna håller hela
-- meddelandet när ett segment slutar med blanktecken. De är oförändrade. De funktioner som läser det mottagna
-- Z02 vid mottagning, tillämpning och kvittens läser i stället en text där bara dessa blanktecken är
-- utelämnade. Regeln finns i en enda funktion. Originalet och dess kontrollsumma ändras aldrig, och alla andra
-- texter lämnas orörda.
--
-- Migreringen stannar om någon av funktionerna inte har det väntade innehållet.
SET lock_timeout = '5s';

DO $z02_country$
DECLARE target record;
BEGIN
  FOR target IN SELECT * FROM (VALUES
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
    ('gridex_received_sources.z02_readable_wire_v1(text)', NULL, 'def115c1efa455ad05623354b463c922')
  ) AS functions(signature, before_md5, after_md5) LOOP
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
DECLARE body text;advice text:='';marks text[]:=ARRAY['+','?',''''];value text;blank_country text;blank_payer text;readable text;tokens jsonb;
BEGIN
 -- Returns a received Z02 without a blank country last in NAD+UD (316) or NAD+IT (237) and without blanks last in
 -- the invoicee group NAD+IV (250-253, 317, 318). Any other text is returned as it is.
 IF p_raw IS NULL OR octet_length(p_raw)>262144 THEN RETURN p_raw;END IF;
 body:=p_raw;
 IF left(body,3)='UNA' THEN
  advice:=left(body,9);body:=substr(body,10);marks:=ARRAY[substr(advice,5,1),substr(advice,7,1),substr(advice,9,1)];
 END IF;
 body:=replace(replace(body,E'\r\n',''),E'\n','');
 IF strpos(body,' '||marks[3])=0 AND strpos(body,E'\t'||marks[3])=0 THEN RETURN p_raw;END IF;
 -- Each mark is written as a code point, so no separator can act as a pattern character.
 SELECT array_agg('\u'||lpad(to_hex(ascii(mark)),4,'0') ORDER BY place) INTO marks FROM unnest(marks) WITH ORDINALITY listed(mark,place);
 value:='(?:'||marks[2]||'.|[^'||array_to_string(marks,'')||'])*';
 blank_country:='^([ \t]*NAD'||marks[1]||'(?:UD|IT)(?:'||marks[1]||value||'){7}'||marks[1]||')(?:'||marks[2]||'?[ \t])+('||marks[3]||')$';
 blank_payer:='^([ \t]*NAD'||marks[1]||'IV(?:'||marks[1]||'(?:(?:'||marks[2]||'.|[^'||marks[2]||marks[3]||'])*(?:'||marks[2]||'[^ \t]|[^'||marks[2]||marks[3]||' \t]))?)?)(?:'||marks[2]||'?[ \t])+('||marks[3]||')$';
 -- Every match ends in a terminator or at the end of the text: nothing is left out and the reading stays linear.
 -- The shared lexer below refuses the text when its separators are not allowed.
 SELECT string_agg(regexp_replace(regexp_replace(segment[1],blank_country,'\1\2'),blank_payer,'\1\2'),'' ORDER BY place) INTO readable
  FROM regexp_matches(body,'((?:'||marks[2]||'.|[^'||marks[2]||marks[3]||'])*(?:'||marks[3]||'|'||marks[2]||'?$))','g') WITH ORDINALITY listed(segment,place);
 IF readable=body THEN RETURN p_raw;END IF;
 tokens:=gridex_received_sources.closure_wire_tokens_v2(advice||readable);
 IF tokens IS NULL OR (SELECT count(*) FROM jsonb_array_elements(tokens) t WHERE t->>'tag' IN ('UNH','BGM'))<>2
  OR NOT EXISTS(SELECT FROM jsonb_array_elements(tokens) t WHERE t->>'tag'='UNH' AND t#>>'{elements,2,0}'='PRODAT')
  OR NOT EXISTS(SELECT FROM jsonb_array_elements(tokens) t WHERE t->>'tag'='BGM' AND t#>>'{elements,1,0}'='Z02') THEN RETURN p_raw;END IF;
 RETURN advice||readable;
END$$;

REVOKE ALL ON FUNCTION gridex_received_sources.z02_readable_wire_v1(text) FROM PUBLIC, anon, authenticated, service_role;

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
    v_it_country := public.gridex_edifact_nad_element(gridex_received_sources.z02_readable_wire_v1(v_message.raw_payload), 'IT', 9);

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
DECLARE tokens jsonb:=gridex_received_sources.closure_wire_tokens_v2(gridex_received_sources.z02_readable_wire_v1(p_raw));t jsonb;e jsonb;
 result jsonb:='{}';objects jsonb:='[]';obj jsonb;key text;value text;characteristic text;line_index integer:=-1;
BEGIN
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

CREATE OR REPLACE FUNCTION gridex_received_sources.z02_address_source_basis_v1(p_source_message_id uuid, p_actor_user_id uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    SET "TimeZone" TO 'UTC'
    AS $$
DECLARE
 m public.ediel_messages%rowtype;s gridex_received_sources.sources%rowtype;
 original public.ediel_messages%rowtype;candidate public.ediel_messages%rowtype;
 request public.customer_info_requests%rowtype;candidate_request public.customer_info_requests%rowtype;
 site public.customer_sites%rowtype;customer public.customers%rowtype;
 snapshot public.customer_operation_request_snapshots%rowtype;
 dispatch gridex_ediel_transport.attempts%rowtype;
 source_wire jsonb;original_wire jsonb;source_object jsonb;original_object jsonb;
 candidate_wire jsonb;candidate_object jsonb;receipt jsonb;
 source_transport jsonb;candidate_transport jsonb;
 matches integer:=0;object_matches integer;request_id uuid;original_id uuid;
 expected_object text;expected_identity text;expected_qualifier text;address_hash text;
BEGIN
 IF current_setting('role',true) IS DISTINCT FROM 'service_role' AND session_user<>'service_role' THEN
  RAISE EXCEPTION 'z02_address_source_service_required' USING ERRCODE='42501';
 END IF;
 SELECT * INTO s FROM gridex_received_sources.sources WHERE source_message_id=p_source_message_id;
 IF NOT FOUND THEN RETURN NULL;END IF;
 -- Service execution is not authority to disclose another company's source.
 PERFORM u.id FROM public.user_profiles u WHERE u.id=p_actor_user_id AND u.user_status='active' FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'z02_address_source_actor_required' USING ERRCODE='42501';END IF;
 PERFORM cm.user_id FROM public.company_memberships cm
  WHERE cm.company_id=s.company_id AND cm.user_id=p_actor_user_id
   AND cm.status='active' AND cm.is_active AND cm.accepted_at IS NOT NULL FOR SHARE;
 IF NOT FOUND OR NOT (
  coalesce(public.gridex_actor_has_company_permission(p_actor_user_id,s.company_id,'ediel.read'),false)
  OR coalesce(public.gridex_actor_has_company_permission(p_actor_user_id,s.company_id,'communication.read'),false)) THEN
  RAISE EXCEPTION 'z02_address_source_actor_read_required' USING ERRCODE='42501';
 END IF;
 PERFORM public.ediel_require_source_bytes_available_v1(s.company_id,s.source_message_id);
 SELECT * INTO m FROM public.ediel_messages WHERE id=s.source_message_id
  AND company_id=s.company_id AND environment=s.environment FOR SHARE;
 IF NOT FOUND OR m.direction IS DISTINCT FROM 'inbound' OR m.message_standard IS DISTINCT FROM 'edifact'
  OR m.message_family IS DISTINCT FROM 'PRODAT' OR m.message_code IS DISTINCT FROM 'Z02'
  OR s.message_code IS DISTINCT FROM 'Z02' OR s.raw_payload IS NULL
  OR s.raw_payload IS DISTINCT FROM m.raw_payload
  OR s.payload_hash IS DISTINCT FROM m.immutable_payload_hash
  OR s.payload_hash IS DISTINCT FROM encode(sha256(convert_to(s.raw_payload,'UTF8')),'hex')
  OR s.source_received_at IS NULL OR NOT isfinite(s.source_received_at)
  OR s.source_received_at IS DISTINCT FROM m.message_received_at
  OR m.customer_id IS NULL OR m.site_id IS NULL THEN RETURN NULL;END IF;

 SELECT * INTO site FROM public.customer_sites WHERE id=m.site_id
  AND company_id=s.company_id AND customer_id=m.customer_id FOR SHARE;
 IF NOT FOUND THEN RETURN NULL;END IF;
 SELECT * INTO customer FROM public.customers WHERE id=m.customer_id AND company_id=s.company_id FOR SHARE;
 IF NOT FOUND THEN RETURN NULL;END IF;
 expected_object:=coalesce(nullif(btrim(site.normalized_facility_id),''),nullif(btrim(site.facility_id),''));
 expected_identity:=public.gridex_swedish_legal_identity_v1(customer.org_number,customer.personal_number,(statement_timestamp() AT TIME ZONE 'Europe/Stockholm')::date);
 expected_qualifier:=CASE WHEN nullif(btrim(customer.org_number),'') IS NOT NULL THEN 'SE1'
  WHEN nullif(btrim(customer.personal_number),'') IS NOT NULL THEN 'SE2' ELSE NULL END;
 IF expected_object IS NULL OR expected_identity IS NULL THEN RETURN NULL;END IF;
 source_wire:=gridex_received_sources.z02_core_wire_v1(s.raw_payload);
 IF source_wire IS NULL OR source_wire->>'code' IS DISTINCT FROM 'Z02' THEN RETURN NULL;END IF;
 SELECT x->'elements' INTO source_transport FROM jsonb_array_elements(
  gridex_received_sources.closure_wire_tokens_v2(gridex_received_sources.z02_readable_wire_v1(s.raw_payload))) x WHERE x->>'tag'='UNB';
 SELECT count(*) INTO object_matches FROM jsonb_array_elements(source_wire->'objects') x
  WHERE x->>'objectId'=expected_object;
 IF object_matches<>1 THEN RETURN NULL;END IF;
 SELECT x INTO source_object FROM jsonb_array_elements(source_wire->'objects') x WHERE x->>'objectId'=expected_object;
 IF nullif(source_object->>'identityAgency','') IS NULL OR nullif(source_object->>'lineReference','') IS NULL
  OR (source_object->>'reason' IN ('Z22','Z23')) IS NOT TRUE THEN RETURN NULL;END IF;

 -- Select by the physical source correlation, not latest request or mutable
 -- sent_at/parsed_payload. Multiple matching requests are unavailable authority.
 FOR candidate_request IN SELECT r.* FROM public.customer_info_requests r
  WHERE r.company_id=s.company_id AND r.customer_id=m.customer_id AND r.site_id=m.site_id
   AND r.operation_id IS NOT NULL AND r.ediel_message_id IS NOT NULL FOR SHARE
 LOOP
  SELECT * INTO candidate FROM public.ediel_messages o WHERE o.id=candidate_request.ediel_message_id
   AND o.company_id=s.company_id AND o.environment=s.environment AND o.direction='outbound'
   AND o.message_standard='edifact' AND o.message_family='PRODAT' AND o.message_code='Z01'
   AND o.customer_id=m.customer_id AND o.site_id=m.site_id FOR SHARE;
  IF NOT FOUND OR candidate.raw_payload IS NULL OR candidate.immutable_rendered_at IS NULL
   OR NOT isfinite(candidate.immutable_rendered_at)
   OR candidate.immutable_payload_hash IS DISTINCT FROM encode(sha256(convert_to(candidate.raw_payload,'UTF8')),'hex')
   THEN CONTINUE;END IF;
  candidate_wire:=gridex_received_sources.z02_core_wire_v1(candidate.raw_payload);
  SELECT x->'elements' INTO candidate_transport FROM jsonb_array_elements(
   gridex_received_sources.closure_wire_tokens_v2(candidate.raw_payload)) x WHERE x->>'tag'='UNB';
  IF candidate_wire IS NULL OR candidate_wire->>'code' IS DISTINCT FROM 'Z01'
   OR source_wire->>'sender' IS DISTINCT FROM candidate_wire->>'receiver'
   OR source_wire->>'receiver' IS DISTINCT FROM candidate_wire->>'sender'
   OR nullif(source_wire->>'transportSender','') IS NULL OR nullif(source_wire->>'transportReceiver','') IS NULL
   OR source_wire->>'transportSender' IS DISTINCT FROM candidate_wire->>'transportReceiver'
   OR source_wire->>'transportReceiver' IS DISTINCT FROM candidate_wire->>'transportSender'
   OR source_transport->2 IS DISTINCT FROM candidate_transport->3
   OR source_transport->3 IS DISTINCT FROM candidate_transport->2 THEN CONTINUE;END IF;
  SELECT count(*) INTO object_matches FROM jsonb_array_elements(candidate_wire->'objects') x
   WHERE x->>'objectId'=expected_object;
  IF object_matches<>1 THEN CONTINUE;END IF;
  SELECT x INTO candidate_object FROM jsonb_array_elements(candidate_wire->'objects') x WHERE x->>'objectId'=expected_object;
  IF candidate_object->>'identityAgency' IS DISTINCT FROM source_object->>'identityAgency'
   OR candidate_object->>'lineReference' IS DISTINCT FROM source_object->>'lineReference'
   OR candidate_object->>'reason' IS DISTINCT FROM source_object->>'reason'
   OR candidate_object->>'customerId' IS DISTINCT FROM expected_identity
   OR candidate_object->>'customerQualifier' IS DISTINCT FROM expected_qualifier
   OR candidate_object->>'customerAgency' IS DISTINCT FROM '260'
   OR nullif(candidate_object->>'customerName','') IS NULL
   OR NOT EXISTS(SELECT FROM public.ediel_business_references br WHERE br.company_id=s.company_id
    AND br.source_message_id=candidate.id AND br.message_family='PRODAT' AND br.message_code='Z01'
    AND br.reference_type='RFF_LI' AND br.reference_value=source_object->>'lineReference') THEN CONTINUE;END IF;
  matches:=matches+1;request_id:=candidate_request.id;original_id:=candidate.id;
  original_wire:=candidate_wire;original_object:=candidate_object;
 END LOOP;
 IF matches<>1 THEN RETURN NULL;END IF;
 SELECT * INTO request FROM public.customer_info_requests WHERE id=request_id;
 SELECT * INTO original FROM public.ediel_messages WHERE id=original_id;
 PERFORM public.ediel_require_source_bytes_available_v1(s.company_id,original.id);
 IF request.grid_owner_id IS NOT NULL AND (
  request.grid_owner_id IS DISTINCT FROM site.grid_owner_id
  OR m.grid_owner_id IS NOT NULL AND m.grid_owner_id IS DISTINCT FROM request.grid_owner_id
  OR original.grid_owner_id IS NOT NULL AND original.grid_owner_id IS DISTINCT FROM request.grid_owner_id)
  THEN RETURN NULL;END IF;
 SELECT count(*) INTO matches FROM public.customer_operation_request_snapshots x
  WHERE x.company_id=s.company_id AND x.operation_id=request.operation_id AND x.customer_id=m.customer_id
   AND x.customer_site_id=m.site_id AND x.request_kind='customer_data_request'
   AND x.request_reference=request.id::text AND x.superseded_at IS NULL;
 IF matches<>1 THEN RETURN NULL;END IF;
 SELECT * INTO snapshot FROM public.customer_operation_request_snapshots x
  WHERE x.company_id=s.company_id AND x.operation_id=request.operation_id AND x.customer_id=m.customer_id
   AND x.customer_site_id=m.site_id AND x.request_kind='customer_data_request'
   AND x.request_reference=request.id::text AND x.superseded_at IS NULL FOR SHARE;
 address_hash:=coalesce(nullif(btrim(site.address_hash),''),lower(concat_ws('|',nullif(btrim(site.street),''),
  nullif(regexp_replace(coalesce(site.postal_code,''),'[^0-9]','','g'),''),nullif(btrim(site.city),''))));
 IF snapshot.site_address_hash IS DISTINCT FROM address_hash OR snapshot.grid_owner_id IS DISTINCT FROM site.grid_owner_id
  OR nullif(original_object->>'installationAddress','') IS NOT NULL
   AND btrim(original_object->>'installationAddress') IS DISTINCT FROM btrim(site.street) THEN RETURN NULL;END IF;

 -- Reuse the genuine private provider receipt reader after READ authorization.
 -- Its historical sender is not requalified against present-day SEND rights.
 receipt:=gridex_ediel_transport.accepted_source_basis_v1(original);
 IF receipt IS NULL OR receipt->>'status' IS DISTINCT FROM 'accepted_projection'
  OR receipt->>'lane' IS DISTINCT FROM 'generic_journal' THEN RETURN NULL;END IF;
 SELECT * INTO dispatch FROM gridex_ediel_transport.attempts a WHERE a.id=(receipt->>'attemptId')::uuid
  AND a.company_id=s.company_id AND a.environment=s.environment AND a.message_id=original.id
  AND a.classification='accepted' AND a.binding->>'originalHash'=original.immutable_payload_hash
  AND a.entered_at IS NOT NULL AND a.observed_at IS NOT NULL
  AND isfinite(a.entered_at) AND isfinite(a.observed_at)
  AND original.immutable_rendered_at<=a.entered_at AND a.entered_at<=a.observed_at
  AND pg_catalog.date_trunc('second',a.observed_at)<=s.source_received_at
  AND a.observed_at=(receipt->>'observedAt')::timestamptz FOR SHARE;
 IF NOT FOUND THEN RETURN NULL;END IF;

 -- Incoming UD fields are intentionally absent from the authority predicate.
 -- The caller parses original C059 bytes and validates reply fields separately.
 RETURN jsonb_build_object('status','z02_address_source_basis','version',1,
  'companyId',s.company_id,'environment',s.environment,'sourceMessageId',m.id,
  'sourcePayloadHash',s.payload_hash,'sourceReceivedAt',s.source_received_at,'sourceRawPayload',s.raw_payload,
  'sourceMessage',to_jsonb(m),'sourceContext',s.received_context,
  'originalMessageId',original.id,'originalPayloadHash',original.immutable_payload_hash,
  'originalRenderedAt',original.immutable_rendered_at,'originalRawPayload',original.raw_payload,
  'originalMessage',to_jsonb(original),'sourceObject',source_object,'originalObject',original_object,
  'request',to_jsonb(request),'requestSnapshot',to_jsonb(snapshot),'customer',to_jsonb(customer),'site',to_jsonb(site),
  'acceptedTransport',to_jsonb(dispatch),'acceptedTransportReceipt',receipt);
END $$;

CREATE OR REPLACE FUNCTION gridex_ediel_inbound_context.derive_before_received_err_response_v1(m public.ediel_messages, p_observed_at timestamp with time zone) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'extensions'
    AS $$
DECLARE tokens jsonb; family text; code text; reason text; reasons jsonb; own_projection jsonb; edition text; role_key text;
 legal_id text; wire_transport text; application text; test_indicator text; legal_qualifier text; legal_count integer;
 c uuid; candidates uuid[]; actor uuid; role text; roles integer; transport_actor uuid; transport_id text;
 profile public.tenant_ediel_profiles%rowtype; relation public.tenant_counterparty_relations%rowtype;
 source public.ediel_messages%rowtype; basis gridex_ediel_inbound_context.receipts%rowtype; facts jsonb;
BEGIN
 IF m.company_id IS NULL OR m.environment NOT IN('test','production') OR m.direction NOT IN('inbound','outbound') THEN RAISE EXCEPTION 'ediel_inbound_legal_context_required'; END IF;
 tokens:=gridex_utilts_binding.wire_tokens_v1(gridex_received_sources.z02_readable_wire_v1(m.raw_payload));
 IF tokens IS NULL OR (SELECT count(*) FROM jsonb_array_elements(tokens) x WHERE x->>'tag'='UNB')<>1 OR (SELECT count(*) FROM jsonb_array_elements(tokens) x WHERE x->>'tag'='UNH')<>1 THEN RAISE EXCEPTION 'ediel_inbound_legal_context_required'; END IF;
 SELECT x#>>'{elements,2,0}' INTO family FROM jsonb_array_elements(tokens) x WHERE x->>'tag'='UNH';
 SELECT x#>>'{elements,1,0}' INTO code FROM jsonb_array_elements(tokens) x WHERE x->>'tag'='BGM';
 SELECT x#>>'{elements,7,0}',coalesce(x#>>'{elements,11,0}',''),x#>>ARRAY['elements',CASE WHEN m.direction='inbound' THEN '3' ELSE '2' END,'0'] INTO application,test_indicator,wire_transport FROM jsonb_array_elements(tokens) x WHERE x->>'tag'='UNB';
 IF test_indicator NOT IN('','1') OR m.environment IS DISTINCT FROM (CASE WHEN test_indicator='1' THEN 'test' ELSE 'production' END) OR nullif(wire_transport,'') IS NULL THEN RAISE EXCEPTION 'ediel_inbound_legal_context_required'; END IF;
 -- An outgoing prescribed ACK inherits the original local recipient's genuine
 -- basis; ordinary E66 receiver roles are never applied to reverse ACK traffic.
 IF m.direction='outbound' AND (family IN('APERAK','CONTRL') OR family='UTILTS' AND code='ERR') THEN
  SELECT * INTO source FROM public.ediel_messages WHERE id=m.related_message_id AND company_id=m.company_id AND environment=m.environment AND direction='inbound' FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'ediel_historical_identity_basis_unavailable'; END IF;
  SELECT * INTO basis FROM gridex_ediel_inbound_context.receipts WHERE source_message_id=source.id;
  IF NOT FOUND OR basis.status<>'ready' OR basis.direction<>'inbound' OR basis.payload_sha256 IS DISTINCT FROM encode(digest(convert_to(source.raw_payload,'UTF8'),'sha256'),'hex') THEN RAISE EXCEPTION 'ediel_historical_identity_basis_unavailable'; END IF;
  IF wire_transport IS DISTINCT FROM basis.context->>'transportEdielId' OR application IS DISTINCT FROM basis.context->>'applicationReference' THEN RAISE EXCEPTION 'ediel_inbound_legal_context_required'; END IF;
  IF family<>'CONTRL' THEN
   legal_qualifier:=CASE WHEN basis.context->>'family'='PRODAT' THEN 'FR' ELSE 'MS' END;
   SELECT count(DISTINCT x#>>'{elements,2,0}'),min(x#>>'{elements,2,0}') INTO legal_count,legal_id FROM jsonb_array_elements(tokens) x WHERE x->>'tag'='NAD' AND x#>>'{elements,1,0}'=legal_qualifier;
   IF legal_count<>1 OR legal_id IS DISTINCT FROM basis.context->>'legalEdielId' THEN RAISE EXCEPTION 'ediel_inbound_legal_context_required'; END IF;
  END IF;
  RETURN basis.context||jsonb_build_object('basisKind','prescribed_outbound_ack','originalSourceMessageId',source.id,'originalSourceHash',basis.payload_sha256,'direction','outbound','wireFamily',family,'wireCode',code);
 END IF;
 IF family NOT IN('PRODAT','UTILTS') OR family IS DISTINCT FROM m.message_family OR code IS DISTINCT FROM m.message_code THEN RAISE EXCEPTION 'ediel_inbound_legal_context_required'; END IF;
 IF family='PRODAT' THEN
  SELECT coalesce(jsonb_agg(DISTINCT cav.token#>>'{elements,1,0}'),'[]') INTO reasons FROM jsonb_array_elements(tokens) WITH ORDINALITY cci(token,n)
   JOIN jsonb_array_elements(tokens) WITH ORDINALITY cav(token,n) ON cav.n=cci.n+1 WHERE cci.token->>'tag'='CCI' AND cci.token#>>'{elements,2,0}'='Z13' AND cav.token->>'tag'='CAV';
  IF jsonb_array_length(reasons)<>1 THEN RAISE EXCEPTION 'ediel_inbound_legal_context_required'; END IF;reason:=reasons->>0;
 END IF;
 SELECT e.source_version,p INTO edition,own_projection FROM (SELECT * FROM gridex_ediel_readiness.source_editions ORDER BY recorded_at DESC,source_version LIMIT 1) e CROSS JOIN LATERAL jsonb_array_elements(e.catalog) p
  WHERE p->>'family'=family AND p->>'code'=code AND p->>'transactionReasonCode' IS NOT DISTINCT FROM reason;
 IF own_projection IS NULL OR own_projection->>'direction' NOT IN(m.direction,'both') OR NOT(coalesce(own_projection->'applicationReferences','[]') ? application) THEN RAISE EXCEPTION 'ediel_inbound_legal_context_required'; END IF;
 role_key:=CASE WHEN m.direction='inbound' THEN 'receiverRoles' ELSE 'senderRoles' END;
 legal_qualifier:=CASE WHEN family='PRODAT' THEN CASE WHEN m.direction='inbound' THEN 'DO' ELSE 'FR' END ELSE CASE WHEN m.direction='inbound' THEN 'MR' ELSE 'MS' END END;
 SELECT count(DISTINCT x#>>'{elements,2,0}'),min(x#>>'{elements,2,0}') INTO legal_count,legal_id FROM jsonb_array_elements(tokens) x WHERE x->>'tag'='NAD' AND x#>>'{elements,1,0}'=legal_qualifier;
 IF legal_count<>1 OR nullif(legal_id,'') IS NULL THEN RAISE EXCEPTION 'ediel_inbound_legal_context_required'; END IF;
 -- The candidate universe is global and evaluated at the observed DB instant,
 -- not at an editable/backdated message/header timestamp.
 SELECT array_agg(DISTINCT i.company_id) INTO candidates FROM public.tenant_actor_identifiers i WHERE i.environment=m.environment AND i.identifier_type='EdielId' AND i.identifier_value=legal_id AND i.valid_from<=p_observed_at AND (i.valid_to IS NULL OR p_observed_at<i.valid_to);
 -- Inbound attribution requires global uniqueness. An authorized outbound
 -- company may share a legal ESCO with another tenant; its OWN profile is still
 -- unique and journal membership is checked by the actual command owner.
 -- Durable global physical reference namespaces prevent source collisions.
 IF m.direction='inbound' THEN
  IF cardinality(candidates) IS DISTINCT FROM 1 OR candidates[1] IS DISTINCT FROM m.company_id THEN RAISE EXCEPTION 'ediel_inbound_legal_context_required'; END IF;
 ELSE
  IF NOT coalesce(m.company_id=ANY(candidates),false) THEN RAISE EXCEPTION 'ediel_inbound_legal_context_required'; END IF;
 END IF;c:=m.company_id;
 PERFORM i.id FROM public.tenant_actor_identifiers i WHERE i.company_id=c AND i.environment=m.environment ORDER BY i.id FOR SHARE;
 IF (SELECT count(DISTINCT(i.actor_id,i.identifier_value)) FROM public.tenant_actor_identifiers i WHERE i.company_id=c AND i.environment=m.environment AND i.identifier_type='EdielId' AND i.valid_from<=p_observed_at AND (i.valid_to IS NULL OR p_observed_at<i.valid_to))<>1 THEN RAISE EXCEPTION 'ediel_inbound_legal_context_required'; END IF;
 SELECT i.actor_id INTO actor FROM public.tenant_actor_identifiers i WHERE i.company_id=c AND i.environment=m.environment AND i.identifier_type='EdielId' AND i.identifier_value=legal_id AND i.valid_from<=p_observed_at AND (i.valid_to IS NULL OR p_observed_at<i.valid_to) LIMIT 1;
 PERFORM p.id FROM public.tenant_ediel_profiles p WHERE p.company_id=c AND p.environment=m.environment ORDER BY p.id FOR SHARE;
 IF (SELECT count(*) FROM public.tenant_ediel_profiles p WHERE p.company_id=c AND p.environment=m.environment AND p.market='electricity' AND p.is_enabled AND p.valid_from<=p_observed_at AND (p.valid_to IS NULL OR p_observed_at<p.valid_to))<>1 THEN RAISE EXCEPTION 'ediel_inbound_legal_context_required'; END IF;
 SELECT * INTO profile FROM public.tenant_ediel_profiles p WHERE p.company_id=c AND p.environment=m.environment AND p.market='electricity' AND p.is_enabled AND p.valid_from<=p_observed_at AND (p.valid_to IS NULL OR p_observed_at<p.valid_to);
 PERFORM r.id FROM public.tenant_actor_roles r WHERE r.company_id=c AND r.environment=m.environment AND r.actor_id=actor ORDER BY r.id FOR SHARE;
 SELECT count(DISTINCT r.role_code),min(r.role_code) INTO roles,role FROM public.tenant_actor_roles r WHERE r.company_id=c AND r.environment=m.environment AND r.actor_id=actor AND r.valid_from<=p_observed_at AND (r.valid_to IS NULL OR p_observed_at<r.valid_to)
  AND (own_projection->role_key ? r.role_code OR own_projection->role_key ? CASE r.role_code WHEN 'electricity_supplier' THEN 'supplier' WHEN 'energy_service_company' THEN 'esco' ELSE r.role_code END);
 IF roles<>1 THEN RAISE EXCEPTION 'ediel_inbound_legal_context_required'; END IF;
 PERFORM r.id FROM public.tenant_counterparty_relations r WHERE r.company_id=c AND r.environment=m.environment AND r.relation_type='ediel_transport_agent' ORDER BY r.id FOR SHARE;
 IF (SELECT count(*) FROM public.tenant_counterparty_relations r WHERE r.company_id=c AND r.environment=m.environment AND r.relation_type='ediel_transport_agent' AND r.is_enabled AND r.valid_from<=p_observed_at AND (r.valid_to IS NULL OR p_observed_at<r.valid_to))>1 THEN RAISE EXCEPTION 'ediel_inbound_legal_context_required'; END IF;
 SELECT * INTO relation FROM public.tenant_counterparty_relations r WHERE r.company_id=c AND r.environment=m.environment AND r.relation_type='ediel_transport_agent' AND r.is_enabled AND r.valid_from<=p_observed_at AND (r.valid_to IS NULL OR p_observed_at<r.valid_to);
 transport_id:=legal_id;transport_actor:=actor;
 IF FOUND THEN
  transport_actor:=relation.counterparty_actor_id;
  PERFORM i.id FROM public.platform_actor_identifiers i WHERE i.actor_id=transport_actor ORDER BY i.id FOR SHARE;
  IF transport_actor=actor OR (SELECT count(DISTINCT i.identifier_value) FROM public.platform_actor_identifiers i WHERE i.actor_id=transport_actor AND i.identifier_type='EdielId' AND (i.valid_from IS NULL OR i.valid_from<=p_observed_at::date) AND (i.valid_to IS NULL OR p_observed_at::date<=i.valid_to))<>1 THEN RAISE EXCEPTION 'ediel_inbound_legal_context_required'; END IF;
  SELECT i.identifier_value INTO transport_id FROM public.platform_actor_identifiers i WHERE i.actor_id=transport_actor AND i.identifier_type='EdielId' AND (i.valid_from IS NULL OR i.valid_from<=p_observed_at::date) AND (i.valid_to IS NULL OR p_observed_at::date<=i.valid_to) LIMIT 1;
 END IF;
 IF transport_id IS DISTINCT FROM wire_transport THEN RAISE EXCEPTION 'ediel_inbound_legal_context_required'; END IF;
 facts:=jsonb_build_object('profile',to_jsonb(profile),'identifiers',(SELECT jsonb_agg(to_jsonb(i) ORDER BY i.id) FROM public.tenant_actor_identifiers i WHERE i.company_id=c AND i.environment=m.environment AND i.actor_id=actor AND i.identifier_type='EdielId' AND i.valid_from<=p_observed_at AND (i.valid_to IS NULL OR p_observed_at<i.valid_to)),
  'roles',(SELECT jsonb_agg(to_jsonb(r) ORDER BY r.id) FROM public.tenant_actor_roles r WHERE r.company_id=c AND r.environment=m.environment AND r.actor_id=actor AND r.role_code=role AND r.valid_from<=p_observed_at AND (r.valid_to IS NULL OR p_observed_at<r.valid_to)),
  'transportRelation',CASE WHEN relation.id IS NULL THEN NULL ELSE to_jsonb(relation) END,'transportIdentifiers',CASE WHEN relation.id IS NULL THEN NULL ELSE (SELECT jsonb_agg(to_jsonb(i) ORDER BY i.id) FROM public.platform_actor_identifiers i WHERE i.actor_id=transport_actor AND i.identifier_type='EdielId' AND (i.valid_from IS NULL OR i.valid_from<=p_observed_at::date) AND (i.valid_to IS NULL OR p_observed_at::date<=i.valid_to)) END);
 RETURN jsonb_build_object('basisKind','observed_source_persistence','companyId',c,'environment',m.environment,'direction',m.direction,'family',family,'code',code,'subtype',own_projection->'subtype','legalActorId',actor,'legalEdielId',legal_id,'actorRole',role,'transportActorId',transport_actor,'transportEdielId',transport_id,'applicationReference',application,'sourceEdition',edition,'canonicalProjection',own_projection,'observedAt',p_observed_at,'sourceReceivedAt',m.message_received_at,'facts',facts);
END $$;

CREATE OR REPLACE FUNCTION gridex_received_sources.validate_prodat_responses_v1(raw text, facts jsonb, facet jsonb) RETURNS boolean
    LANGUAGE plpgsql IMMUTABLE
    SET search_path TO 'pg_catalog'
    AS $_$
DECLARE tokens jsonb:=gridex_utilts_binding.wire_tokens_v1(gridex_received_sources.z02_readable_wire_v1(raw));object jsonb;response jsonb;register_object jsonb;first_line jsonb;line jsonb;indices jsonb;seen integer[]:='{}';idx integer;own_li text;first_end integer;n integer;
BEGIN
 IF tokens IS NULL OR (SELECT count(*) FROM jsonb_array_elements(tokens)t WHERE t->>'tag'='UNH' AND t#>>'{elements,2,0}'='PRODAT')<>1
  OR jsonb_typeof(facet) IS DISTINCT FROM 'object' OR(SELECT array_agg(k ORDER BY k) FROM jsonb_object_keys(facet)k) IS DISTINCT FROM ARRAY['objects','responses','sourcePayloadHash','version']::text[]
  OR facet->'version' IS DISTINCT FROM '1'::jsonb OR facet->>'sourcePayloadHash' IS DISTINCT FROM encode(sha256(convert_to(raw,'UTF8')),'hex')
  OR facts->>'syntaxDecision' IS DISTINCT FROM 'accepted' OR jsonb_typeof(facts->'rulePackEvidence') IS DISTINCT FROM 'object'
  OR facts#>>'{registerValidation,owner}' IS DISTINCT FROM 'validateProdatRegisterPolicy' OR facts#>>'{registerValidation,coverage}' IS DISTINCT FROM 'canonical_register_only'
  OR jsonb_typeof(facet->'objects') IS DISTINCT FROM 'array' OR jsonb_typeof(facet->'responses') IS DISTINCT FROM 'array'
  OR jsonb_array_length(facet->'objects')>8192 OR jsonb_array_length(facet->'responses')>8192 THEN RETURN false;END IF;
 FOR object IN SELECT x FROM jsonb_array_elements(facet->'objects')x LOOP
  IF jsonb_typeof(object) IS DISTINCT FROM 'object' OR(SELECT array_agg(k ORDER BY k) FROM jsonb_object_keys(object)k) IS DISTINCT FROM ARRAY['id','li','lineIndex','outcome','registerLineIndices']::text[]
   OR (object->>'outcome' IN('positive','negative','held')) IS NOT TRUE OR jsonb_typeof(object->'lineIndex') IS DISTINCT FROM 'number'
   OR jsonb_typeof(object->'registerLineIndices') IS DISTINCT FROM 'array' OR jsonb_array_length(object->'registerLineIndices')=0 OR object->'lineIndex' IS DISTINCT FROM object#>'{registerLineIndices,0}' THEN RETURN false;END IF;
  idx:=(object->>'lineIndex')::integer;SELECT t INTO first_line FROM jsonb_array_elements(tokens)t WHERE t->>'tag'='LIN' AND(t->>'index')::integer=idx;
  IF first_line IS NULL OR to_jsonb(nullif(first_line#>>'{elements,3,0}','')) IS DISTINCT FROM nullif(object->'id','null'::jsonb) THEN RETURN false;END IF;
  SELECT min((t->>'index')::integer) INTO first_end FROM jsonb_array_elements(tokens)t WHERE(t->>'index')::integer>idx AND t->>'tag' IN('NAD','LIN','UNT');
  SELECT count(*),min(t#>>'{elements,1,1}') INTO n,own_li FROM jsonb_array_elements(tokens)t WHERE t->>'tag'='RFF' AND t#>>'{elements,1,0}'='LI' AND(t->>'index')::integer>idx AND(t->>'index')::integer<first_end;
  IF n>1 OR to_jsonb(nullif(own_li,'')) IS DISTINCT FROM nullif(object->'li','null'::jsonb) THEN RETURN false;END IF;
  SELECT x INTO register_object FROM jsonb_array_elements(facts#>'{registerValidation,objects}')x WHERE x#>'{registers,0,segmentIndex}'=object->'lineIndex';
  SELECT jsonb_agg(x->'segmentIndex' ORDER BY ord) INTO indices FROM jsonb_array_elements(register_object->'registers') WITH ORDINALITY v(x,ord);
  IF register_object IS NULL OR indices IS DISTINCT FROM object->'registerLineIndices' OR register_object->'objectId' IS DISTINCT FROM object->'id' THEN RETURN false;END IF;
  FOR idx IN SELECT value::text::integer FROM jsonb_array_elements(object->'registerLineIndices') LOOP
   IF idx=ANY(seen) THEN RETURN false;END IF;seen:=array_append(seen,idx);
   SELECT t INTO line FROM jsonb_array_elements(tokens)t WHERE t->>'tag'='LIN' AND(t->>'index')::integer=idx;
   IF line IS NULL OR line#>'{elements,3,0}' IS DISTINCT FROM first_line#>'{elements,3,0}' OR line#>'{elements,3,3}' IS DISTINCT FROM first_line#>'{elements,3,3}' THEN RETURN false;END IF;
  END LOOP;
  IF object->>'outcome'='positive' AND(facts->>'applicationDecision' IS DISTINCT FROM 'accepted' OR facts->>'functionalDecision' IS DISTINCT FROM 'accepted' OR register_object->>'disposition' IS DISTINCT FROM 'accepted') THEN RETURN false;END IF;
 END LOOP;
 IF EXISTS(SELECT FROM jsonb_array_elements(tokens)t WHERE t->>'tag'='LIN' AND NOT((t->>'index')::integer=ANY(seen))) THEN RETURN false;END IF;
 FOR response IN SELECT x FROM jsonb_array_elements(facet->'responses')x LOOP
  IF jsonb_typeof(response) IS DISTINCT FROM 'object' OR(SELECT array_agg(k ORDER BY k) FROM jsonb_object_keys(response)k) IS DISTINCT FROM ARRAY['ercCode','fieldCode','id','li','lineIndex','scope','text']::text[]
   OR (response->>'scope' IN('message','object')) IS NOT TRUE OR jsonb_typeof(response->'ercCode') IS DISTINCT FROM 'string' OR response->>'ercCode'!~'^[0-9]{1,3}$'
   OR jsonb_typeof(response->'text') IS DISTINCT FROM 'string' OR length(response->>'text') NOT BETWEEN 1 AND 512 OR response->>'text'~'[[:cntrl:]]'
   OR (jsonb_typeof(response->'fieldCode') IN('string','null')) IS NOT TRUE THEN RETURN false;END IF;
  IF response->>'scope'='message' THEN IF response->'lineIndex' IS DISTINCT FROM 'null'::jsonb OR response->>'ercCode'='100' THEN RETURN false;END IF;
  ELSE SELECT x INTO object FROM jsonb_array_elements(facet->'objects')x WHERE x->'lineIndex'=response->'lineIndex';
   IF object IS NULL OR object->>'outcome' IS DISTINCT FROM (CASE WHEN response->>'ercCode'='100' THEN 'positive' ELSE 'negative' END) OR object->'id' IS DISTINCT FROM response->'id' OR object->'li' IS DISTINCT FROM response->'li' THEN RETURN false;END IF;
  END IF;
  IF response->>'ercCode'<>'100' AND(facts->>'applicationDecision' IN('rejected','manual_review')) IS NOT TRUE THEN RETURN false;END IF;
 END LOOP;
 IF EXISTS(SELECT FROM jsonb_array_elements(facet->'objects')o WHERE o->>'outcome'<>'held' AND NOT EXISTS(SELECT FROM jsonb_array_elements(facet->'responses')r WHERE r->>'scope'='object' AND r->'lineIndex'=o->'lineIndex'))
  OR(EXISTS(SELECT FROM jsonb_array_elements(facet->'responses')r WHERE r->>'scope'='message') AND EXISTS(SELECT FROM jsonb_array_elements(facet->'responses')r WHERE r->>'scope'='object')) THEN RETURN false;END IF;
 RETURN true;
EXCEPTION WHEN OTHERS THEN RETURN false;
END $_$;

CREATE OR REPLACE FUNCTION gridex_received_sources.append_prodat_validation_v2(p_company_id uuid, p_environment text, p_source_message_id uuid, p_source_payload_hash text, p_facts_text text, p_ignored_fields_text text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$
DECLARE receipt jsonb;fields jsonb;field jsonb;occ jsonb;s gridex_received_sources.sources%rowtype;a gridex_received_sources.validation_assessments%rowtype;tokens jsonb;line jsonb;digest text;
BEGIN
 -- Canonical source admission/whole register scope remain their prior owner.
 -- This transaction adds only the exclusion list from that same invocation.
 receipt:=gridex_received_sources.append_validation(p_company_id,p_environment,p_source_message_id,p_source_payload_hash,p_facts_text);
 SELECT * INTO STRICT a FROM gridex_received_sources.validation_assessments WHERE id=(receipt->>'assessmentId')::uuid AND company_id=p_company_id AND environment=p_environment;
 SELECT * INTO STRICT s FROM gridex_received_sources.sources WHERE source_message_id=p_source_message_id AND company_id=p_company_id AND environment=p_environment;
 IF s.payload_hash IS DISTINCT FROM p_source_payload_hash OR a.source_message_id IS DISTINCT FROM s.source_message_id
  OR a.facts_text IS DISTINCT FROM p_facts_text OR a.facts_hash IS DISTINCT FROM receipt->>'factsHash' THEN RAISE EXCEPTION 'prodat_ignored_same_original_required';END IF;
 IF p_ignored_fields_text IS NOT NULL THEN
  tokens:=gridex_received_sources.closure_wire_tokens_v2(gridex_received_sources.z02_readable_wire_v1(s.raw_payload));
  IF tokens IS NULL OR (SELECT count(*) FROM jsonb_array_elements(tokens) t WHERE t->>'tag'='UNH' AND t#>>'{elements,2,0}'='PRODAT')<>1 THEN RAISE EXCEPTION 'prodat_ignored_same_original_required';END IF;
  IF octet_length(p_ignored_fields_text)>262144 THEN RAISE EXCEPTION 'prodat_ignored_field_budget_exceeded';END IF;fields:=p_ignored_fields_text::jsonb;
  IF jsonb_typeof(fields) IS DISTINCT FROM 'array' OR jsonb_array_length(fields)>8192 OR a.facts_text::jsonb->'registerValidation' IS NULL THEN RAISE EXCEPTION 'prodat_ignored_canonical_scope_required';END IF;
  FOR field IN SELECT value FROM jsonb_array_elements(fields) LOOP
   occ:=field->'occurrence';
   IF jsonb_typeof(field) IS DISTINCT FROM 'object' OR field-ARRAY['fieldNumber','sourceRule','occurrence']<>'{}'::jsonb
    OR field->>'sourceRule' IS DISTINCT FROM 'PRODAT26A:P119' OR nullif(field->>'fieldNumber','') IS NULL
    OR jsonb_typeof(occ) IS DISTINCT FROM 'object' OR (occ->>'scope' IN('header','object','register')) IS NOT TRUE
    OR occ->>'messageReference' IS DISTINCT FROM a.facts_text::jsonb->>'messageReference' THEN RAISE EXCEPTION 'prodat_ignored_field_scope_invalid';END IF;
   IF occ->>'scope'<>'header' THEN
    SELECT t INTO line FROM jsonb_array_elements(tokens) t WHERE t->>'tag'='LIN' AND (SELECT count(*) FROM jsonb_array_elements(tokens) prior WHERE prior->>'tag'='LIN' AND (prior->>'index')::integer<(t->>'index')::integer)=(occ->>'lineIndex')::integer;
    IF line IS NULL OR line#>>'{elements,1,0}' IS DISTINCT FROM occ->>'lineNumber' OR line#>>'{elements,3,0}' IS DISTINCT FROM occ->>'objectId'
     OR line#>>'{elements,3,3}' IS DISTINCT FROM occ->>'identityAgency' THEN RAISE EXCEPTION 'prodat_ignored_field_physical_scope_invalid';END IF;
   END IF;
  END LOOP;
  digest:=encode(sha256(convert_to(p_ignored_fields_text,'UTF8')),'hex');
  INSERT INTO gridex_received_sources.prodat_ignored_field_facets(canonical_assessment_id,company_id,environment,source_message_id,source_payload_hash,fields_text,fields_hash)
   VALUES(a.id,p_company_id,p_environment,s.source_message_id,s.payload_hash,p_ignored_fields_text,digest);
 END IF;
 RETURN receipt||jsonb_build_object('version',2,'ignoredFieldsHash',digest);
END $$;

CREATE OR REPLACE FUNCTION public.gridex_record_prodat_object_validation_v1(p_company_id uuid, p_environment text, p_source_message_id uuid, p_source_payload_hash text, p_assessment_id uuid, p_facts_text text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$
DECLARE m public.ediel_messages%rowtype;c gridex_received_sources.validation_assessments%rowtype;facts jsonb;facet jsonb;own jsonb;scope jsonb;physical jsonb;tokens jsonb;lin jsonb;li text;next_line integer;hash text;existing gridex_received_sources.prodat_object_validation_facets%rowtype;
BEGIN
 SELECT * INTO m FROM public.ediel_messages WHERE id=p_source_message_id AND company_id=p_company_id AND environment=p_environment FOR UPDATE;
 IF NOT FOUND OR m.direction IS DISTINCT FROM 'inbound' OR m.message_family IS DISTINCT FROM 'PRODAT' OR m.message_standard IS DISTINCT FROM 'edifact' OR p_source_payload_hash IS DISTINCT FROM encode(sha256(convert_to(m.raw_payload,'UTF8')),'hex') OR p_facts_text IS NULL OR octet_length(p_facts_text)>262144 THEN RAISE EXCEPTION 'prodat_full_object_original_required';END IF;
 SELECT * INTO c FROM gridex_received_sources.validation_assessments WHERE id=p_assessment_id AND company_id=p_company_id AND environment=p_environment AND source_message_id=m.id AND source_payload_hash=p_source_payload_hash FOR SHARE;
 IF NOT FOUND OR EXISTS(SELECT FROM gridex_received_sources.validation_assessments child WHERE child.previous_assessment_id=c.id) THEN RAISE EXCEPTION 'prodat_full_object_current_assessment_required';END IF;
 PERFORM gridex_ediel_inbound_context.require_v1(p_company_id,m.id);
 facts:=p_facts_text::jsonb;facet:=c.facts_text::jsonb->'registerValidation';tokens:=gridex_received_sources.closure_wire_tokens_v2(gridex_received_sources.z02_readable_wire_v1(m.raw_payload));
 IF NOT facts ?& ARRAY['version','owner','coverage','sharedAccepted','reasonCodes','objects'] OR facts-ARRAY['version','owner','coverage','sharedAccepted','reasonCodes','objects']<>'{}'::jsonb OR facts->'version' IS DISTINCT FROM '1'::jsonb
  OR facts->>'owner' IS DISTINCT FROM 'canonical-full-prodat-object-validation-v1' OR facts->>'coverage' IS DISTINCT FROM 'full_canonical_guide_objects_only'
  OR jsonb_typeof(facts->'sharedAccepted') IS DISTINCT FROM 'boolean' OR (facts->>'sharedAccepted'='true' AND c.facts_text::jsonb->>'syntaxDecision' IS DISTINCT FROM 'accepted')
  OR facts->'reasonCodes' IS DISTINCT FROM c.facts_text::jsonb->'reasonCodes' OR facet->>'owner' IS DISTINCT FROM 'validateProdatRegisterPolicy' OR facet->>'coverage' IS DISTINCT FROM 'canonical_register_only'
  OR jsonb_typeof(facts->'objects') IS DISTINCT FROM 'array' OR jsonb_array_length(facts->'objects') IS DISTINCT FROM jsonb_array_length(facet->'objects') OR jsonb_array_length(facts->'objects') NOT BETWEEN 1 AND 16 THEN RAISE EXCEPTION 'prodat_full_object_canonical_scope_required';END IF;
 FOR own IN SELECT o FROM jsonb_array_elements(facts->'objects') o LOOP
  IF NOT own ?& ARRAY['objectId','identityAgency','messageReference','firstLineIndex','lineItemReference','disposition','reasons','negativeFields'] OR own-ARRAY['objectId','identityAgency','messageReference','firstLineIndex','lineItemReference','disposition','reasons','negativeFields']<>'{}'::jsonb
   OR coalesce(own->>'disposition','') NOT IN('accepted','rejected','unavailable') OR jsonb_typeof(own->'reasons') IS DISTINCT FROM 'array' OR jsonb_typeof(own->'negativeFields') IS DISTINCT FROM 'array' THEN RAISE EXCEPTION 'prodat_full_object_facet_invalid';END IF;
  SELECT o INTO scope FROM jsonb_array_elements(facet->'objects') o WHERE o->'objectId'=own->'objectId' AND o->'identityAgency'=own->'identityAgency' AND o->'messageReference'=own->'messageReference' AND o#>'{registers,0,lineIndex}'=own->'firstLineIndex';
  IF scope IS NULL OR scope->>'messageIndex'<>'0' OR (own->>'disposition'='accepted' AND (facts->>'sharedAccepted'<>'true' OR scope->>'disposition'<>'accepted' OR own->'reasons'<>'[]'::jsonb OR own->'negativeFields'<>'[]'::jsonb)) OR (own->>'disposition'='rejected' AND (jsonb_array_length(own->'negativeFields')=0 OR jsonb_array_length(own->'reasons')=0)) THEN RAISE EXCEPTION 'prodat_full_object_own_decision_required';END IF;
  IF EXISTS(SELECT FROM jsonb_array_elements(own->'reasons') r
   WHERE r#>>'{}'<>'shared_source_not_qualified' AND NOT c.facts_text::jsonb->'reasonCodes' @> jsonb_build_array(r)
   AND NOT coalesce((r#>>'{}'='REGISTER_SCOPE_UNAVAILABLE'
    AND c.facts_text::jsonb->>'syntaxDecision'='accepted' AND c.facts_text::jsonb->>'applicationDecision'='rejected'
    AND facts->'sharedAccepted'='true'::jsonb
    AND own->>'disposition'='unavailable' AND scope->>'disposition'='unavailable'
    AND own->'negativeFields'='["209"]'::jsonb
    AND jsonb_array_length(own->'reasons')=2 AND own->'reasons' @> '["REGISTER_SCOPE_UNAVAILABLE","FIELD_MATRIX_REQUIRED_FIELD_MISSING"]'::jsonb
    AND scope->'reasons'='["REGISTER_SCOPE_UNAVAILABLE"]'::jsonb
    AND c.facts_text::jsonb->'reasonCodes'='["FIELD_MATRIX_REQUIRED_FIELD_MISSING"]'::jsonb
    AND own->'objectId'='null'::jsonb AND own->'identityAgency'='null'::jsonb
    AND scope->'objectId'='null'::jsonb AND scope->'identityAgency'='null'::jsonb
    AND jsonb_array_length(facet->'objects')=1 AND jsonb_array_length(scope->'registers')=1
    AND scope->'messageIndex'='0'::jsonb
    AND (SELECT count(*) FROM jsonb_array_elements(tokens)t WHERE t->>'tag'='LIN')=1
    AND (SELECT count(*) FROM jsonb_array_elements(tokens)t WHERE t->>'tag'='UNH')=1
    AND EXISTS(SELECT FROM jsonb_array_elements(tokens)t WHERE t->>'tag'='LIN'
     AND t->'index'=scope#>'{registers,0,segmentIndex}'
     AND t#>>'{elements,1,0}'=scope#>>'{registers,0,lineNumber}'
     AND (SELECT count(*) FROM jsonb_array_elements(tokens)prior WHERE prior->>'tag'='LIN' AND (prior->>'index')::int<(t->>'index')::int)=(scope#>>'{registers,0,lineIndex}')::int
     AND jsonb_typeof(t#>'{elements,3}')='array'
     AND NOT EXISTS(SELECT FROM jsonb_array_elements_text(t#>'{elements,3}')part WHERE part<>'')
     AND EXISTS(SELECT FROM jsonb_array_elements(tokens)header WHERE header->>'tag'='UNH'
      AND header#>>'{elements,1,0}'=scope->>'messageReference' AND coalesce(header#>>'{elements,1,0}','')<>''))),false))
   THEN RAISE EXCEPTION 'prodat_full_object_reason_changed';END IF;
  -- The canonical LIN number independently binds the full-guide owner to
  -- the stored original. Parser indexes are never caller supplied offsets.
  SELECT t INTO lin FROM jsonb_array_elements(tokens) t WHERE t->>'tag'='LIN' AND t#>>'{elements,1,0}'=scope#>>'{registers,0,lineNumber}';
  physical:=NULL;
  -- A rejected single-LIN original has no accepted fallback. Bind its actual
  -- position twice, independently of the missing sequence or object scalar.
  IF c.facts_text::jsonb->>'applicationDecision'='rejected' AND own->>'disposition'='unavailable'
   AND own->'reasons' ? 'FIELD_MATRIX_REQUIRED_FIELD_MISSING'
   AND own->'negativeFields' ?| ARRAY['314','209']
   AND jsonb_array_length(scope->'registers')=1 AND own->'firstLineIndex'=scope#>'{registers,0,lineIndex}'
   AND scope->'messageIndex'='0'::jsonb
   AND (SELECT count(*) FROM jsonb_array_elements(tokens)t WHERE t->>'tag'='LIN')=1
   AND (SELECT count(*) FROM jsonb_array_elements(tokens)t WHERE t->>'tag'='UNH')=1 THEN
   SELECT t INTO physical FROM jsonb_array_elements(tokens)t WHERE t->>'tag'='LIN'
    AND t->'index'=scope#>'{registers,0,segmentIndex}'
    AND (SELECT count(*) FROM jsonb_array_elements(tokens)prior WHERE prior->>'tag'='LIN' AND (prior->>'index')::int<(t->>'index')::int)=(scope#>>'{registers,0,lineIndex}')::int
    AND EXISTS(SELECT FROM jsonb_array_elements(tokens)header WHERE header->>'tag'='UNH' AND header#>>'{elements,1,0}'=scope->>'messageReference' AND coalesce(header#>>'{elements,1,0}','')<>'');
  END IF;
  IF lin IS NULL AND physical IS NOT NULL AND own->'negativeFields' ? '314'
   AND facts->'sharedAccepted'='false'::jsonb AND scope->>'disposition'='rejected'
   AND scope->'reasons' ? 'PRODAT_REGISTER_STRUCTURE_INVALID'
   AND scope#>'{registers,0,lineNumber}'='null'::jsonb AND nullif(physical#>>'{elements,1,0}','') IS NULL THEN
   lin:=physical;
  END IF;
  IF lin IS NULL OR ((lin#>>'{elements,3,0}' IS DISTINCT FROM own->>'objectId' OR lin#>>'{elements,3,3}' IS DISTINCT FROM own->>'identityAgency') AND NOT (
   physical IS NOT NULL AND lin->'index'=physical->'index' AND own->'negativeFields' ? '209'
   AND scope->>'disposition'='unavailable' AND scope->'reasons' ? 'REGISTER_SCOPE_UNAVAILABLE'
   AND own->'objectId'='null'::jsonb AND own->'identityAgency'='null'::jsonb
   AND scope->'objectId'='null'::jsonb AND scope->'identityAgency'='null'::jsonb
   AND jsonb_typeof(physical#>'{elements,3}')='array'
   AND NOT EXISTS(SELECT FROM jsonb_array_elements_text(physical#>'{elements,3}')part WHERE part<>''))) THEN
   RAISE EXCEPTION 'prodat_full_object_physical_scope_required';
  END IF;
 END LOOP;
 IF (SELECT count(DISTINCT (o->>'objectId',o->>'identityAgency',o->>'firstLineIndex')) FROM jsonb_array_elements(facts->'objects') o)<>jsonb_array_length(facts->'objects') THEN RAISE EXCEPTION 'prodat_full_object_duplicate_scope';END IF;
 hash:=encode(sha256(convert_to(p_facts_text,'UTF8')),'hex');SELECT * INTO existing FROM gridex_received_sources.prodat_object_validation_facets WHERE assessment_id=c.id;
 IF FOUND AND existing.facts_hash IS DISTINCT FROM hash THEN RAISE EXCEPTION 'prodat_full_object_facet_replay_conflict';END IF;
 INSERT INTO gridex_received_sources.prodat_object_validation_facets(assessment_id,company_id,environment,source_message_id,source_payload_hash,facts_text,facts_hash) VALUES(c.id,p_company_id,p_environment,m.id,p_source_payload_hash,p_facts_text,hash) ON CONFLICT DO NOTHING;
 RETURN jsonb_build_object('assessmentId',c.id,'companyId',p_company_id,'environment',p_environment,'sourceMessageId',m.id,'sourcePayloadHash',p_source_payload_hash,'objectFactsHash',hash);
END $$;

CREATE OR REPLACE FUNCTION gridex_ack_authority.wire_v1(p_raw text) RETURNS jsonb
    LANGUAGE plpgsql IMMUTABLE
    SET search_path TO 'pg_catalog'
    AS $_$
DECLARE tokens jsonb:=gridex_utilts_binding.wire_tokens_v1(gridex_received_sources.z02_readable_wire_v1(p_raw));t jsonb;e jsonb;out jsonb:=jsonb_build_object('refs','{}'::jsonb);first_detail integer;family text;legal_sender text;legal_receiver text;erc text;group_index integer:=-1;group_key text;
BEGIN
 IF tokens IS NULL OR EXISTS(SELECT FROM unnest(ARRAY['UNB','UNH','UNT','UNZ']) tag WHERE (SELECT count(*) FROM jsonb_array_elements(tokens) x WHERE x->>'tag'=tag)<>1) THEN RETURN NULL; END IF;
 SELECT min((x->>'index')::integer) INTO first_detail FROM jsonb_array_elements(tokens) x WHERE x->>'tag' IN ('IDE','LIN');
 FOR t IN SELECT x FROM jsonb_array_elements(tokens) x ORDER BY (x->>'index')::integer LOOP
  e:=t->'elements';
  IF t->>'tag'='UNB' THEN out:=out||jsonb_build_object('sender',e->2,'receiver',e->3,'interchange',e#>>'{5,0}','app',e#>>'{7,0}','environment',CASE e#>>'{11,0}' WHEN '1' THEN 'test' ELSE 'production' END);
  ELSIF t->>'tag'='UNH' THEN family:=e#>>'{2,0}';out:=out||jsonb_build_object('family',family,'type',e->2,'unhRef',e#>>'{1,0}','unhIndex',t->'index');
  ELSIF t->>'tag'='UNT' THEN out:=out||jsonb_build_object('untRef',e#>>'{2,0}','untCount',e#>>'{1,0}','untIndex',t->'index');
  ELSIF t->>'tag'='BGM' THEN IF out ? 'code' THEN RETURN NULL; END IF;out:=out||jsonb_build_object('code',e#>>'{1,0}','document',e#>>'{2,0}','function',e#>>'{3,0}');
  ELSIF t->>'tag'='DOC' THEN IF out ? 'docRef' THEN RETURN NULL; END IF;out:=out||jsonb_build_object('docCode',e#>>'{1,0}','docRef',e#>>'{2,0}');
  ELSIF t->>'tag'='UCI' THEN IF out ? 'uciRef' THEN RETURN NULL; END IF;out:=out||jsonb_build_object('uciRef',e#>>'{1,0}','uciSender',e->2,'uciReceiver',e->3,'uciAction',e#>>'{4,0}');
  ELSIF t->>'tag'='UCM' THEN out:=jsonb_set(out,'{ucm}',coalesce(out->'ucm','[]')||jsonb_build_array(e#>>'{1,0}'));
  ELSIF t->>'tag'='IDE' THEN IF e#>>'{1,0}' IS DISTINCT FROM '24' THEN out:=out||jsonb_build_object('ideQualifierInvalid',true); END IF;out:=jsonb_set(out,'{ide}',coalesce(out->'ide','[]')||jsonb_build_array(e#>>'{2,0}'));
  ELSIF t->>'tag'='RFF' THEN out:=jsonb_set(out,ARRAY['refs',e#>>'{1,0}'],coalesce(out#>ARRAY['refs',e#>>'{1,0}'],'[]')||jsonb_build_array(e#>>'{1,1}'));
   IF group_index>=0 AND e#>>'{1,0}' IN ('DM','ACW') THEN
    group_key:=lower(e#>>'{1,0}');out:=jsonb_set(out,ARRAY['ercGroups',group_index::text,group_key],coalesce(out#>ARRAY['ercGroups',group_index::text,group_key],'[]')||jsonb_build_array(e#>>'{1,1}'));END IF;
   IF e#>>'{1,0}' IN ('LI','ACW') AND erc IS NOT NULL THEN out:=jsonb_set(out,'{scopeResults}',coalesce(out->'scopeResults','[]')||jsonb_build_array(jsonb_build_object('qualifier',e#>>'{1,0}','reference',e#>>'{1,1}','outcome',CASE erc WHEN '100' THEN 'positive' ELSE 'negative' END))); END IF;
  ELSIF t->>'tag'='FTX' AND group_index>=0 THEN out:=jsonb_set(out,ARRAY['ercGroups',group_index::text,'texts'],coalesce(out#>ARRAY['ercGroups',group_index::text,'texts'],'[]')||jsonb_build_array(e));
  ELSIF t->>'tag'='NAD' AND (first_detail IS NULL OR (t->>'index')::integer<first_detail) THEN
   legal_sender:=CASE family WHEN 'PRODAT' THEN 'FR' WHEN 'APERAK' THEN CASE out#>>'{type,2}' WHEN '96A' THEN 'FR' ELSE 'MS' END ELSE 'MS' END;
   legal_receiver:=CASE family WHEN 'PRODAT' THEN 'DO' WHEN 'APERAK' THEN CASE out#>>'{type,2}' WHEN '96A' THEN 'DO' ELSE 'MR' END ELSE 'MR' END;
   IF e#>>'{1,0}'=legal_sender THEN IF out ? 'legalSender' THEN RETURN NULL; END IF;out:=out||jsonb_build_object('legalSender',e#>>'{2,0}');
   ELSIF e#>>'{1,0}'=legal_receiver THEN IF out ? 'legalReceiver' THEN RETURN NULL; END IF;out:=out||jsonb_build_object('legalReceiver',e#>>'{2,0}'); END IF;
  ELSIF t->>'tag'='ERC' THEN erc:=e#>>'{1,0}';group_index:=group_index+1;out:=jsonb_set(out,'{ercGroups}',coalesce(out->'ercGroups','[]')||jsonb_build_array(jsonb_build_object('code',erc,'acw','[]'::jsonb,'dm','[]'::jsonb)));out:=jsonb_set(out,'{erc}',coalesce(out->'erc','[]')||jsonb_build_array(e#>>'{1,0}'));
  ELSIF t->>'tag'='STS' AND e#>>'{1,0}'='E01' AND e#>>'{2,0}'='41' THEN out:=out||jsonb_build_object('errStatus',true);
  END IF;
 END LOOP;
 IF out->>'unhRef' IS DISTINCT FROM out->>'untRef' OR out->>'untCount' !~ '^[0-9]+$'
  OR (out->>'untCount')::integer<>(out->>'untIndex')::integer-(out->>'unhIndex')::integer+1
  OR (nullif(out->>'app','') IS NULL AND out->>'family'<>'CONTRL') OR nullif(out#>>'{sender,0}','') IS NULL OR nullif(out#>>'{receiver,0}','') IS NULL THEN RETURN NULL; END IF;
 RETURN out;
EXCEPTION WHEN OTHERS THEN RETURN NULL;
END $_$;

CREATE OR REPLACE FUNCTION gridex_ediel_ack_guide.validate_prodat_planned_v1(p_raw text, p_source_raw text, p_projection jsonb, p_source_objects jsonb) RETURNS boolean
    LANGUAGE plpgsql IMMUTABLE
    SET search_path TO 'pg_catalog'
    AS $$
DECLARE tokens jsonb:=gridex_utilts_binding.wire_tokens_v1(p_raw);original jsonb:=gridex_utilts_binding.wire_tokens_v1(gridex_received_sources.z02_readable_wire_v1(p_source_raw));a jsonb:=gridex_ack_authority.wire_v1(p_raw);s jsonb:=gridex_ack_authority.wire_v1(p_source_raw);cfg jsonb;common jsonb:=p_projection#>'{constraints,common}';is_utilts boolean;first_erc integer;t jsonb;e jsonb;part jsonb;opposite jsonb;group_start integer;group_end integer;g jsonb;erc text;reference text;literal text;label text;dm text[]:='{}';ref_count integer;party_count integer;family text;own_li text;own_object text;source_objects jsonb;matches jsonb;answered text[]:='{}';
BEGIN
 IF tokens IS NULL OR (SELECT count(*) FROM jsonb_array_elements(tokens)x WHERE x->>'tag'='UNH')<>1 THEN RETURN false;END IF;
 SELECT x#>>'{elements,2,0}' INTO family FROM jsonb_array_elements(tokens)x WHERE x->>'tag'='UNH';
 IF family='CONTRL' THEN
  SELECT jsonb_build_object('type',x#>'{elements,2}') INTO a FROM jsonb_array_elements(tokens)x WHERE x->>'tag'='UNH';
  SELECT a||jsonb_build_object('uciRef',x#>>'{elements,1,0}','uciAction',x#>>'{elements,4,0}') INTO a FROM jsonb_array_elements(tokens)x WHERE x->>'tag'='UCI';
 END IF;
 IF family='CONTRL' THEN
  cfg:=p_projection#>'{constraints,CONTRL}';
  IF a#>'{type}'->>0 IS DISTINCT FROM cfg#>>'{technicalProfile,0}' OR a#>'{type}'->>1 IS DISTINCT FROM cfg#>>'{technicalProfile,1}' OR a#>'{type}'->>2 IS DISTINCT FROM cfg#>>'{technicalProfile,2}' OR a#>'{type}'->>3 IS DISTINCT FROM cfg#>>'{technicalProfile,3}' OR (nullif(a#>>'{type,4}','') IS NOT NULL AND a#>>'{type,4}' IS DISTINCT FROM cfg->>'optionalAssociation') OR gridex_ediel_ack_guide.tail_populated_v1(a->'type',5)
   OR EXISTS(SELECT FROM jsonb_array_elements(tokens)x WHERE cfg->'forbiddenSegments' ? (x->>'tag')) OR (SELECT count(*) FROM jsonb_array_elements(tokens)x WHERE x->>'tag'='UCI')<>1 OR nullif(a->>'uciRef','') IS NULL OR length(a->>'uciRef')>(cfg->>'originalUciMax')::int OR NOT coalesce(cfg->'allowedActions' ? (a->>'uciAction'),false) THEN RETURN false;END IF;
  RETURN true; -- Exact source/UCI/endpoint/outcome remain the technical owner.
 END IF;
 IF a IS NULL OR s IS NULL OR original IS NULL OR family<>'APERAK' OR s->>'family' NOT IN('PRODAT','UTILTS') OR NOT coalesce(gridex_ack_authority.source_match_v1(a,s),false) THEN RETURN false;END IF;
 is_utilts:=s->>'family'='UTILTS';cfg:=p_projection#>ARRAY['constraints',s->>'family'];
 IF cfg IS NULL OR a->'type' IS DISTINCT FROM cfg->'technicalProfile' THEN RETURN false;END IF;
 IF is_utilts THEN
  IF NOT cfg->'allowedDocumentStatuses' ? (a->>'code') OR a->>'function' IS DISTINCT FROM cfg->>'messageFunction' OR nullif(a->>'document','') IS NULL OR length(a->>'document')>(cfg->>'documentIdMax')::int OR a#>>'{sender,2}'='PRODAT' OR a#>>'{receiver,2}'='PRODAT' THEN RETURN false;END IF;
 ELSE IF NOT cfg->'allowedFunctions' ? (a->>'function') THEN RETURN false;END IF;END IF;
 SELECT min((x->>'index')::int) INTO first_erc FROM jsonb_array_elements(tokens)x WHERE x->>'tag'='ERC';IF first_erc IS NULL THEN RETURN false;END IF;
 SELECT count(*) INTO party_count FROM jsonb_array_elements(tokens)x WHERE x->>'tag'='DTM' AND x#>>'{elements,1,0}'=common#>>'{documentDate,qualifier}';
 IF party_count<>1 THEN RETURN false;END IF;
 SELECT x->'elements'->1 INTO part FROM jsonb_array_elements(tokens)x WHERE x->>'tag'='DTM' AND x#>>'{elements,1,0}'=common#>>'{documentDate,qualifier}';
 IF part->>2 IS DISTINCT FROM common#>>'{documentDate,format}' OR NOT coalesce(gridex_ediel_ack_guide.date_time_v1(part->>1),false) THEN RETURN false;END IF;
 IF is_utilts AND (SELECT count(*) FROM jsonb_array_elements(tokens)x WHERE x->>'tag'='DTM' AND x#>>'{elements,1,0}'=cfg#>>'{fixedOffset,0}' AND x#>'{elements,1}'=cfg->'fixedOffset')<>1 THEN RETURN false;END IF;
 FOR t IN SELECT x FROM jsonb_array_elements(tokens)x WHERE x->>'tag'='NAD' AND (x->>'index')::int<first_erc LOOP
  e:=t->'elements';reference:=e#>>'{1,0}';
  IF reference IN(CASE WHEN is_utilts THEN 'MS' ELSE 'FR' END,CASE WHEN is_utilts THEN 'MR' ELSE 'DO' END) THEN
   part:=e->2;IF nullif(part->>0,'') IS NULL OR length(part->>0)>35 THEN RETURN false;END IF;
   IF is_utilts THEN IF NOT cfg->'legalAgencies' ? (part->>2) OR (part->>2=cfg->>'svkAgency' AND part->>1 IS DISTINCT FROM cfg->>'svkQualifier') THEN RETURN false;END IF;
   ELSE IF part->>1 IS DISTINCT FROM cfg->>'legalQualifier' OR part->>2 IS DISTINCT FROM cfg->>'legalAgency' OR NOT coalesce(e#>>'{9,0}'~(cfg->>'countryPattern'),false) THEN RETURN false;END IF;END IF;
   SELECT count(*) INTO party_count FROM jsonb_array_elements(tokens)x WHERE x->>'tag'='NAD' AND (x->>'index')::int<first_erc AND x#>>'{elements,1,0}'=reference;IF party_count<>1 THEN RETURN false;END IF;
   SELECT x->'elements' INTO opposite FROM jsonb_array_elements(original)x WHERE x->>'tag'='NAD' AND x#>>'{elements,1,0}'=CASE reference WHEN 'MS' THEN 'MR' WHEN 'MR' THEN 'MS' WHEN 'FR' THEN 'DO' ELSE 'FR' END ORDER BY(x->>'index')::int LIMIT 1;
   IF opposite->2 IS DISTINCT FROM part OR (NOT is_utilts AND opposite#>>'{9,0}' IS DISTINCT FROM e#>>'{9,0}') THEN RETURN false;END IF;
  END IF;
 END LOOP;
 IF NOT is_utilts THEN
  source_objects:=p_source_objects;
 END IF;
 FOR t IN SELECT x FROM jsonb_array_elements(tokens)x WHERE x->>'tag'='ERC' ORDER BY(x->>'index')::int LOOP
  group_start:=(t->>'index')::int;SELECT min((x->>'index')::int) INTO group_end FROM jsonb_array_elements(tokens)x WHERE (x->>'index')::int>group_start AND x->>'tag' IN('ERC','UNT','UNZ');
  e:=t->'elements';erc:=e#>>'{1,0}';
  IF NOT cfg->'allowedErc' ? erc OR nullif(e#>>'{1,1}','') IS NOT NULL OR e#>>'{1,2}' IS DISTINCT FROM cfg->>'agency' OR gridex_ediel_ack_guide.tail_populated_v1(e->1,3) THEN RETURN false;END IF;
  IF (is_utilts AND ((a->>'code'='312' AND erc<>'100') OR (a->>'code'='313' AND erc='100'))) OR (NOT is_utilts AND a->>'function'='27' AND erc='100') THEN RETURN false;END IF;
  SELECT count(*) INTO party_count FROM jsonb_array_elements(tokens)x WHERE x->>'tag'='FTX' AND (x->>'index')::int>group_start AND (x->>'index')::int<group_end;IF party_count<>1 THEN RETURN false;END IF;
  SELECT x->'elements' INTO e FROM jsonb_array_elements(tokens)x WHERE x->>'tag'='FTX' AND (x->>'index')::int=group_start+1;IF e IS NULL OR e#>>'{1,0}' IS DISTINCT FROM cfg->>'textQualifier' OR gridex_ediel_ack_guide.tail_populated_v1(e->2,0) OR gridex_ediel_ack_guide.tail_populated_v1(e->4,1) OR gridex_ediel_ack_guide.tail_populated_v1(e->5,0) OR gridex_ediel_ack_guide.tail_populated_v1(e->6,0) THEN RETURN false;END IF;
  literal:=e#>>'{4,0}';reference:=e#>>'{3,0}';IF nullif(literal,'') IS NULL OR length(literal)>(cfg->>'textMax')::int THEN RETURN false;END IF;
  IF erc='100' THEN IF literal IS DISTINCT FROM common->>'positiveText' OR gridex_ediel_ack_guide.tail_populated_v1(e->3,0) THEN RETURN false;END IF;
  ELSE
   IF nullif(reference,'') IS NULL OR length(reference)>(cfg->>'fieldReferenceMax')::int OR nullif(e#>>'{3,1}','') IS NOT NULL OR e#>>'{3,2}' IS DISTINCT FROM cfg->>'agency' OR gridex_ediel_ack_guide.tail_populated_v1(e->3,3) THEN RETURN false;END IF;
   IF is_utilts THEN IF (erc='41' AND literal IS DISTINCT FROM cfg->>'missingText') OR (erc='42' AND literal!~(cfg->>'invalidTextPattern')) THEN RETURN false;END IF;
   ELSE
    label:=cfg#>>ARRAY['fieldLabels',reference];
    IF erc IN('41','42') AND label IS NULL THEN RETURN false;END IF;
    IF erc='40' AND (cfg#>>ARRAY['applicationTexts',reference] IS NULL OR literal IS DISTINCT FROM cfg#>>ARRAY['applicationTexts',reference]) THEN RETURN false;END IF;
    IF erc='41' AND literal<>label||(cfg->>'missingSuffix') AND left(literal,length(label||(cfg->>'missingCustomerPrefix')))<>label||(cfg->>'missingCustomerPrefix') THEN RETURN false;END IF;
    IF erc='42' AND (left(literal,length((cfg->>'invalidPrefix')||label||' '))<>(cfg->>'invalidPrefix')||label||' ' OR length(literal)<=length((cfg->>'invalidPrefix')||label||' ')) THEN RETURN false;END IF;
   END IF;
  END IF;
  IF is_utilts THEN
   SELECT count(*),min(x#>>'{elements,1,1}') INTO ref_count,reference FROM jsonb_array_elements(tokens)x WHERE x->>'tag'='RFF' AND x#>>'{elements,1,0}'='DM' AND (x->>'index')::int>group_start AND (x->>'index')::int<group_end;
   IF ref_count<>1 OR nullif(reference,'') IS NULL OR length(reference)>(cfg->>'ownDmMax')::int OR reference=ANY(dm) THEN RETURN false;END IF;dm:=array_append(dm,reference);
   SELECT count(*),min(x#>>'{elements,1,1}') INTO ref_count,reference FROM jsonb_array_elements(tokens)x WHERE x->>'tag'='RFF' AND x#>>'{elements,1,0}'='ACW' AND (x->>'index')::int>group_start AND (x->>'index')::int<group_end;
   IF ref_count>1 OR (ref_count=1 AND (nullif(reference,'') IS NULL OR length(reference)>(cfg->>'originalAcwMax')::int)) OR (erc='100' AND ref_count<>1) THEN RETURN false;END IF;
  ELSE
   SELECT count(*),min(x#>>'{elements,1,1}') INTO ref_count,own_li FROM jsonb_array_elements(tokens)x WHERE x->>'tag'='RFF' AND x#>>'{elements,1,0}'='LI' AND (x->>'index')::int>group_start AND (x->>'index')::int<group_end;
   IF ref_count>1 OR (erc='100' AND ref_count<>1) OR (ref_count=1 AND (nullif(own_li,'') IS NULL OR length(own_li)>35)) THEN RETURN false;END IF;
   SELECT count(*),min(x#>>'{elements,1,1}') INTO ref_count,own_object FROM jsonb_array_elements(tokens)x WHERE x->>'tag'='RFF' AND x#>>'{elements,1,0}'='Z07' AND (x->>'index')::int>group_start AND (x->>'index')::int<group_end;
   IF ref_count>1 OR (ref_count=1 AND (nullif(own_object,'') IS NULL OR length(own_object)>25)) THEN RETURN false;END IF;
   IF NOT (a->>'function'='27' AND own_li IS NULL AND own_object IS NULL) THEN
    SELECT jsonb_agg(x) INTO matches FROM jsonb_array_elements(source_objects)x WHERE CASE WHEN own_li IS NOT NULL THEN x->>'li'=own_li ELSE x->>'id'=own_object END;
    IF jsonb_array_length(coalesce(matches,'[]'))<>1 OR matches#>>'{0,li}' IS DISTINCT FROM own_li OR (nullif(matches#>>'{0,id}','') IS NOT NULL AND matches#>>'{0,id}' IS DISTINCT FROM own_object AND NOT(erc='100' AND s->>'code'='Z13')) THEN RETURN false;END IF;
    answered:=array_append(answered,coalesce(matches#>>'{0,id}','')||'|'||coalesce(matches#>>'{0,li}',''));
   END IF;
  END IF;
 END LOOP;
 -- P original pp85-87 allows several APERAKs for one multi-object source. Own tuple completeness is checked by the protected response owner.
 RETURN true;
EXCEPTION WHEN OTHERS THEN RETURN false;
END $$;

CREATE OR REPLACE FUNCTION gridex_ediel_ack_guide.prodat_outcomes_v1(raw text, source_raw text) RETURNS jsonb
    LANGUAGE plpgsql IMMUTABLE
    SET search_path TO 'pg_catalog'
    AS $$
DECLARE a jsonb:=gridex_ack_authority.wire_v1(raw);s jsonb:=gridex_ack_authority.wire_v1(source_raw);tokens jsonb:=gridex_utilts_binding.wire_tokens_v1(raw);original jsonb:=gridex_utilts_binding.wire_tokens_v1(gridex_received_sources.z02_readable_wire_v1(source_raw));t jsonb;g jsonb;source_objects jsonb;matches jsonb;result jsonb:='[]';group_end integer;own_li text;own_object text;erc_index integer:=0;outcome text;
BEGIN
 IF a IS NULL OR s IS NULL OR a->>'family'<>'APERAK' OR a#>>'{type,2}'<>'96A' OR a#>>'{type,4}'<>'E2SE6A' OR s->>'family'<>'PRODAT' OR NOT coalesce(gridex_ack_authority.source_match_v1(a,s),false) THEN RAISE EXCEPTION 'ediel_prodat_ack_physical_scope_required';END IF;
 IF a->>'function'='27' THEN
  IF jsonb_array_length(coalesce(a->'erc','[]'))=0 OR EXISTS(SELECT FROM jsonb_array_elements_text(a->'erc')e WHERE e='100') THEN RAISE EXCEPTION 'ediel_prodat_ack_physical_scope_required';END IF;
  RETURN jsonb_build_array(jsonb_build_object('scope','message','reference',coalesce(s->>'document',''),'physicalReference',jsonb_build_object('documentId',s->>'document'),'outcome','negative'));
 END IF;
 IF a->>'function' IS DISTINCT FROM '34' THEN RAISE EXCEPTION 'ediel_prodat_ack_physical_scope_required';END IF;
 SELECT coalesce(jsonb_agg(object),'[]') INTO source_objects FROM (
  SELECT jsonb_build_object('lineIndex',(lin->>'index')::int,'id',lin#>>'{elements,3,0}','li',(SELECT min(r#>>'{elements,1,1}') FROM jsonb_array_elements(original)r WHERE r->>'tag'='RFF' AND r#>>'{elements,1,0}'='LI' AND (r->>'index')::int>(lin->>'index')::int AND (r->>'index')::int<coalesce((SELECT min((n->>'index')::int) FROM jsonb_array_elements(original)n WHERE n->>'tag' IN('LIN','UNT') AND (n->>'index')::int>(lin->>'index')::int),2147483647))) object FROM jsonb_array_elements(original)lin WHERE lin->>'tag'='LIN')objects;
 IF EXISTS(SELECT FROM jsonb_array_elements(original)lin WHERE lin->>'tag'='LIN' AND (SELECT count(*) FROM jsonb_array_elements(original)r WHERE r->>'tag'='RFF' AND r#>>'{elements,1,0}'='LI' AND(r->>'index')::int>(lin->>'index')::int AND(r->>'index')::int<coalesce((SELECT min((n->>'index')::int) FROM jsonb_array_elements(original)n WHERE n->>'tag' IN('LIN','UNT') AND(n->>'index')::int>(lin->>'index')::int),2147483647))>1) THEN RAISE EXCEPTION 'ediel_prodat_ack_physical_scope_required';END IF;
 FOR t IN SELECT x FROM jsonb_array_elements(tokens)x WHERE x->>'tag'='ERC' ORDER BY(x->>'index')::int LOOP
  SELECT min((x->>'index')::int) INTO group_end FROM jsonb_array_elements(tokens)x WHERE(x->>'index')::int>(t->>'index')::int AND x->>'tag' IN('ERC','UNT','UNZ');
  IF EXISTS(SELECT FROM jsonb_array_elements(tokens)x WHERE x->>'tag'='RFF' AND x#>>'{elements,1,0}' IN('LI','Z07') AND(x->>'index')::int>(t->>'index')::int AND(x->>'index')::int<group_end GROUP BY x#>>'{elements,1,0}' HAVING count(*)>1) THEN RAISE EXCEPTION 'ediel_prodat_ack_physical_scope_required';END IF;
  SELECT min(x#>>'{elements,1,1}') INTO own_li FROM jsonb_array_elements(tokens)x WHERE x->>'tag'='RFF' AND x#>>'{elements,1,0}'='LI' AND(x->>'index')::int>(t->>'index')::int AND(x->>'index')::int<group_end;
  SELECT min(x#>>'{elements,1,1}') INTO own_object FROM jsonb_array_elements(tokens)x WHERE x->>'tag'='RFF' AND x#>>'{elements,1,0}'='Z07' AND(x->>'index')::int>(t->>'index')::int AND(x->>'index')::int<group_end;
  SELECT jsonb_agg(x) INTO matches FROM jsonb_array_elements(source_objects)x WHERE CASE WHEN own_li IS NOT NULL THEN x->>'li'=own_li ELSE x->>'id'=own_object END AND(own_object IS NULL OR x->>'id'=own_object);
  IF jsonb_array_length(coalesce(matches,'[]'))<>1 THEN RAISE EXCEPTION 'ediel_prodat_ack_physical_scope_required';END IF;
  -- Outcome is the existing native wire owner's own ERC ordinal projection.
  -- No national error code or field label is selected or inferred here.
  IF a->'erc'->>erc_index IS DISTINCT FROM t#>>'{elements,1,0}' THEN RAISE EXCEPTION 'ediel_prodat_ack_physical_scope_required';END IF;
  outcome:=CASE WHEN a->'erc'->>erc_index='100' THEN 'positive' ELSE 'negative' END;erc_index:=erc_index+1;
  g:=jsonb_build_object('scope','object','reference',matches#>>'{0,lineIndex}','physicalReference',matches->0,'outcome',outcome);result:=result||jsonb_build_array(g);
 END LOOP;
 IF jsonb_array_length(result)=0 OR EXISTS(SELECT FROM jsonb_array_elements(result)x GROUP BY x->>'scope',x->>'reference' HAVING count(DISTINCT x->>'outcome')<>1) THEN RAISE EXCEPTION 'ediel_prodat_ack_contradictory_own_outcome';END IF;
 SELECT jsonb_agg(x ORDER BY x->>'reference') INTO result FROM(SELECT DISTINCT x FROM jsonb_array_elements(result)x)unique_scopes;RETURN result;
END $$;

CREATE OR REPLACE FUNCTION gridex_ediel_ack_guide.validate_before_registered_responses_v1(p_raw text, p_source_raw text, p_projection jsonb) RETURNS boolean
    LANGUAGE plpgsql IMMUTABLE
    SET search_path TO 'pg_catalog'
    AS $$
DECLARE tokens jsonb:=gridex_utilts_binding.wire_tokens_v1(p_raw);original jsonb:=gridex_utilts_binding.wire_tokens_v1(gridex_received_sources.z02_readable_wire_v1(p_source_raw));a jsonb:=gridex_ack_authority.wire_v1(p_raw);s jsonb:=gridex_ack_authority.wire_v1(p_source_raw);cfg jsonb;common jsonb:=p_projection#>'{constraints,common}';is_utilts boolean;first_erc integer;t jsonb;e jsonb;part jsonb;opposite jsonb;group_start integer;group_end integer;g jsonb;erc text;reference text;literal text;label text;dm text[]:='{}';ref_count integer;party_count integer;family text;own_li text;own_object text;source_objects jsonb;matches jsonb;answered text[]:='{}';
BEGIN
 IF tokens IS NULL OR (SELECT count(*) FROM jsonb_array_elements(tokens)x WHERE x->>'tag'='UNH')<>1 THEN RETURN false;END IF;
 SELECT x#>>'{elements,2,0}' INTO family FROM jsonb_array_elements(tokens)x WHERE x->>'tag'='UNH';
 IF family='CONTRL' THEN
  SELECT jsonb_build_object('type',x#>'{elements,2}') INTO a FROM jsonb_array_elements(tokens)x WHERE x->>'tag'='UNH';
  SELECT a||jsonb_build_object('uciRef',x#>>'{elements,1,0}','uciAction',x#>>'{elements,4,0}') INTO a FROM jsonb_array_elements(tokens)x WHERE x->>'tag'='UCI';
 END IF;
 IF family='CONTRL' THEN
  cfg:=p_projection#>'{constraints,CONTRL}';
  IF a#>'{type}'->>0 IS DISTINCT FROM cfg#>>'{technicalProfile,0}' OR a#>'{type}'->>1 IS DISTINCT FROM cfg#>>'{technicalProfile,1}' OR a#>'{type}'->>2 IS DISTINCT FROM cfg#>>'{technicalProfile,2}' OR a#>'{type}'->>3 IS DISTINCT FROM cfg#>>'{technicalProfile,3}' OR (nullif(a#>>'{type,4}','') IS NOT NULL AND a#>>'{type,4}' IS DISTINCT FROM cfg->>'optionalAssociation') OR gridex_ediel_ack_guide.tail_populated_v1(a->'type',5)
   OR EXISTS(SELECT FROM jsonb_array_elements(tokens)x WHERE cfg->'forbiddenSegments' ? (x->>'tag')) OR (SELECT count(*) FROM jsonb_array_elements(tokens)x WHERE x->>'tag'='UCI')<>1 OR nullif(a->>'uciRef','') IS NULL OR length(a->>'uciRef')>(cfg->>'originalUciMax')::int OR NOT coalesce(cfg->'allowedActions' ? (a->>'uciAction'),false) THEN RETURN false;END IF;
  RETURN true; -- Exact source/UCI/endpoint/outcome remain the technical owner.
 END IF;
 IF a IS NULL OR s IS NULL OR original IS NULL OR family<>'APERAK' OR s->>'family' NOT IN('PRODAT','UTILTS') OR NOT coalesce(gridex_ack_authority.source_match_v1(a,s),false) THEN RETURN false;END IF;
 is_utilts:=s->>'family'='UTILTS';cfg:=p_projection#>ARRAY['constraints',s->>'family'];
 IF cfg IS NULL OR a->'type' IS DISTINCT FROM cfg->'technicalProfile' THEN RETURN false;END IF;
 IF is_utilts THEN
  IF NOT cfg->'allowedDocumentStatuses' ? (a->>'code') OR a->>'function' IS DISTINCT FROM cfg->>'messageFunction' OR nullif(a->>'document','') IS NULL OR length(a->>'document')>(cfg->>'documentIdMax')::int OR a#>>'{sender,2}'='PRODAT' OR a#>>'{receiver,2}'='PRODAT' THEN RETURN false;END IF;
 ELSE IF NOT cfg->'allowedFunctions' ? (a->>'function') THEN RETURN false;END IF;END IF;
 SELECT min((x->>'index')::int) INTO first_erc FROM jsonb_array_elements(tokens)x WHERE x->>'tag'='ERC';IF first_erc IS NULL THEN RETURN false;END IF;
 SELECT count(*) INTO party_count FROM jsonb_array_elements(tokens)x WHERE x->>'tag'='DTM' AND x#>>'{elements,1,0}'=common#>>'{documentDate,qualifier}';
 IF party_count<>1 THEN RETURN false;END IF;
 SELECT x->'elements'->1 INTO part FROM jsonb_array_elements(tokens)x WHERE x->>'tag'='DTM' AND x#>>'{elements,1,0}'=common#>>'{documentDate,qualifier}';
 IF part->>2 IS DISTINCT FROM common#>>'{documentDate,format}' OR NOT coalesce(gridex_ediel_ack_guide.date_time_v1(part->>1),false) THEN RETURN false;END IF;
 IF is_utilts AND (SELECT count(*) FROM jsonb_array_elements(tokens)x WHERE x->>'tag'='DTM' AND x#>>'{elements,1,0}'=cfg#>>'{fixedOffset,0}' AND x#>'{elements,1}'=cfg->'fixedOffset')<>1 THEN RETURN false;END IF;
 FOR t IN SELECT x FROM jsonb_array_elements(tokens)x WHERE x->>'tag'='NAD' AND (x->>'index')::int<first_erc LOOP
  e:=t->'elements';reference:=e#>>'{1,0}';
  IF reference IN(CASE WHEN is_utilts THEN 'MS' ELSE 'FR' END,CASE WHEN is_utilts THEN 'MR' ELSE 'DO' END) THEN
   part:=e->2;IF nullif(part->>0,'') IS NULL OR length(part->>0)>35 THEN RETURN false;END IF;
   IF is_utilts THEN IF NOT cfg->'legalAgencies' ? (part->>2) OR (part->>2=cfg->>'svkAgency' AND part->>1 IS DISTINCT FROM cfg->>'svkQualifier') THEN RETURN false;END IF;
   ELSE IF part->>1 IS DISTINCT FROM cfg->>'legalQualifier' OR part->>2 IS DISTINCT FROM cfg->>'legalAgency' OR NOT coalesce(e#>>'{9,0}'~(cfg->>'countryPattern'),false) THEN RETURN false;END IF;END IF;
   SELECT count(*) INTO party_count FROM jsonb_array_elements(tokens)x WHERE x->>'tag'='NAD' AND (x->>'index')::int<first_erc AND x#>>'{elements,1,0}'=reference;IF party_count<>1 THEN RETURN false;END IF;
   SELECT x->'elements' INTO opposite FROM jsonb_array_elements(original)x WHERE x->>'tag'='NAD' AND x#>>'{elements,1,0}'=CASE reference WHEN 'MS' THEN 'MR' WHEN 'MR' THEN 'MS' WHEN 'FR' THEN 'DO' ELSE 'FR' END ORDER BY(x->>'index')::int LIMIT 1;
   IF opposite->2 IS DISTINCT FROM part OR (NOT is_utilts AND opposite#>>'{9,0}' IS DISTINCT FROM e#>>'{9,0}') THEN RETURN false;END IF;
  END IF;
 END LOOP;
 IF NOT is_utilts THEN
  SELECT coalesce(jsonb_agg(DISTINCT object),'[]') INTO source_objects FROM (
   SELECT jsonb_build_object('id',lin#>>'{elements,3,0}','li',(SELECT min(r#>>'{elements,1,1}') FROM jsonb_array_elements(original)r WHERE r->>'tag'='RFF' AND r#>>'{elements,1,0}'='LI' AND (r->>'index')::int>(lin->>'index')::int AND (r->>'index')::int<coalesce((SELECT min((n->>'index')::int) FROM jsonb_array_elements(original)n WHERE n->>'tag' IN('LIN','UNT') AND (n->>'index')::int>(lin->>'index')::int),2147483647))) object
   FROM jsonb_array_elements(original)lin WHERE lin->>'tag'='LIN') objects;
 END IF;
 FOR t IN SELECT x FROM jsonb_array_elements(tokens)x WHERE x->>'tag'='ERC' ORDER BY(x->>'index')::int LOOP
  group_start:=(t->>'index')::int;SELECT min((x->>'index')::int) INTO group_end FROM jsonb_array_elements(tokens)x WHERE (x->>'index')::int>group_start AND x->>'tag' IN('ERC','UNT','UNZ');
  e:=t->'elements';erc:=e#>>'{1,0}';
  IF NOT cfg->'allowedErc' ? erc OR nullif(e#>>'{1,1}','') IS NOT NULL OR e#>>'{1,2}' IS DISTINCT FROM cfg->>'agency' OR gridex_ediel_ack_guide.tail_populated_v1(e->1,3) THEN RETURN false;END IF;
  IF (is_utilts AND ((a->>'code'='312' AND erc<>'100') OR (a->>'code'='313' AND erc='100'))) OR (NOT is_utilts AND a->>'function'='27' AND erc='100') THEN RETURN false;END IF;
  SELECT count(*) INTO party_count FROM jsonb_array_elements(tokens)x WHERE x->>'tag'='FTX' AND (x->>'index')::int>group_start AND (x->>'index')::int<group_end;IF party_count<>1 THEN RETURN false;END IF;
  SELECT x->'elements' INTO e FROM jsonb_array_elements(tokens)x WHERE x->>'tag'='FTX' AND (x->>'index')::int=group_start+1;IF e IS NULL OR e#>>'{1,0}' IS DISTINCT FROM cfg->>'textQualifier' OR gridex_ediel_ack_guide.tail_populated_v1(e->2,0) OR gridex_ediel_ack_guide.tail_populated_v1(e->4,1) OR gridex_ediel_ack_guide.tail_populated_v1(e->5,0) OR gridex_ediel_ack_guide.tail_populated_v1(e->6,0) THEN RETURN false;END IF;
  literal:=e#>>'{4,0}';reference:=e#>>'{3,0}';IF nullif(literal,'') IS NULL OR length(literal)>(cfg->>'textMax')::int THEN RETURN false;END IF;
  IF erc='100' THEN IF literal IS DISTINCT FROM common->>'positiveText' OR gridex_ediel_ack_guide.tail_populated_v1(e->3,0) THEN RETURN false;END IF;
  ELSE
   IF nullif(reference,'') IS NULL OR length(reference)>(cfg->>'fieldReferenceMax')::int OR nullif(e#>>'{3,1}','') IS NOT NULL OR e#>>'{3,2}' IS DISTINCT FROM cfg->>'agency' OR gridex_ediel_ack_guide.tail_populated_v1(e->3,3) THEN RETURN false;END IF;
   IF is_utilts THEN IF (erc='41' AND literal IS DISTINCT FROM cfg->>'missingText') OR (erc='42' AND literal!~(cfg->>'invalidTextPattern')) THEN RETURN false;END IF;
   ELSE
    label:=cfg#>>ARRAY['fieldLabels',reference];
    IF erc IN('41','42') AND label IS NULL THEN RETURN false;END IF;
    IF erc='40' AND (cfg#>>ARRAY['applicationTexts',reference] IS NULL OR literal IS DISTINCT FROM cfg#>>ARRAY['applicationTexts',reference]) THEN RETURN false;END IF;
    IF erc='41' AND literal<>label||(cfg->>'missingSuffix') AND left(literal,length(label||(cfg->>'missingCustomerPrefix')))<>label||(cfg->>'missingCustomerPrefix') THEN RETURN false;END IF;
    IF erc='42' AND (left(literal,length((cfg->>'invalidPrefix')||label||' '))<>(cfg->>'invalidPrefix')||label||' ' OR length(literal)<=length((cfg->>'invalidPrefix')||label||' ')) THEN RETURN false;END IF;
   END IF;
  END IF;
  IF is_utilts THEN
   SELECT count(*),min(x#>>'{elements,1,1}') INTO ref_count,reference FROM jsonb_array_elements(tokens)x WHERE x->>'tag'='RFF' AND x#>>'{elements,1,0}'='DM' AND (x->>'index')::int>group_start AND (x->>'index')::int<group_end;
   IF ref_count<>1 OR nullif(reference,'') IS NULL OR length(reference)>(cfg->>'ownDmMax')::int OR reference=ANY(dm) THEN RETURN false;END IF;dm:=array_append(dm,reference);
   SELECT count(*),min(x#>>'{elements,1,1}') INTO ref_count,reference FROM jsonb_array_elements(tokens)x WHERE x->>'tag'='RFF' AND x#>>'{elements,1,0}'='ACW' AND (x->>'index')::int>group_start AND (x->>'index')::int<group_end;
   IF ref_count>1 OR (ref_count=1 AND (nullif(reference,'') IS NULL OR length(reference)>(cfg->>'originalAcwMax')::int)) OR (erc='100' AND ref_count<>1) THEN RETURN false;END IF;
  ELSE
   SELECT count(*),min(x#>>'{elements,1,1}') INTO ref_count,own_li FROM jsonb_array_elements(tokens)x WHERE x->>'tag'='RFF' AND x#>>'{elements,1,0}'='LI' AND (x->>'index')::int>group_start AND (x->>'index')::int<group_end;
   IF ref_count>1 OR (erc='100' AND ref_count<>1) OR (ref_count=1 AND (nullif(own_li,'') IS NULL OR length(own_li)>35)) THEN RETURN false;END IF;
   SELECT count(*),min(x#>>'{elements,1,1}') INTO ref_count,own_object FROM jsonb_array_elements(tokens)x WHERE x->>'tag'='RFF' AND x#>>'{elements,1,0}'='Z07' AND (x->>'index')::int>group_start AND (x->>'index')::int<group_end;
   IF ref_count>1 OR (ref_count=1 AND (nullif(own_object,'') IS NULL OR length(own_object)>25)) THEN RETURN false;END IF;
   IF NOT (a->>'function'='27' AND own_li IS NULL AND own_object IS NULL) THEN
    SELECT jsonb_agg(x) INTO matches FROM jsonb_array_elements(source_objects)x WHERE CASE WHEN own_li IS NOT NULL THEN x->>'li'=own_li ELSE x->>'id'=own_object END;
    IF jsonb_array_length(coalesce(matches,'[]'))<>1 OR matches#>>'{0,li}' IS DISTINCT FROM own_li OR (nullif(matches#>>'{0,id}','') IS NOT NULL AND matches#>>'{0,id}' IS DISTINCT FROM own_object AND NOT(erc='100' AND s->>'code'='Z13')) THEN RETURN false;END IF;
    answered:=array_append(answered,coalesce(matches#>>'{0,id}','')||'|'||coalesce(matches#>>'{0,li}',''));
   END IF;
  END IF;
 END LOOP;
 IF NOT is_utilts AND a->>'function'='34' AND EXISTS(SELECT FROM jsonb_array_elements(source_objects)x WHERE NOT(coalesce(x->>'id','')||'|'||coalesce(x->>'li','')=ANY(answered))) THEN RETURN false;END IF;
 RETURN true;
EXCEPTION WHEN OTHERS THEN RETURN false;
END $$;

CREATE OR REPLACE FUNCTION gridex_ediel_duplicate_responses.require_wire_v1(raw text, source_raw text, projection jsonb) RETURNS void
    LANGUAGE plpgsql
    SET search_path TO 'pg_catalog'
    AS $_$
DECLARE tokens jsonb:=gridex_received_sources.closure_wire_tokens_v2(raw);src jsonb:=gridex_received_sources.closure_wire_tokens_v2(gridex_received_sources.z02_readable_wire_v1(source_raw));tags text[];missing boolean;mixed boolean;BEGIN
 IF gridex_ediel_ack_guide.validate_v1(raw,source_raw,projection) IS NOT TRUE THEN RAISE EXCEPTION 'ediel_duplicate_native_103_wire_required';END IF;
 PERFORM gridex_ediel_ack_guide.require_fresh_ack_envelope_v1(raw,'APERAK');
 SELECT array_agg(x->>'tag' ORDER BY(x->>'index')::int) INTO tags FROM jsonb_array_elements(tokens)x;
 -- Strict complete D96A producer subset: SG1 ACW before SG2 legal NAD; one or
 -- more SG3 ERC+FTX, each with at most two SG4 RFF (P 26.A r4 s. 97).
 IF array_to_string(tags,',') !~ '^UNB,UNH,BGM,DTM,DTM,RFF,NAD,NAD(,ERC,FTX(,RFF){0,2})+,UNT,UNZ$' THEN RAISE EXCEPTION 'ediel_duplicate_strict_96a_scope_held';END IF;
 IF tokens#>>'{2,elements,3,0}' IS DISTINCT FROM '27' OR tokens#>>'{3,elements,1,0}' IS DISTINCT FROM '137' OR tokens#>>'{4,elements,1,0}' IS DISTINCT FROM '178' OR tokens#>>'{5,elements,1,0}' IS DISTINCT FROM 'ACW'
  OR tokens#>>'{6,elements,1,0}' IS DISTINCT FROM 'FR' OR tokens#>>'{7,elements,1,0}' IS DISTINCT FROM 'DO'
  OR EXISTS(SELECT FROM jsonb_array_elements(tokens)x WHERE x->>'tag'='ERC' AND x#>>'{elements,1,0}' IS DISTINCT FROM '40')
  OR EXISTS(SELECT FROM jsonb_array_elements(tokens)x WHERE x->>'tag'='FTX' AND (x#>>'{elements,3,0}' IS DISTINCT FROM '103' OR x#>>'{elements,4,0}' IS DISTINCT FROM 'Dubblett av meddelandet')) THEN RAISE EXCEPTION 'ediel_duplicate_exact_103_required';END IF;
 -- Mandatory own known reference facts are retained: every own Z07 (LIN) and LI of
 -- the original appears and nothing else; each SG3 carries references of exactly
 -- one own object. Never drop one to make wire green.
 WITH s AS (
   SELECT DISTINCT (SELECT count(*) FROM jsonb_array_elements(src)y WHERE y->>'tag'='LIN' AND (y->>'index')::int<=(x->>'index')::int) lin,
     CASE WHEN x->>'tag'='LIN' THEN 'Z07' ELSE 'LI' END q,CASE WHEN x->>'tag'='LIN' THEN x#>>'{elements,3,0}' ELSE x#>>'{elements,1,1}' END v
   FROM jsonb_array_elements(src)x
   WHERE (x->>'tag'='LIN' AND nullif(x#>>'{elements,3,0}','') IS NOT NULL) OR (x->>'tag'='RFF' AND x#>>'{elements,1,0}'='LI' AND nullif(x#>>'{elements,1,1}','') IS NOT NULL)),
 a AS (
   SELECT (SELECT count(*) FROM jsonb_array_elements(tokens)y WHERE y->>'tag'='ERC' AND (y->>'index')::int<=(x->>'index')::int) grp,x#>>'{elements,1,0}' q,x#>>'{elements,1,1}' v
   FROM jsonb_array_elements(tokens)x WHERE x->>'tag'='RFF' AND x#>>'{elements,1,0}' IS DISTINCT FROM 'ACW')
 SELECT EXISTS(SELECT q,v FROM s EXCEPT SELECT q,v FROM a) OR EXISTS(SELECT q,v FROM a EXCEPT SELECT q,v FROM s) OR EXISTS(SELECT FROM a WHERE grp<1)
       OR (NOT EXISTS(SELECT FROM s) AND (SELECT count(*) FROM jsonb_array_elements(tokens)x WHERE x->>'tag'='ERC')<>1),
   EXISTS(SELECT FROM (SELECT DISTINCT grp FROM a)g WHERE NOT EXISTS(SELECT FROM (SELECT DISTINCT lin FROM s)l WHERE NOT EXISTS(
     SELECT FROM a WHERE a.grp=g.grp AND NOT EXISTS(SELECT FROM s WHERE s.lin=l.lin AND s.q=a.q AND s.v=a.v))))
 INTO missing,mixed;
 IF missing THEN RAISE EXCEPTION 'ediel_duplicate_known_own_reference_required';END IF;
 IF mixed THEN RAISE EXCEPTION 'ediel_duplicate_object_reference_mismatch';END IF;
END $_$;
