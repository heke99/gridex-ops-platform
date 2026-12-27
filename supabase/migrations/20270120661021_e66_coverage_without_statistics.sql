-- r4456, 25.23: frågan om vilka timmar som ett svar täcker läste alla timmar mot alla när tabellerna saknade färsk statistik.
-- 2 000 timmar tog då runt 17 sekunder. Varje led slås nu upp på sin egen nyckel. OFFSET 0 gör att planen följer den ordningen
-- även utan statistik. Villkoren är desamma, så svaret är detsamma. Texten byts på plats, så tillägget i
-- 20270120653201 följer med när det finns.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL check_function_bodies = on;

DO $speed$
DECLARE
  v_name constant regprocedure := 'gridex_utilts_binding.e66_protected_request_coverage_v1(uuid,uuid,text,tstzrange)'::regprocedure;
  v_definition text := pg_get_functiondef(v_name);
  item record; v_times integer;
BEGIN
  FOR item IN SELECT * FROM (VALUES
    (1,1,$o$  JOIN public.metering_values v ON (v.company_id,v.source_request_id,v.metering_point_id)=(q.company_id,q.id,q.metering_point_id)
    AND v.customer_id IS NOT DISTINCT FROM q.customer_id
  JOIN public.ediel_messages s ON (s.company_id,s.id,s.environment,s.grid_owner_data_request_id)=(v.company_id,v.source_ediel_message_id,p_environment,q.id)
    AND s.direction='inbound' AND s.message_standard='edifact' AND s.message_family='UTILTS' AND s.message_code='E66'
    AND s.metering_point_id=q.metering_point_id AND s.customer_id IS NOT DISTINCT FROM q.customer_id
    AND s.site_id IS NOT DISTINCT FROM q.site_id
  JOIN gridex_utilts_binding.metering_application_receipts r
    ON (r.company_id,r.environment,r.source_message_id,r.value_id,r.transaction_id)=(v.company_id,p_environment,s.id,v.id,v.source_transaction_reference)
$o$,$n$  JOIN public.ediel_messages s ON (s.company_id,s.environment,s.grid_owner_data_request_id)=(q.company_id,p_environment,q.id)
    AND s.direction='inbound' AND s.message_standard='edifact' AND s.message_family='UTILTS' AND s.message_code='E66'
    AND s.metering_point_id=q.metering_point_id AND s.customer_id IS NOT DISTINCT FROM q.customer_id
    AND s.site_id IS NOT DISTINCT FROM q.site_id
  JOIN gridex_utilts_binding.metering_application_receipts r ON (r.company_id,r.environment,r.source_message_id)=(q.company_id,p_environment,s.id)
  JOIN LATERAL (SELECT x.* FROM public.metering_values x WHERE x.id=r.value_id OFFSET 0) v
    ON (v.company_id,v.source_request_id,v.metering_point_id)=(q.company_id,q.id,q.metering_point_id)
    AND v.customer_id IS NOT DISTINCT FROM q.customer_id
    AND (v.source_ediel_message_id,v.source_transaction_reference)=(s.id,r.transaction_id)
$n$),
    (0,1,$o$JOIN public.metering_values v ON (v.company_id,v.id,v.metering_point_id)$o$,$n$JOIN LATERAL (SELECT x.* FROM public.metering_values x WHERE x.id=r.value_id OFFSET 0) v ON (v.company_id,v.id,v.metering_point_id)$n$),
    (1,2,$o$JOIN public.metering_value_sources l
    ON (l.id,$o$,$n$JOIN LATERAL (SELECT x.* FROM public.metering_value_sources x WHERE x.id=r.source_link_id OFFSET 0) l
    ON (l.id,$n$),
    (1,2,$o$JOIN public.normalized_metering_values n ON (n.company_id,n.id,n.source_metering_value_id)=(v.company_id,r.normalized_id,v.id)$o$,$n$JOIN LATERAL (SELECT x.* FROM public.normalized_metering_values x WHERE x.id=r.normalized_id OFFSET 0) n ON (n.company_id,n.id,n.source_metering_value_id)=(v.company_id,r.normalized_id,v.id)$n$),
    (1,2,$o$JOIN public.ediel_ack_transaction_results a ON (a.company_id,a.source_message_id,a.environment,a.source_transaction_id)$o$,$n$JOIN LATERAL (SELECT x.* FROM public.ediel_ack_transaction_results x WHERE x.source_message_id=s.id OFFSET 0) a ON (a.company_id,a.source_message_id,a.environment,a.source_transaction_id)$n$),
    (1,2,$o$JOIN public.meter_reading_series h ON (h.company_id,h.id,h.source_ediel_message_id)=(a.company_id,a.persisted_series_id,s.id)$o$,$n$JOIN LATERAL (SELECT x.* FROM public.meter_reading_series x WHERE x.id=a.persisted_series_id OFFSET 0) h ON (h.company_id,h.id,h.source_ediel_message_id)=(a.company_id,a.persisted_series_id,s.id)$n$),
    (1,2,$o$JOIN gridex_utilts_binding.contracts c ON$o$,$n$JOIN LATERAL (SELECT x.* FROM gridex_utilts_binding.contracts x WHERE x.series_id=h.id OFFSET 0) c ON$n$),
    (1,1,$o$JOIN public.metering_value_sources l ON (l.company_id,l.metering_value_id)$o$,$n$JOIN LATERAL (SELECT x.* FROM public.metering_value_sources x WHERE x.metering_value_id=v.id AND x.company_id=v.company_id OFFSET 0) l ON (l.company_id,l.metering_value_id)$n$),
    (1,1,$o$JOIN gridex_e66_intake.matched_request_basis b
$o$,$n$JOIN LATERAL (SELECT x.* FROM gridex_e66_intake.matched_request_basis x WHERE x.source_id=l.source_ediel_message_id OFFSET 0) b
$n$),
    (1,1,$o$JOIN gridex_e66_intake.completions d
$o$,$n$JOIN LATERAL (SELECT x.* FROM gridex_e66_intake.completions x WHERE x.source_id=b.source_id OFFSET 0) d
$n$),
    (1,1,$o$JOIN gridex_e66_metering_stage.jobs j
$o$,$n$JOIN LATERAL (SELECT x.* FROM gridex_e66_metering_stage.jobs x WHERE x.source_id=d.source_id OFFSET 0) j
$n$),
    (1,1,$o$JOIN public.ediel_ack_transaction_results a
$o$,$n$JOIN LATERAL (SELECT x.* FROM public.ediel_ack_transaction_results x WHERE x.source_message_id=j.source_id OFFSET 0) a
$n$),
    (1,1,$o$JOIN public.meter_reading_series h ON (h.company_id,h.id,h.source_ediel_message_id)=(a.company_id,a.persisted_series_id,j.source_id)$o$,$n$JOIN LATERAL (SELECT x.* FROM public.meter_reading_series x WHERE x.id=a.persisted_series_id OFFSET 0) h ON (h.company_id,h.id,h.source_ediel_message_id)=(a.company_id,a.persisted_series_id,j.source_id)$n$),
    (1,1,$o$JOIN gridex_e66_metering_stage.effects e
$o$,$n$JOIN LATERAL (SELECT x.* FROM gridex_e66_metering_stage.effects x WHERE x.normalized_id=l.normalized_metering_value_id OFFSET 0) e
$n$),
    (1,1,$o$JOIN public.normalized_metering_values n ON (n.company_id,n.id,n.source_metering_value_id)=(j.company_id,e.normalized_id,v.id)$o$,$n$JOIN LATERAL (SELECT x.* FROM public.normalized_metering_values x WHERE x.id=e.normalized_id OFFSET 0) n ON (n.company_id,n.id,n.source_metering_value_id)=(j.company_id,e.normalized_id,v.id)$n$)
  ) t(at_least,at_most,old_text,new_text) LOOP
    v_times := cardinality(string_to_array(v_definition,item.old_text))-1;
    IF v_times<item.at_least OR v_times>item.at_most THEN
      RAISE EXCEPTION 'e66_coverage_text_changed: %', left(item.old_text,90) USING ERRCODE='55000';
    END IF;
    v_definition := replace(v_definition,item.old_text,item.new_text);
  END LOOP;
  EXECUTE v_definition;
END $speed$;
COMMIT;
