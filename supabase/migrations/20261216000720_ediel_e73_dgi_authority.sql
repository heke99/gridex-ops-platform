BEGIN;
SET LOCAL lock_timeout='3s';

-- Private comparison for the existing point-only E73 builder. The caller
-- separately proves sender, mandate, permission, grant, route and Z14 basis.
CREATE FUNCTION gridex_utilts_binding.dgi_e73_binding_v1(m public.ediel_messages) RETURNS jsonb
LANGUAGE plpgsql VOLATILE STRICT SET search_path=pg_catalog SET TimeZone='UTC'
AS $binding$
DECLARE
  q public.grid_owner_data_requests%rowtype;
  mp public.metering_points%rowtype;
  s public.customer_sites%rowtype;
  dso public.grid_owners%rowtype;
  agreement public.tenant_bilateral_agreements%rowtype;
  parties jsonb; tokens jsonb; tags text; doc text; tx text;
  gsrn text; area_code text; installation text; mandate uuid;
  start_at timestamptz; end_at timestamptz; month_key text; first_day date;
  period_range tstzrange; checked_at timestamptz; payload jsonb;
BEGIN
  IF m.direction IS DISTINCT FROM 'outbound' OR m.message_standard IS DISTINCT FROM 'edifact'
    OR m.message_family IS DISTINCT FROM 'UTILTS' OR m.message_code IS DISTINCT FROM 'E73'
    OR m.application_reference IS DISTINCT FROM '23-DGI-E66-T'
    OR (m.environment IN ('test','production')) IS NOT TRUE OR m.raw_payload IS NULL
    OR (left(m.raw_payload,3)='UNA' AND left(m.raw_payload,9)<>'UNA:+.? ''')
    OR (m.sender_ediel_id ~ '^[0-9]{5}$') IS NOT TRUE THEN RETURN NULL; END IF;
  SELECT * INTO STRICT q FROM public.grid_owner_data_requests r
    WHERE r.company_id=m.company_id AND r.id=m.grid_owner_data_request_id
      AND r.request_scope='meter_values' AND r.status='pending' AND r.sent_at IS NULL
      AND r.customer_id=m.customer_id AND r.site_id=m.site_id
      AND r.metering_point_id=m.metering_point_id AND r.grid_owner_id=m.grid_owner_id FOR SHARE;
  payload:=q.request_payload;
  IF jsonb_typeof(payload) IS DISTINCT FROM 'object'
    OR q.requested_period_start IS NULL OR q.requested_period_end IS NULL
    OR ((payload ? 'ediel_environment' OR q.automation_origin IN ('customer_document_e73_calendar_v1','staff_bulk_metering_v1'))
        AND payload->>'ediel_environment' IS DISTINCT FROM m.environment)
    OR EXISTS(SELECT FROM jsonb_each_text(payload) AS p(k,v)
      WHERE k IN ('requestedMessageCode','requested_message_code','requestedApplication')
        AND upper(btrim(v)) IS DISTINCT FROM 'E66') THEN RETURN NULL; END IF;

  -- Mirror requestedDeliveryPeriod. Only calendar requests use inclusive
  -- final dates. Monthly jobs carry absolute instants and UTC date keys.
  IF q.automation_origin='customer_document_e73_calendar_v1' THEN
    start_at:=q.requested_period_start::timestamp AT TIME ZONE 'Europe/Stockholm';
    end_at:=(q.requested_period_end+1)::timestamp AT TIME ZONE 'Europe/Stockholm';
    IF q.authorization_document_id IS NULL
      OR payload->>'delivery_period_start' IS DISTINCT FROM to_char(start_at,'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
      OR payload->>'delivery_period_end' IS DISTINCT FROM to_char(end_at,'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
    THEN RETURN NULL; END IF;
  ELSIF q.automation_origin IN ('metering_market_data_autopilot_v1','staff_bulk_metering_v1') THEN
    month_key:=payload->>'billing_month';
    IF (month_key ~ '^[0-9]{4}-(0[1-9]|1[0-2])$') IS NOT TRUE OR month_key<'2000-01' OR month_key>'2200-12'
      OR q.automation_key IS DISTINCT FROM 'meter-values:'||q.company_id::text||':'||q.metering_point_id::text||':'||month_key
      OR payload->>'time_zone' IS DISTINCT FROM 'Europe/Stockholm' THEN RETURN NULL; END IF;
    first_day:=make_date(left(month_key,4)::int,right(month_key,2)::int,1);
    start_at:=first_day::timestamp AT TIME ZONE 'Europe/Stockholm';
    end_at:=(first_day+interval '1 month') AT TIME ZONE 'Europe/Stockholm';
    IF q.requested_period_start<>start_at::date OR q.requested_period_end<>end_at::date
      OR payload->>'requested_period_start' IS DISTINCT FROM to_char(start_at,'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
      OR payload->>'requested_period_end' IS DISTINCT FROM to_char(end_at,'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
    THEN RETURN NULL; END IF;
  ELSE
    start_at:=q.requested_period_start::timestamp AT TIME ZONE interval '+01:00';
    end_at:=q.requested_period_end::timestamp AT TIME ZONE interval '+01:00';
  END IF;
  IF NOT isfinite(start_at) OR NOT isfinite(end_at) OR start_at>=end_at THEN RETURN NULL; END IF;

  SELECT * INTO STRICT s FROM public.customer_sites x
    WHERE x.company_id=q.company_id AND x.customer_id=q.customer_id AND x.id=q.site_id
      AND x.grid_owner_id=q.grid_owner_id FOR SHARE;
  SELECT * INTO STRICT mp FROM public.metering_points x
    WHERE x.company_id=q.company_id AND x.customer_id=q.customer_id AND x.id=q.metering_point_id
      AND x.grid_owner_id=q.grid_owner_id AND x.site_id=q.site_id FOR SHARE;
  SELECT * INTO STRICT dso FROM public.grid_owners x
    WHERE x.company_id=q.company_id AND x.id=q.grid_owner_id AND x.environment=m.environment
      AND x.is_active AND x.platform_market_actor_id IS NOT NULL AND x.ediel_id=m.receiver_ediel_id FOR SHARE;

  gsrn:=mp.meter_point_id;
  area_code:=upper(btrim(s.grid_area_code));
  installation:=CASE WHEN lower(btrim(s.site_type)) IN ('production','produktion') THEN 'E18'
                     WHEN lower(btrim(s.site_type)) IN ('consumption','förbrukning') THEN 'E17' END;
  IF installation IS NULL OR (area_code ~ '^[A-Z0-9]{3}$') IS NOT TRUE
    OR (gsrn ~ '^[0-9]{18}$') IS NOT TRUE OR mp.ediel_metering_point_id<>gsrn
    OR mp.customer_site_id<>s.id OR mp.grid_area_code<>area_code OR mp.grid_owner_ediel_id<>dso.ediel_id
  THEN RETURN NULL; END IF;
  IF (SELECT sum(substr(gsrn,n,1)::int * CASE WHEN n%2=1 THEN 3 ELSE 1 END)
      FROM generate_series(1,18) AS seq(n))%10<>0 THEN RETURN NULL; END IF;

  doc:='E73'||upper(replace(q.id::text,'-',''));
  tx:='T'||substr(doc,2);
  parties:=gridex_utilts_binding.e73_reply_parties_v1(m.raw_payload,m.environment);
  IF m.transaction_reference IS DISTINCT FROM tx OR parties->>'role' IS DISTINCT FROM 'DGI'
    OR parties->>'applicationReference' IS DISTINCT FROM m.application_reference
    OR parties->>'legalReceiver' IS DISTINCT FROM dso.ediel_id THEN RETURN NULL; END IF;
  period_range:=gridex_utilts_binding.e73_request_wire_range_v1(m.raw_payload,m.environment,gsrn);
  IF period_range IS DISTINCT FROM tstzrange(start_at,end_at,'[)') THEN RETURN NULL; END IF;
  tokens:=gridex_utilts_binding.wire_tokens_v1(m.raw_payload);
  SELECT string_agg(t->>'tag',' ' ORDER BY (t->>'index')::int) INTO tags FROM jsonb_array_elements(tokens) t;
  -- Only the canonical outgoing profile. The range proof checks DTM+735,
  -- DTM+324 and RFF+E66. The party proof checks all three NADs.
  IF (tags ~ '^UNB UNH BGM DTM DTM MKS NAD NAD NAD IDE LOC LOC LIN DTM STS( FTX)* RFF CCI CAV UNT UNZ$') IS NOT TRUE
    OR tokens#>'{0,elements,1}' IS DISTINCT FROM '["UNOC","3"]'::jsonb
    OR tokens#>'{0,elements,2}' IS DISTINCT FROM jsonb_build_array(m.sender_ediel_id,'ZZ')
    OR tokens#>'{0,elements,3}' IS DISTINCT FROM jsonb_build_array(dso.ediel_id,'ZZ')
    OR tokens#>'{2,elements}' IS DISTINCT FROM jsonb_build_array(ARRAY['BGM'],ARRAY['E73','','260'],ARRAY[doc],ARRAY['9'],ARRAY['AB'])
    OR nullif(btrim(m.message_version),'') IS NULL
    OR tokens#>'{1,elements,2}' IS DISTINCT FROM jsonb_build_array('UTILTS','D','02B','UN',m.message_version)
    OR tokens#>'{3,elements}' IS DISTINCT FROM jsonb_build_array(ARRAY['DTM'],ARRAY['137',tokens#>>'{3,elements,1,1}','203'])
    OR gridex_received_sources.permission_time_v1(tokens#>>'{3,elements,1,1}') IS NULL
    OR tokens#>'{5,elements}' IS DISTINCT FROM '[["MKS"],["23"],["E02","","260"]]'::jsonb
    OR tokens#>'{9,elements}' IS DISTINCT FROM jsonb_build_array(ARRAY['IDE'],ARRAY['24'],ARRAY[tx])
    OR tokens#>'{10,elements}' IS DISTINCT FROM jsonb_build_array(ARRAY['LOC'],ARRAY['172'],ARRAY[gsrn,'','9'])
    OR tokens#>'{11,elements}' IS DISTINCT FROM jsonb_build_array(ARRAY['LOC'],ARRAY['239'],ARRAY[area_code,'SVK','260'])
    OR tokens#>'{12,elements}' IS DISTINCT FROM '[["LIN"],[""],[""],["8716867000030","","","9"]]'::jsonb
    OR tokens#>'{14,elements}' IS DISTINCT FROM '[["STS"],["7"],[""],["E23","","260"]]'::jsonb
    OR tokens#>'{-4,elements}' IS DISTINCT FROM '[["CCI"],[""],[""],["E12","","260"]]'::jsonb
    OR tokens#>'{-3,elements}' IS DISTINCT FROM jsonb_build_array(ARRAY['CAV'],ARRAY[installation,'','260'])
  THEN RETURN NULL; END IF;

  -- Require exactly one current AV07 row before comparing all its terms.
  checked_at:=clock_timestamp();
  SELECT * INTO STRICT agreement FROM public.tenant_bilateral_agreements x
    WHERE x.company_id=q.company_id AND x.environment=m.environment
      AND x.counterparty_actor_id=dso.platform_market_actor_id AND x.capability_code='utilts_e73'
      AND x.is_enabled AND x.valid_from<=checked_at AND (x.valid_to IS NULL OR checked_at<x.valid_to)
      AND x.terms->>'seriesId'=mp.id::text AND x.terms->>'requestedType'='E66'
      AND x.terms->>'senderRole'='DGI' FOR SHARE;
  mandate:=(agreement.terms->>'mandateId')::uuid;
  IF mandate IS NULL OR nullif(btrim(agreement.source_reference),'') IS NULL
    OR agreement.source_reference<>btrim(agreement.source_reference) OR agreement.source_reference ~ '[[:cntrl:]]'
    OR agreement.terms IS DISTINCT FROM jsonb_build_object(
      'agreementId',agreement.id,'mandateId',mandate,'seriesId',mp.id,
      'legalEdielId',parties->>'legalSender','networkEdielId',dso.ediel_id,
      'senderRole','DGI','receiverRole','MDR','requestedType','E66','queryRight',true,'receiveRight',true,
      'series',jsonb_build_object('objectKind','point','objectId',gsrn,'agency','9','installation',installation,
        'area',area_code,'areaIn',NULL,'areaOut',NULL,'periodStart',to_char(start_at,'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
        'periodEnd',to_char(end_at,'YYYY-MM-DD"T"HH24:MI:SS"Z"')))
  THEN RETURN NULL; END IF;
  RETURN jsonb_build_object('point',gsrn,'area',area_code,'installation',installation,'period',period_range::text,
    'mandateId',mandate,'sender',parties->>'legalSender','receiver',dso.ediel_id,'networkActorId',dso.platform_market_actor_id);
EXCEPTION WHEN no_data_found OR too_many_rows OR data_exception THEN RETURN NULL;
END
$binding$;
REVOKE ALL ON FUNCTION gridex_utilts_binding.dgi_e73_binding_v1(public.ediel_messages)
FROM PUBLIC,anon,authenticated,service_role;

-- E73 DGI: compare the chosen Z14 object against its reporting basis and
-- the four structural fields on the sealed request. The caller binds the
-- receipt, legal parties, environment, assignment, grant and source hashes.
CREATE FUNCTION gridex_utilts_binding.dgi_z14_facts_v1(
  raw text, point_id text, area text, installation text, requested tstzrange,
  mode_code text, li text, external_id text, line_no integer, payload jsonb, own jsonb
) RETURNS boolean
LANGUAGE plpgsql IMMUTABLE SET search_path = pg_catalog
AS $z14$
DECLARE
  wire jsonb; tokens jsonb; obj jsonb; customer jsonb; seg jsonb; e jsonb;
  expected jsonb; dates jsonb; refs jsonb; key_code text; tag_code text;
  freq text; method text; resolution_minutes text; purpose text;
  first_seg integer; last_seg integer; segment_no integer; lin_count integer;
  begins_at timestamptz; ends_at timestamptz; term_end timestamptz;
BEGIN
  IF (line_no >= 0 AND point_id ~ '^[0-9]{18}$' AND area ~ '^[A-Z0-9]{3}$'
      AND installation IN ('E17','E18') AND mode_code IN ('S17','S18')
      AND li <> '' AND li = btrim(li) AND external_id <> '' AND external_id = btrim(external_id)
      AND jsonb_typeof(payload) = 'object' AND own->>'classification' IN ('private','nonprivate')
      AND NOT isempty(requested) AND lower_inc(requested) AND NOT upper_inc(requested)
      AND isfinite(lower(requested)) AND isfinite(upper(requested))
      AND date_trunc('minute', lower(requested) AT TIME ZONE 'UTC') = lower(requested) AT TIME ZONE 'UTC'
      AND date_trunc('minute', upper(requested) AT TIME ZONE 'UTC') = upper(requested) AT TIME ZONE 'UTC'
     ) IS NOT TRUE THEN RETURN false; END IF;
  IF (SELECT sum(substr(point_id,i,1)::int * CASE WHEN i%2=1 THEN 3 ELSE 1 END)
      FROM generate_series(1,18) i) % 10 <> 0 THEN RETURN false; END IF;

  -- line_no counts objects from zero. firstLineIndex counts wire segments.
  wire := gridex_received_sources.permission_partition_wire_v1(raw);
  obj := wire->'objects'->line_no;
  IF wire->>'code' IS DISTINCT FROM 'Z14' OR obj->>'projectionHeld' = 'true'
     OR (SELECT count(*) FROM jsonb_array_elements(wire->'objects') x WHERE x->>'point'=point_id) <> 1
     OR (obj @> jsonb_build_object('point',point_id,'identityAgency','9','li',li,
         'permissionId',external_id,'gridArea',area,'reason',mode_code,'status','A74',
         'product','8716867000030') AND jsonb_array_length(obj->'lineIndexes')=1) IS NOT TRUE
     THEN RETURN false; END IF;

  begins_at := gridex_received_sources.permission_time_v1(obj->>'reportStart');
  ends_at := gridex_received_sources.permission_time_v1(obj->>'reportEnd');
  IF begins_at IS NULL OR begins_at > lower(requested)
     OR (ends_at IS NULL AND (mode_code='S18' OR obj ? 'reportEnd'))
     OR ends_at < upper(requested) THEN RETURN false; END IF;
  IF own#>>'{term,kind}' = 'bounded' THEN
    term_end := gridex_received_sources.permission_time_v1(own#>>'{term,endMinute}');
    IF ends_at IS NULL OR term_end IS NULL OR ends_at > term_end
       OR jsonb_typeof(own#>'{term,endMinute}') IS DISTINCT FROM 'string' THEN RETURN false; END IF;
  ELSIF own#>>'{term,kind}' IS DISTINCT FROM 'indefinite' THEN RETURN false;
  END IF;

  freq := obj->>'frequency';
  method := payload->>'measurementMethod';
  resolution_minutes := CASE method WHEN 'Z04' THEN '15' WHEN 'Z02' THEN '60' END;
  IF resolution_minutes IS NULL OR (freq IN ('D','W','M','Q','Y')) IS NOT TRUE
     OR NOT (payload @> jsonb_build_object('measurementMethod',method,'resolution',resolution_minutes,
         'readingFrequency',freq,'timeSeriesProduct','8716867000030')) THEN RETURN false; END IF;
  expected := jsonb_build_object('Z04',jsonb_build_array(method),'Z12',jsonb_build_array('','','',freq),
      'Z13',jsonb_build_array(mode_code),'Z14',jsonb_build_array('','','','','8716867000030'),
      'Z22',jsonb_build_array(installation),'Z23',jsonb_build_array('A74'));
  IF own#>>'{purpose,kind}' = 'present' THEN
    purpose := own#>>'{purpose,code}';
    IF (purpose ~ '^B7[1-6]$' AND obj->>'purpose'=purpose) IS NOT TRUE THEN RETURN false; END IF;
    expected := expected || jsonb_build_object('Z24',jsonb_build_array(purpose));
  ELSIF own#>>'{purpose,kind}' IS DISTINCT FROM 'absent' OR own->>'classification'='private'
        OR obj ? 'purpose' THEN RETURN false;
  END IF;

  tokens := gridex_received_sources.closure_wire_tokens_v2(raw);
  IF tokens#>>'{0,tag}' IS DISTINCT FROM 'UNB' OR tokens#>'{0,elements,7}' IS DISTINCT FROM '["23-DGI-PRODAT"]'::jsonb
     OR tokens#>>'{1,tag}' IS DISTINCT FROM 'UNH' OR tokens#>>'{2,tag}' IS DISTINCT FROM 'BGM'
     OR tokens#>>'{-2,tag}' IS DISTINCT FROM 'UNT' OR tokens#>>'{-1,tag}' IS DISTINCT FROM 'UNZ'
     OR (SELECT count(*) FROM jsonb_array_elements(tokens) x WHERE x->>'tag' IN ('UNB','UNH','UNT','UNZ')) <> 4
     THEN RETURN false; END IF;
  first_seg := (obj->>'firstLineIndex')::integer;
  SELECT count(*) FILTER (WHERE (t->>'index')::int <= first_seg),
         min((t->>'index')::int) FILTER (WHERE (t->>'index')::int > first_seg)
    INTO lin_count,last_seg FROM jsonb_array_elements(tokens) t WHERE t->>'tag'='LIN';
  e := tokens->first_seg->'elements';
  IF (e->3 = jsonb_build_array(point_id,'','','9') AND jsonb_array_length(e)=4
      AND jsonb_array_length(e->1)=1 AND e#>>'{1,0}' ~ '^[0-9]{1,6}$'
      AND (e#>>'{1,0}')::int=lin_count) IS NOT TRUE THEN RETURN false; END IF;

  dates := jsonb_build_object('354',jsonb_build_array('354',resolution_minutes,'806'),
       '90',jsonb_build_array('90',obj->>'reportStart','203'));
  IF ends_at IS NOT NULL THEN
    dates := dates || jsonb_build_object('91',jsonb_build_array('91',obj->>'reportEnd','203'));
  END IF;
  refs := jsonb_build_object('LI',li,'Z05',area,'Z09',external_id);
  -- Consume each required CCI only once, including empty competing CCIs.
  FOR segment_no IN first_seg+1 .. coalesce(last_seg,jsonb_array_length(tokens)-2)-1 LOOP
    seg := tokens->segment_no;
    tag_code := seg->>'tag';
    e := seg->'elements';
    key_code := e#>>'{1,0}';
    IF tag_code='CCI' THEN
      key_code := upper(btrim(e#>>'{2,0}'));
      IF key_code IN ('Z04','Z12','Z13','Z14','Z22','Z23','Z24') THEN
        IF NOT (expected ? key_code) OR e->2 IS DISTINCT FROM jsonb_build_array(key_code)
           OR tokens->(segment_no+1)->'elements' IS DISTINCT FROM jsonb_build_array(
              jsonb_build_array('CAV'),expected->key_code) THEN RETURN false; END IF;
        expected := expected - key_code;
      END IF;
    ELSIF tag_code='CAV' AND tokens->(segment_no-1)->>'tag' IS DISTINCT FROM 'CCI' THEN RETURN false;
    ELSIF tag_code='DTM' AND key_code IN ('90','91','354') THEN
      IF NOT (dates ? key_code) OR jsonb_array_length(e)<>2 OR e->1 IS DISTINCT FROM dates->key_code THEN RETURN false; END IF;
      dates := dates - key_code;
    ELSIF tag_code='RFF' AND key_code IN ('LI','Z05','Z09') THEN
      IF NOT (refs ? key_code) OR e->1 IS DISTINCT FROM jsonb_build_array(key_code,refs->>key_code) THEN RETURN false; END IF;
      refs := refs - key_code;
    ELSIF tag_code='NAD' AND key_code='UD' THEN
      IF customer IS NOT NULL OR e->1 IS DISTINCT FROM '["UD"]'::jsonb
         OR (jsonb_array_length(e->2)=3 AND nullif(e#>>'{2,0}','') IS NOT NULL
           AND e#>>'{2,1}' IN ('SE1','SE2') AND e#>>'{2,2}'='260') IS NOT TRUE THEN RETURN false; END IF;
      customer := jsonb_build_object('id',e#>>'{2,0}','qualifier',e#>>'{2,1}','agency','260');
    END IF;
  END LOOP;
  RETURN (expected='{}'::jsonb AND dates='{}'::jsonb AND refs='{}'::jsonb AND customer IS NOT NULL
      AND own->'scope'=jsonb_build_object('objectId',point_id,'identityAgency','9','lineIndex',line_no,
        'lineItemReference',li,'reason',mode_code,'customer',customer)) IS TRUE;
EXCEPTION WHEN data_exception THEN RETURN false;
END;
$z14$;
REVOKE ALL ON FUNCTION gridex_utilts_binding.dgi_z14_facts_v1(
  text,text,text,text,tstzrange,text,text,text,integer,jsonb,jsonb
) FROM PUBLIC, anon, authenticated, service_role;

-- Select current facts again at each write. JSON is comparison evidence only.
CREATE FUNCTION gridex_utilts_binding.dgi_e73_authorized_v1(m public.ediel_messages, actor uuid) RETURNS boolean
LANGUAGE plpgsql SET search_path=pg_catalog SET TimeZone='UTC'
AS $authority$
DECLARE
  b jsonb; src jsonb:=m.parsed_payload->'structuralSource'; proof jsonb; own jsonb; original jsonb;
  pt text; span tstzrange; mode_code text; external_id text; line_no integer;
  a public.ediel_service_assignments; g public.ediel_data_access_grants;
  p public.metering_permissions; site public.metering_permission_sites;
  z public.ediel_messages; r public.tenant_counterparty_relations;
  checked_at timestamptz; today date; previous_at timestamptz; k text;
BEGIN
  IF actor IS NULL OR public.gridex_actor_has_company_permission(actor,m.company_id,'communication.write') IS NOT TRUE
     OR m.communication_route_id IS NULL OR m.route_profile_id IS NULL
     OR src->>'kind' IS DISTINCT FROM 'z14' OR m.parsed_payload->>'requestedMessageCode' IS DISTINCT FROM 'E66'
     OR m.parsed_payload->'bilateralCapabilityVerified' IS DISTINCT FROM 'true'::jsonb
  THEN RETURN false; END IF;
  b:=gridex_utilts_binding.dgi_e73_binding_v1(m);
  IF b IS NULL THEN RETURN false; END IF;
  pt:=b->>'point'; span:=(b->>'period')::tstzrange;
  -- Acquire the existing assessment graph lock before consulting the grants.
  proof:=public.ediel_service_assignment_assessment_v1(m.company_id,(b->>'mandateId')::uuid);
  IF proof->>'status' IS DISTINCT FROM 'authorized' THEN RETURN false; END IF;
  checked_at:=clock_timestamp(); today:=(checked_at AT TIME ZONE 'Europe/Stockholm')::date;
  -- Route certificate selection is checked again by the S/MIME resolver before I/O.
  PERFORM 1 FROM public.communication_routes cr
    JOIN public.ediel_route_profiles rp ON rp.company_id=cr.company_id AND rp.communication_route_id=cr.id
    JOIN public.ediel_certificates cert ON cert.id=rp.receiver_certificate_id
    JOIN public.tenant_message_capabilities cap ON cap.company_id=rp.company_id AND cap.environment=rp.environment
    WHERE cr.company_id=m.company_id AND cr.id=m.communication_route_id AND cr.grid_owner_id=m.grid_owner_id
      AND cr.is_active AND rp.id=m.route_profile_id AND rp.environment=m.environment AND rp.is_enabled AND rp.is_active
      AND ((m.environment='production' AND cr.environment_type='production') OR
        (m.environment='test' AND cr.environment_type IN ('tgt_test','agt_test','bilateral_test')))
      AND (rp.environment_type IS NULL OR rp.environment_type=cr.environment_type)
      AND (cr.counterparty_ediel_id IS NULL OR cr.counterparty_ediel_id=m.receiver_ediel_id)
      AND (cr.target_email IS NULL OR cr.target_email=m.receiver_email)
      AND rp.sender_ediel_id=m.sender_ediel_id AND rp.receiver_ediel_id=m.receiver_ediel_id
      AND rp.receiver_email=m.receiver_email AND nullif(btrim(m.receiver_email),'') IS NOT NULL
      AND (rp.smtp_to IS NULL OR rp.smtp_to=m.receiver_email)
      AND (rp.direction IS NULL OR rp.direction='outbound') AND (rp.message_family IS NULL OR rp.message_family='UTILTS')
      AND (rp.message_code IS NULL OR rp.message_code='E73') AND (rp.business_code IS NULL OR rp.business_code='E73')
      AND (rp.application_reference IS NULL OR rp.application_reference=m.application_reference)
      AND (rp.valid_from IS NULL OR rp.valid_from<=checked_at) AND (rp.valid_to IS NULL OR rp.valid_to>checked_at)
      AND (m.expected_receiver_certificate_id IS NULL OR cert.id=m.expected_receiver_certificate_id)
      AND (cert.company_id=m.company_id OR (cert.company_id IS NULL AND cert.scope='platform_shared'))
      AND cert.environment=m.environment AND cert.status IN ('active','renewal_available')
      AND (cert.owner_ediel_id IS NULL OR cert.owner_ediel_id=m.receiver_ediel_id)
      AND coalesce(cert.valid_from,cert.certificate_valid_from)<=checked_at
      AND coalesce(cert.valid_to,cert.certificate_valid_to)>checked_at
      AND cap.id::text=m.parsed_payload->>'bilateralCapabilityId' AND cap.bilateral AND cap.is_enabled
      AND upper(cap.message_family)='UTILTS' AND upper(cap.message_code)='E73' AND cap.direction='outbound'
      AND cap.valid_from<=checked_at AND (cap.valid_to IS NULL OR cap.valid_to>checked_at)
    FOR SHARE OF cr,rp,cert,cap;
  IF NOT FOUND THEN RETURN false; END IF;
  SELECT * INTO STRICT a FROM public.ediel_service_assignments x
    WHERE x.company_id=m.company_id AND x.id=(b->>'mandateId')::uuid AND x.environment=m.environment
      AND x.customer_id=m.customer_id AND x.dso_actor_id=(b->>'networkActorId')::uuid
      AND x.status='active' AND x.mode IN ('V','VH') AND x.scope_basis_version>0
      AND x.valid_from<=checked_at AND (x.valid_to IS NULL OR x.valid_to>checked_at) FOR SHARE;
  IF (proof @> jsonb_build_object('providerCompanyId',a.company_id,'providerActorId',a.provider_actor_id,
     'assignmentId',a.id,'assignmentVersion',a.version,'beneficiaryCompanyId',a.beneficiary_company_id,
     'customerId',a.customer_id,'dsoActorId',a.dso_actor_id,'purpose',a.purpose,'mode',a.mode,
     'environment',a.environment)) IS NOT TRUE THEN RETURN false; END IF;

  SELECT * INTO r FROM public.tenant_counterparty_relations x
    WHERE x.company_id=m.company_id AND x.environment=m.environment AND x.is_enabled
      AND x.relation_type='ediel_transport_agent' AND x.valid_from<=checked_at
      AND (x.valid_to IS NULL OR x.valid_to>checked_at) ORDER BY x.id FOR SHARE;
  IF FOUND THEN
    IF (SELECT count(*) FROM public.tenant_counterparty_relations x WHERE x.company_id=m.company_id
        AND x.environment=m.environment AND x.is_enabled AND x.relation_type='ediel_transport_agent'
        AND x.valid_from<=checked_at AND (x.valid_to IS NULL OR x.valid_to>checked_at))<>1
      OR r.counterparty_actor_id=a.provider_actor_id OR m.sender_ediel_id=b->>'sender'
      OR nullif(btrim(r.edi_agreement_reference),'') IS NULL
      OR (r.edi_agreement_signed_on<=today AND r.svk_approved_on<=today) IS NOT TRUE
      OR NOT EXISTS(SELECT FROM unnest(r.mandate_roles) role_code WHERE lower(role_code)='energy_service_company')
      OR (SELECT array_agg(CASE WHEN i.is_verified THEN i.identifier_value END)
          FROM public.platform_actor_identifiers i WHERE i.actor_id=r.counterparty_actor_id
          AND lower(i.identifier_type) IN ('edielid','ediel_id') AND (i.valid_from IS NULL OR i.valid_from<=today)
          AND (i.valid_to IS NULL OR i.valid_to>=today)) IS DISTINCT FROM ARRAY[m.sender_ediel_id]
      OR NOT EXISTS(SELECT FROM public.ediel_service_evidence e WHERE e.company_id=a.company_id
        AND e.assignment_id=a.id AND e.kind='transport_mandate' AND e.transport_relation_id=r.id
        AND e.transport_actor_id=r.counterparty_actor_id AND gridex_ediel_services.review_current_v1(e) IS TRUE)
      THEN RETURN false; END IF;
  ELSIF m.sender_ediel_id IS DISTINCT FROM b->>'sender' THEN RETURN false; END IF;

  SELECT * INTO STRICT g FROM public.ediel_data_access_grants x
    WHERE x.assignment_id=a.id AND x.company_id=a.company_id AND x.beneficiary_company_id=a.beneficiary_company_id
      AND x.status='active' AND x.revoked_at IS NULL AND x.purpose=a.purpose
      AND pt=ANY(x.object_ids) AND '8716867000030'=ANY(x.product_ids) AND 'quantity'=ANY(x.fields)
      AND x.valid_from<=checked_at AND (x.valid_to IS NULL OR checked_at<x.valid_to)
      AND tstzrange(x.data_start,x.data_end,'[)') @> span FOR SHARE;
  IF (g.object_ids <@ a.object_ids AND g.product_ids <@ a.product_ids AND g.fields <@ a.field_sets
    AND tstzrange(a.data_start,a.data_end,'[)') @> tstzrange(g.data_start,g.data_end,'[)')
    AND tstzrange(a.valid_from,a.valid_to,'[)') @> tstzrange(g.valid_from,g.valid_to,'[)')) IS NOT TRUE
  THEN RETURN false; END IF;
  SELECT x.* INTO STRICT p FROM public.metering_permissions x
    JOIN public.ediel_assignment_permission_links l ON l.company_id=x.company_id AND l.permission_id=x.id
    WHERE x.company_id=a.company_id AND l.assignment_id=a.id AND l.id=g.permission_link_id
      AND x.customer_id=a.customer_id AND x.status IN ('active','approved','partially_approved')
      AND x.grid_owner_ediel_id=b->>'receiver' AND x.metadata#>>'{marketPermission,legalActor}'=b->>'sender'
      AND (x.product_code IS NULL OR x.product_code='8716867000030')
      AND (x.grid_owner_id IS NULL OR x.grid_owner_id=m.grid_owner_id)
      AND (x.site_id IS NULL OR x.site_id=m.site_id) AND (x.customer_site_id IS NULL OR x.customer_site_id=m.site_id)
      AND (x.metering_point_id IS NULL OR x.metering_point_id=m.metering_point_id)
      AND tstzrange(x.approved_start_at,x.approved_end_at,'[)') @> span FOR SHARE;
  IF gridex_service_administration.permission_matches_assignment_v1(a,p) IS NOT TRUE THEN RETURN false; END IF;
  SELECT * INTO STRICT site FROM public.metering_permission_sites x
    WHERE x.company_id=a.company_id AND x.customer_id=a.customer_id AND x.metering_permission_id=p.id
      AND x.facility_id=pt FOR SHARE;
  mode_code:=CASE a.mode WHEN 'V' THEN 'S17' ELSE 'S18' END;
  external_id:=site.metadata->>'permissionId';
  SELECT * INTO STRICT z FROM public.ediel_messages x
    WHERE x.company_id=a.company_id AND x.environment=a.environment AND x.message_family='PRODAT'
      AND x.message_code='Z14' AND x.direction='inbound' AND x.message_standard='edifact'
      AND x.id=coalesce(p.inbound_z14_message_id,p.source_z14_message_id) FOR SHARE;
  IF site.status NOT IN ('approved','active') OR site.grid_area_code IS DISTINCT FROM b->>'area'
     OR site.site_id<>m.site_id OR site.metering_point_id<>m.metering_point_id OR site.start_at IS NULL
     OR NOT tstzrange(site.start_at,site.end_at,'[)') @> tstzrange(g.data_start,g.data_end,'[)')
     OR site.permission_end_at<upper(span) OR p.source_z14_message_id<>z.id
     OR p.permission_id<>external_id OR p.permission_reference<>external_id
     OR (site.metadata @> jsonb_build_object('mode',mode_code,'source','inbound_prodat_z14',
        'edielMessageId',z.id,'product','8716867000030')) IS NOT TRUE
     OR p.metadata#>>'{marketPermission,sourceZ14}' IS DISTINCT FROM z.id::text THEN RETURN false; END IF;
  SELECT x INTO STRICT own FROM jsonb_array_elements(p.metadata#>'{marketPermission,objects}') x WHERE x->>'point'=pt;
  IF (own @> jsonb_build_object('status','A74','identityAgency','9','reason',mode_code,'product','8716867000030',
      'li',p.rff_li_reference,'gridArea',b->>'area','permissionId',external_id)) IS NOT TRUE
      OR coalesce(own->'projectionHeld','false'::jsonb)<>'false'::jsonb THEN RETURN false; END IF;
  IF (gridex_received_sources.permission_partition_wire_v1(z.raw_payload) @>
     jsonb_build_object('sender',b->>'receiver','receiver',b->>'sender')) IS NOT TRUE THEN RETURN false; END IF;
  proof:=public.gridex_ediel_received_z14_reporting_source_basis_v1(z.id,actor);
  IF (proof @> jsonb_build_object('status','qualified','companyId',m.company_id,'environment',m.environment,
      'actorUserId',actor,'sourceMessageId',z.id,'sourcePayloadHash',encode(sha256(convert_to(z.raw_payload,'UTF8')),'hex')))
      IS NOT TRUE OR jsonb_typeof(proof->'heldObjects') IS DISTINCT FROM 'array'
      OR (proof->>'sourceReceivedAt')::timestamptz IS DISTINCT FROM z.message_received_at
  THEN RETURN false; END IF;
  line_no:=(src->>'lineIndex')::integer;
  SELECT x INTO STRICT own FROM jsonb_array_elements(proof->'objects') x
    WHERE x#>>'{scope,objectId}'=pt OR x#>>'{scope,lineIndex}'=line_no::text;
  IF EXISTS(SELECT FROM jsonb_array_elements(proof->'heldObjects') x
    WHERE x#>>'{scope,objectId}'=pt OR x#>>'{scope,lineIndex}'=line_no::text) THEN RETURN false; END IF;
  original:=own->'original'; previous_at:=z.message_received_at;
  FOREACH k IN ARRAY ARRAY['acceptedObservedAt','sealedAt','originCreatedAt','evidenceReviewedAt','evidenceArchivedAt'] LOOP
    IF (isfinite((original->>k)::timestamptz) AND (original->>k)::timestamptz<=previous_at) IS NOT TRUE
    THEN RETURN false; END IF;
    previous_at:=(original->>k)::timestamptz;
  END LOOP;
  IF (original @> jsonb_build_object('assignmentId',a.id,'scopeBasisVersion',a.scope_basis_version,'permissionId',p.id))
     IS NOT TRUE OR NOT EXISTS(SELECT FROM public.ediel_messages x WHERE x.company_id=m.company_id
      AND x.environment=m.environment AND x.id=coalesce(p.outbound_z13_message_id,p.source_z13_message_id)
      AND (p.source_z13_message_id IS NULL OR x.id=p.source_z13_message_id)
      AND x.id::text=original->>'messageId' AND x.immutable_payload_hash=original->>'payloadHash'
      AND x.customer_id=m.customer_id AND x.message_code='Z13' AND x.message_family='PRODAT' AND x.direction='outbound')
     OR src IS DISTINCT FROM jsonb_build_object('kind','z14','sourceMessageId',z.id,
        'sourceHash',proof->>'sourcePayloadHash','originMessageId',original->>'messageId','originHash',original->>'payloadHash',
        'assignmentId',a.id,'assignmentVersion',a.version,'permissionId',p.id,'scopeBasisVersion',a.scope_basis_version,
        'grantId',g.id,'lineIndex',line_no)
  THEN RETURN false; END IF;
  RETURN gridex_utilts_binding.dgi_z14_facts_v1(z.raw_payload,pt,b->>'area',b->>'installation',span,
      mode_code,p.rff_li_reference,external_id,line_no,m.parsed_payload,own);
EXCEPTION WHEN no_data_found OR too_many_rows OR data_exception THEN RETURN false;
END
$authority$;
REVOKE ALL ON FUNCTION gridex_utilts_binding.dgi_e73_authorized_v1(public.ediel_messages,uuid)
FROM PUBLIC,anon,authenticated,service_role;

-- Separate private trigger so the supplier checks retain invoker privileges.
CREATE FUNCTION gridex_utilts_binding.dgi_e73_guard_v1() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $guard$
DECLARE actor uuid; receipt jsonb;
BEGIN
  IF TG_OP='UPDATE' AND OLD.raw_payload IS NOT NULL AND NEW.raw_payload IS NULL AND
    public.ediel_is_qualified_retention_transition_v1(OLD,NEW) THEN RETURN NEW; END IF;
  IF TG_OP='UPDATE' AND OLD.application_reference='23-DGI-E66-T' AND OLD.direction='outbound'
    AND OLD.message_family='UTILTS' AND OLD.message_code='E73' THEN
    IF (NEW.raw_payload,NEW.parsed_payload,NEW.application_reference,NEW.company_id,NEW.environment,
        NEW.grid_owner_data_request_id,NEW.direction,NEW.message_family,NEW.message_code,NEW.communication_route_id,
        NEW.route_profile_id,NEW.sender_ediel_id,NEW.receiver_ediel_id,NEW.customer_id,NEW.site_id,NEW.grid_owner_id,
        NEW.metering_point_id,NEW.transaction_reference,NEW.process_type,NEW.message_standard,
        NEW.message_version,NEW.receiver_email,NEW.sender_email,NEW.sender_sub_address,NEW.receiver_sub_address)
      IS DISTINCT FROM
       (OLD.raw_payload,OLD.parsed_payload,OLD.application_reference,OLD.company_id,OLD.environment,
        OLD.grid_owner_data_request_id,OLD.direction,OLD.message_family,OLD.message_code,OLD.communication_route_id,
        OLD.route_profile_id,OLD.sender_ediel_id,OLD.receiver_ediel_id,OLD.customer_id,OLD.site_id,OLD.grid_owner_id,
        OLD.metering_point_id,OLD.transaction_reference,OLD.process_type,OLD.message_standard,
        OLD.message_version,OLD.receiver_email,OLD.sender_email,OLD.sender_sub_address,OLD.receiver_sub_address)
    THEN RAISE EXCEPTION 'utilts_e73_agreement_required'; END IF;
    -- The S/MIME worker records the actual recipient after journal repair.
    -- Only a single matching, accepted projection may fill an empty value.
    IF OLD.message_sent_at IS NOT NULL AND NEW.message_sent_at IS NULL
      THEN RAISE EXCEPTION 'utilts_e73_agreement_required'; END IF;
    IF NEW.expected_receiver_certificate_id IS DISTINCT FROM OLD.expected_receiver_certificate_id THEN
      IF OLD.expected_receiver_certificate_id IS NOT NULL OR OLD.message_sent_at IS NULL
        OR OLD.status NOT IN ('sent','delivered','acknowledged') OR NEW.status IS DISTINCT FROM OLD.status
        OR NEW.was_smime_encrypted IS NOT TRUE OR NEW.cms_expected_receiver_present IS NOT TRUE
        OR (current_setting('role',true) IS DISTINCT FROM 'service_role' AND session_user<>'service_role')
        OR NOT EXISTS(SELECT FROM public.ediel_route_profiles rp
          JOIN public.ediel_certificates c ON c.id=rp.receiver_certificate_id
          WHERE rp.company_id=OLD.company_id AND rp.environment=OLD.environment AND rp.id=OLD.route_profile_id
            AND rp.communication_route_id=OLD.communication_route_id AND rp.receiver_ediel_id=OLD.receiver_ediel_id
            AND rp.receiver_email=OLD.receiver_email AND c.id=NEW.expected_receiver_certificate_id
            AND c.environment=OLD.environment AND (c.owner_ediel_id IS NULL OR c.owner_ediel_id=OLD.receiver_ediel_id)
            AND (c.company_id=OLD.company_id OR (c.company_id IS NULL AND c.scope='platform_shared')))
        THEN RAISE EXCEPTION 'utilts_e73_agreement_required'; END IF;
    END IF;
    IF NEW.status IN ('sent','provider_accepted','delivered','acknowledged') OR NEW.message_sent_at IS DISTINCT FROM OLD.message_sent_at THEN
      receipt:=gridex_ediel_transport.accepted_source_basis_v1(OLD);
      IF receipt->>'status' IS DISTINCT FROM 'accepted_projection'
        OR (NEW.status IN ('sent','delivered','acknowledged') AND NEW.message_sent_at IS NULL)
        OR (NEW.message_sent_at IS NOT NULL AND NEW.message_sent_at IS DISTINCT FROM (receipt->>'observedAt')::timestamptz)
      THEN RAISE EXCEPTION 'utilts_e73_agreement_required'; END IF;
    END IF;
    IF NEW.status NOT IN ('draft','prepared','validated','queued','dispatching') THEN RETURN NEW; END IF;
    IF OLD.status IN ('sent','provider_accepted','delivered','acknowledged')
      OR gridex_ediel_transport.accepted_source_basis_v1(OLD) IS NOT NULL
    THEN RAISE EXCEPTION 'utilts_e73_agreement_required'; END IF;
  ELSIF NEW.application_reference IS DISTINCT FROM '23-DGI-E66-T' OR NEW.direction IS DISTINCT FROM 'outbound'
     OR upper(NEW.message_family)<>'UTILTS' OR upper(NEW.message_code)<>'E73' THEN RETURN NEW;
  ELSIF TG_OP='UPDATE' OR NEW.status IS DISTINCT FROM 'draft' OR NEW.message_sent_at IS NOT NULL THEN RAISE EXCEPTION 'utilts_e73_agreement_required';
  END IF;
  actor:=CASE WHEN TG_OP='INSERT' THEN NEW.created_by ELSE NEW.updated_by END;
  IF (current_setting('role',true) IS DISTINCT FROM 'service_role' AND session_user<>'service_role')
    OR NEW.process_type IS DISTINCT FROM 'meter_values_request'
    OR gridex_utilts_binding.dgi_e73_authorized_v1(NEW,actor) IS NOT TRUE
  THEN RAISE EXCEPTION 'utilts_e73_agreement_required'; END IF;
  RETURN NEW;
END
$guard$;
REVOKE ALL ON FUNCTION gridex_utilts_binding.dgi_e73_guard_v1() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER trg_gridex_dgi_e73_guard_v1 AFTER INSERT OR UPDATE ON public.ediel_messages
FOR EACH ROW EXECUTE FUNCTION gridex_utilts_binding.dgi_e73_guard_v1();

CREATE OR REPLACE FUNCTION public.gridex_enforce_supplier_utilts_outbound_v1() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'public'
    AS $$
declare
  v_code text;
  v_requested text;
  v_resolution text;
  v_expected_appref text;
  v_capability_count integer;
  v_operational boolean;
BEGIN IF TG_OP='UPDATE' AND OLD.raw_payload IS NOT NULL AND NEW.raw_payload IS NULL AND public.ediel_is_qualified_retention_transition_v1(OLD,NEW) THEN RETURN NEW;END IF;
  if new.direction <> 'outbound' or upper(coalesce(new.message_family,'')) <> 'UTILTS' then
    return new;
  end if;

  -- Never reinterpret/mutate already-sent historical market payloads.
  if tg_op = 'UPDATE' and old.status in ('sent','acknowledged','received','validated') then
    return new;
  end if;

  v_code := upper(coalesce(new.message_code,''));
  v_operational := new.grid_owner_data_request_id is not null
    or lower(coalesce(new.process_type,'')) = 'meter_values_request';

  if not v_operational then
    return new;
  end if;

  if v_code = 'E66' then
    raise exception 'utilts_e66_supplier_outbound_not_allowed';
  end if;

  if v_code <> 'E73' then
    raise exception 'utilts_supplier_operational_outbound_not_allowed:%', v_code;
  end if;

  -- Accepted journal evidence in the companion trigger remains valid
  -- even when the capability was revoked after the provider accepted.
  if tg_op='UPDATE' and old.application_reference='23-DGI-E66-T' and old.direction='outbound'
    and old.message_family='UTILTS' and old.message_code='E73'
    and new.status in ('sent','provider_accepted','delivered','acknowledged') then return new; end if;
  v_requested := upper(coalesce(
    new.parsed_payload->>'requestedMessageCode',
    new.parsed_payload->>'requested_message_code',
    ''
  ));
  if v_requested not in ('S02','E66') then
    raise exception 'utilts_e73_requested_message_required';
  end if;

  if coalesce((new.parsed_payload->>'bilateralCapabilityVerified')::boolean,false) is not true then
    raise exception 'utilts_e73_bilateral_capability_required';
  end if;
  if new.company_id is null then
    raise exception 'utilts_e73_company_required';
  end if;

  select count(*) into v_capability_count
  from public.tenant_message_capabilities c
  where c.company_id = new.company_id
    and c.environment = new.environment
    and upper(c.message_family) = 'UTILTS'
    and upper(c.message_code) = 'E73'
    and lower(c.direction) = 'outbound'
    and c.is_enabled = true
    and c.bilateral = true
    and (c.valid_from is null or c.valid_from <= now())
    and (c.valid_to is null or c.valid_to > now());

  if v_capability_count <> 1 then
    raise exception 'utilts_e73_bilateral_capability_invalid:%', v_capability_count;
  end if;

  v_resolution := upper(coalesce(
    new.parsed_payload->>'resolution',
    new.parsed_payload->>'readingFrequency',
    ''
  ));
  if new.application_reference='23-DGI-E66-T' and v_requested='E66' and v_resolution in ('15','60') then
    -- The companion trigger independently checks DGI authority in this transaction.
    v_expected_appref := '23-DGI-E66-T';
  elsif v_requested = 'S02' then
    v_expected_appref := '23-DDQ-S02-S';
  elsif v_resolution in ('15','PT15M','QUARTER_HOUR','QUARTER-HOURLY','QUARTER_HOURLY','KVART') then
    v_expected_appref := '23-DDQ-E66-T';
  else
    v_expected_appref := '23-DDQ-E66-S';
  end if;

  if upper(coalesce(new.application_reference,'')) = '23-DDQ-UTILTS' then
    raise exception 'utilts_generic_application_reference_forbidden';
  end if;
  if upper(coalesce(new.application_reference,'')) <> v_expected_appref then
    raise exception 'utilts_e73_application_reference_mismatch:expected=% actual=%', v_expected_appref, coalesce(new.application_reference,'');
  end if;

  return new;
end;
$$;
COMMIT;
