-- 25.9c. Our own request and a file nobody asked for can state the same hour.
-- Before, the reply was held as soon as an hour was already stored. The time of
-- the version decides which amount applies, as for all other files. An equal
-- amount changes nothing, and the hour also counts as an answer to the request.
-- A file that refers to no request is never held because one is open.
BEGIN;
SET LOCAL lock_timeout='5s';

-- The files that have stated a stored value are looked up for every hour.
CREATE INDEX metering_application_receipts_value_idx
  ON gridex_utilts_binding.metering_application_receipts(company_id,value_id);
-- All versions of the same series are looked up for every hour. Without the
-- index each lookup reads all the series of the company.
CREATE INDEX meter_reading_series_versions_idx ON public.meter_reading_series
  (company_id,(coalesce(external_metering_point_id,'')),(coalesce(period_start,'-infinity'::timestamptz)));

-- A stored value keeps the request of the file that first stated it. Another
-- file with the same hour is compared without that field, but only when the
-- first file's own protected contract proves the request.
CREATE FUNCTION gridex_e66_intake.compare_with_first_request_v1(p_payload jsonb,p_stored public.metering_values) RETURNS jsonb
LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
  SELECT CASE WHEN p_stored.source_ediel_message_id::text IS DISTINCT FROM p_payload->>'source_ediel_message_id'
    AND EXISTS (SELECT FROM gridex_utilts_binding.contracts k
      WHERE (k.company_id,k.source_message_id,k.transaction_id)
          =(p_stored.company_id,p_stored.source_ediel_message_id,p_stored.source_transaction_reference)
        AND k.contract#>>'{metering,sourceRequestId}' IS NOT DISTINCT FROM p_stored.source_request_id::text)
    THEN p_payload||jsonb_build_object('source_request_id',p_stored.source_request_id) ELSE p_payload END
$$;
REVOKE ALL ON FUNCTION gridex_e66_intake.compare_with_first_request_v1(jsonb,public.metering_values) FROM PUBLIC, anon, authenticated, service_role;

-- U 5.2: the reply is due 30 minutes after the file came. The person who has
-- to decide between two amounts with the same time sees when that is.
CREATE FUNCTION gridex_e66_intake.delivery_case_text_v2(w gridex_e66_intake.work,p_code text,p_series boolean) RETURNS text
LANGUAGE plpgsql STABLE SET search_path=pg_catalog AS $$
DECLARE
  received timestamptz;
  due timestamptz;
BEGIN
  IF p_code IS DISTINCT FROM 'utilts_consumption_correction_not_newer' THEN RETURN gridex_e66_intake.delivery_case_text_v1(p_code,p_series); END IF;
  SELECT least(m.message_received_at,e.received_at,m.created_at) INTO received FROM public.ediel_messages m
    LEFT JOIN public.inbound_email_messages e ON (e.company_id,e.environment,e.id)=(m.company_id,m.environment,m.inbound_email_message_id)
    WHERE (m.company_id,m.id)=(w.company_id,w.source_id);
  BEGIN
    IF gridex_ediel_rules.param('ACK-FRIST-30MIN','enhet',received)#>>'{}'='minuter' THEN
      due:=received+make_interval(mins=>(gridex_ediel_rules.param('ACK-FRIST-30MIN','langd',received)#>>'{}')::integer);
    END IF;
  EXCEPTION WHEN OTHERS THEN due:=NULL;
  END;
  RETURN 'Filen har ett annat värde än det lagrade men inte en senare registreringstid. Det lagrade värdet gäller. Kontrollera med nätägaren vilket värde som är rätt. '
    ||coalesce('Svaret på filen ska sändas senast '||to_char(due AT TIME ZONE 'Europe/Stockholm','YYYY-MM-DD "kl." HH24.MI')||'.','Svaret på filen ska sändas inom 30 minuter från att den kom.');
END $$;
REVOKE ALL ON FUNCTION gridex_e66_intake.delivery_case_text_v2(gridex_e66_intake.work,text,boolean) FROM PUBLIC, anon, authenticated, service_role;

-- An ordinary file is stored although a request is open for the same point.
-- Only a person can tell whether it also answers the request. Files with
-- several series open the same case when they are accepted.
CREATE FUNCTION gridex_e66_intake.open_request_case_v1() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
  INSERT INTO public.ediel_unresolved_items(company_id,source_message_id,issue_type,severity,environment,reason,extracted_identifiers,status)
  SELECT w.company_id,w.source_id,'business_match_or_authorization','warning',w.environment,
    'Kontrollera om filen även besvarar den öppna begäran om mätvärden för punkten.',
    jsonb_build_object('reason','e66_open_request_not_referenced','dataRequestId',r.id,'meteringPointId',r.metering_point_id),'open'
  FROM gridex_e66_intake.work w
  JOIN gridex_utilts_binding.contracts c ON (c.company_id,c.series_id,c.source_message_id)=(w.company_id,NEW.series_id,w.source_id)
  JOIN public.grid_owner_data_requests r ON r.company_id=w.company_id AND r.metering_point_id::text=c.contract#>>'{metering,meteringPointId}'
  WHERE w.source_id=NEW.source_id AND c.contract#>>'{metering,sourceRequestId}' IS NULL
    AND r.request_scope IN ('meter_values','billing_underlay') AND r.status IN ('pending','sent')
    AND NOT EXISTS(SELECT FROM public.ediel_unresolved_items i WHERE i.company_id=w.company_id
      AND i.extracted_identifiers->>'dataRequestId'=r.id::text AND i.status IN ('open','manual_review','in_review'));
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION gridex_e66_intake.open_request_case_v1() FROM PUBLIC, anon, authenticated, service_role;
CREATE TRIGGER open_request_case AFTER INSERT ON gridex_e66_intake.qualified FOR EACH ROW
  EXECUTE FUNCTION gridex_e66_intake.open_request_case_v1();

-- The question has its answer when the request is answered or withdrawn.
CREATE FUNCTION gridex_e66_intake.close_request_case_v1() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
  UPDATE public.ediel_unresolved_items i SET status='resolved',resolved_at=clock_timestamp(),updated_at=clock_timestamp(),
      resolution_status='request_closed'
    WHERE i.company_id=NEW.company_id AND i.extracted_identifiers->>'reason'='e66_open_request_not_referenced'
      AND i.extracted_identifiers->>'dataRequestId'=NEW.id::text AND i.status IN ('open','manual_review','in_review');
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION gridex_e66_intake.close_request_case_v1() FROM PUBLIC, anon, authenticated, service_role;
CREATE TRIGGER close_request_case AFTER UPDATE OF status ON public.grid_owner_data_requests FOR EACH ROW
  WHEN (OLD.status IN ('pending','sent') AND NEW.status IN ('received','failed','cancelled'))
  EXECUTE FUNCTION gridex_e66_intake.close_request_case_v1();

DO $patch$
DECLARE
  item record;
  def text;
  body text;
BEGIN
  FOR item IN SELECT * FROM (VALUES
    ('gridex_e66_intake.consume_owned_e66_meter_scoped_v1(uuid,uuid,text,integer,uuid,jsonb,uuid[])',2,
     'THEN v_payload||jsonb_build_object(''customer_id'',NULL) ELSE v_payload END,v_contract->>''environment'')',
     'THEN gridex_e66_intake.compare_with_first_request_v1(v_payload,v_result)||jsonb_build_object(''customer_id'',NULL)
      ELSE gridex_e66_intake.compare_with_first_request_v1(v_payload,v_result) END,v_contract->>''environment'')'),
    -- The older value was checked against its own contract just before.
    ('gridex_e66_intake.consume_owned_e66_meter_scoped_v1(uuid,uuid,text,integer,uuid,jsonb,uuid[])',2,
     '-ARRAY[''value_kwh'',''source_ediel_message_id'',''source_transaction_reference'',''source_line_reference'',''created_by'',''raw_payload''])',
     '-ARRAY[''value_kwh'',''source_request_id'',''source_ediel_message_id'',''source_transaction_reference'',''source_line_reference'',''created_by'',''raw_payload''])'),
    -- An equal hour in a single-series file keeps its first file as origin.
    ('gridex_e66_intake.has_retained_e66_primary_v1(gridex_e66_metering_stage.jobs,integer,public.metering_values,public.normalized_metering_values)',1,
     'AND CASE WHEN m.source_request_id IS NULL THEN',
     'AND CASE WHEN envelope.grid_owner_data_request_id IS DISTINCT FROM m.source_request_id THEN
     -- Each file is bound to its own request, or to none.
     primary_source.grid_owner_data_request_id IS NOT DISTINCT FROM m.source_request_id
       AND primary_contract.contract#>>''{metering,sourceRequestId}'' IS NOT DISTINCT FROM m.source_request_id::text
       AND incoming.contract#>>''{metering,sourceRequestId}'' IS NOT DISTINCT FROM envelope.grid_owner_data_request_id::text
   WHEN m.source_request_id IS NULL THEN'),
    -- An hour that another file stated first and that a reply confirms, or an
    -- hour that a newer file has confirmed after the reply.
    ('gridex_utilts_binding.e66_protected_request_coverage_v1(uuid,uuid,text,tstzrange)',1,
     '  UNION ALL
  -- Only completed, current durable single-IDE',
     '  UNION ALL
  SELECT tstzrange(v.period_start,v.period_end,''[)'')
  FROM public.grid_owner_data_requests q
  CROSS JOIN point p
  JOIN public.ediel_messages s ON (s.company_id,s.environment,s.grid_owner_data_request_id)=(q.company_id,p_environment,q.id)
    AND s.direction=''inbound'' AND s.message_standard=''edifact'' AND s.message_family=''UTILTS'' AND s.message_code=''E66''
    AND s.metering_point_id=q.metering_point_id AND s.customer_id IS NOT DISTINCT FROM q.customer_id
    AND s.site_id IS NOT DISTINCT FROM q.site_id
  JOIN gridex_utilts_binding.metering_application_receipts r ON (r.company_id,r.environment,r.source_message_id)=(q.company_id,p_environment,s.id)
  JOIN public.metering_values v ON (v.company_id,v.id,v.metering_point_id)=(q.company_id,r.value_id,q.metering_point_id)
    AND v.customer_id IS NOT DISTINCT FROM q.customer_id
  JOIN public.metering_value_sources l
    ON (l.id,l.company_id,l.source_ediel_message_id,l.metering_value_id,l.normalized_metering_value_id,l.source_transaction_reference)
      =(r.source_link_id,r.company_id,s.id,v.id,r.normalized_id,r.transaction_id) AND l.source_type=''ediel_utilts''
  JOIN public.normalized_metering_values n ON (n.company_id,n.id,n.source_metering_value_id)=(v.company_id,r.normalized_id,v.id)
    AND n.revision_status=''current''
    AND r.value_hash=gridex_utilts_binding.application_value_hash_v1(v)
    AND r.normalized_hash=gridex_utilts_binding.application_normalized_hash_v1(n)
  JOIN public.ediel_ack_transaction_results a ON (a.company_id,a.source_message_id,a.environment,a.source_transaction_id)
      =(r.company_id,s.id,p_environment,r.transaction_id)
    AND a.disposition=''accepted'' AND a.persistence_status=''persisted''
    AND a.planned_response_type=''positive_aperak'' AND (a.final_response_type IS NULL OR a.final_response_type=''positive_aperak'')
  JOIN public.meter_reading_series h ON (h.company_id,h.id,h.source_ediel_message_id)=(a.company_id,a.persisted_series_id,s.id)
    AND (v.source_request_id IS DISTINCT FROM q.id OR NOT h.is_current)
  JOIN gridex_utilts_binding.contracts c ON (c.company_id,c.series_id,c.environment,c.source_message_id,c.transaction_id)
      =(h.company_id,h.id,p_environment,s.id,r.transaction_id)
    AND decode(c.contract_hash,''hex'')=r.contract_hash
    AND c.contract#>>''{metering,capability}''=''write''
    AND c.contract#>>''{metering,sourceRequestId}''=q.id::text
    AND c.contract#>>''{metering,customerId}''=q.customer_id::text
    AND (c.contract#>>''{metering,siteId}'') IS NOT DISTINCT FROM q.site_id::text
    AND c.contract#>>''{metering,meteringPointId}''=q.metering_point_id::text
  WHERE (q.company_id,q.id)=(p_company_id,p_request_id) AND q.request_scope IN (''meter_values'',''billing_underlay'')
    AND v.is_current AND v.revision_status=''current'' AND v.source_system=''ediel_utilts''
    AND (v.reading_type,v.direction)=(p.direction,p.direction)
    AND isfinite(v.period_start) AND isfinite(v.period_end) AND v.period_start<v.period_end
    AND v.period_end>lower(p_sent_range) AND v.period_start<upper(p_sent_range)
  UNION ALL
  -- Only completed, current durable single-IDE'),
    -- The protected contract of the reply says which request it answers.
    ('public.gridex_sync_current_e66_request_v1(uuid,uuid,uuid,uuid,uuid[],jsonb)',1,
     'AND m.source_request_id = p_request_id AND m.metering_point_id',
     'AND c.contract#>>''{metering,sourceRequestId}'' = p_request_id::text AND m.metering_point_id'),
    ('gridex_utilts_binding.e66_sync_sources_match_v1(public.grid_owner_data_requests,text,uuid,uuid,uuid,uuid[])',1,
     '(q.company_id,env,q.id,v.source_ediel_message_id)',
     '(q.company_id,env,q.id,CASE WHEN v.source_request_id IS NOT DISTINCT FROM q.id THEN v.source_ediel_message_id ELSE source_id END)'),
    ('gridex_utilts_binding.e66_sync_sources_match_v1(public.grid_owner_data_requests,text,uuid,uuid,uuid,uuid[])',1,
     '      UNION SELECT v.source_ediel_message_id FROM request_values v WHERE v.is_current',
     '      UNION SELECT v.source_ediel_message_id FROM request_values v WHERE v.is_current
      UNION SELECT r.source_message_id FROM public.ediel_messages x
        JOIN gridex_utilts_binding.metering_application_receipts r
          ON (r.company_id,r.environment,r.source_message_id)=(x.company_id,x.environment,x.id)
        WHERE (x.company_id,x.environment,x.grid_owner_data_request_id)=(q.company_id,env,q.id)'),
    ('public.gridex_read_e66_request_response_history_v1(uuid,uuid,text,integer)',1,
     'AND (v.source_request_id,v.metering_point_id)=(q.id,q.metering_point_id)',
     'AND v.metering_point_id=q.metering_point_id'),
    ('gridex_e66_intake.open_delivery_case_v1(gridex_e66_intake.work,text)',2,
     'delivery_case_text_v1(p_code,','delivery_case_text_v2(w,p_code,'),
    ('gridex_e66_intake.hold_point_delivery_v1(gridex_e66_intake.work,text,uuid,text,uuid)',2,
     'delivery_case_text_v1(p_reason,','delivery_case_text_v2(w,p_reason,'),
    -- The reply is due within thirty minutes and only a person can decide.
    ('gridex_e66_intake.open_delivery_case_v1(gridex_e66_intake.work,text)',1,'''warning'',w.environment','CASE WHEN p_code=''utilts_consumption_correction_not_newer'' THEN ''critical'' ELSE ''warning'' END,w.environment'),
    ('gridex_e66_intake.open_delivery_case_v1(gridex_e66_intake.work,text)',1,
     'reason=gridex_e66_intake.delivery_case_text_v2(w,p_code,false)',
     'severity=CASE WHEN p_code=''utilts_consumption_correction_not_newer'' THEN ''critical'' ELSE ''warning'' END,
      reason=gridex_e66_intake.delivery_case_text_v2(w,p_code,false)'),
    ('gridex_e66_intake.hold_point_delivery_v1(gridex_e66_intake.work,text,uuid,text,uuid)',1,'''warning'',w.environment','CASE WHEN p_reason=''utilts_consumption_correction_not_newer'' THEN ''critical'' ELSE ''warning'' END,w.environment'),
    ('gridex_e66_intake.hold_point_delivery_v1(gridex_e66_intake.work,text,uuid,text,uuid)',1,
     'reason=gridex_e66_intake.delivery_case_text_v2(w,p_reason,true)',
     'severity=CASE WHEN p_reason=''utilts_consumption_correction_not_newer'' THEN ''critical'' ELSE ''warning'' END,
      reason=gridex_e66_intake.delivery_case_text_v2(w,p_reason,true)'),
    -- The same rows as before, but found through an index.
    ('gridex_e66_intake.consume_owned_e66_meter_scoped_v1(uuid,uuid,text,integer,uuid,jsonb,uuid[])',1,
     'AND (h.id=sc046_old.id OR h.id IN (SELECT a.persisted_series_id','AND h.id=ANY(ARRAY(SELECT sc046_old.id UNION ALL SELECT a.persisted_series_id'),
    ('gridex_e66_intake.consume_owned_e66_meter_scoped_v1(uuid,uuid,text,integer,uuid,jsonb,uuid[])',2,
     'WHERE jsonb_build_array(h.company_id::text,',
     'WHERE h.company_id=p_company_id AND coalesce(h.external_metering_point_id,'''')=coalesce(sc046_own.external_metering_point_id,'''')
     AND coalesce(h.period_start,''-infinity''::timestamptz)=coalesce(sc046_own.period_start,''-infinity''::timestamptz)
     AND jsonb_build_array(h.company_id::text,'),
    ('gridex_e66_intake.meter_source_probe_v1(uuid,uuid,text,integer)',1,
     'WHERE jsonb_build_array(h.company_id::text,',
     'WHERE h.company_id=p_company_id AND coalesce(h.external_metering_point_id,'''')=coalesce(series_row.external_metering_point_id,'''')
     AND coalesce(h.period_start,''-infinity''::timestamptz)=coalesce(series_row.period_start,''-infinity''::timestamptz)
     AND jsonb_build_array(h.company_id::text,')
  ) AS patches(target,times,anchor,replacement) LOOP
    SELECT pg_get_functiondef(p.oid),p.prosrc INTO STRICT def,body FROM pg_proc p WHERE p.oid=item.target::regprocedure;
    IF array_length(string_to_array(body,item.anchor),1)<>item.times+1
    THEN RAISE EXCEPTION 'e66_reply_anchor_changed: % %',item.target,item.anchor; END IF;
    EXECUTE replace(def,body,replace(body,item.anchor,item.replacement));
  END LOOP;
END
$patch$;

SELECT gridex_ediel_wire_namespace.inspect_legacy_v1();
COMMIT;
