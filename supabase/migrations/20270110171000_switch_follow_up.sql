-- NY.17, T13. Handläggarens styrkta iakttagelser gäller bara den visade begäran.
BEGIN;
CREATE FUNCTION public.gridex_switch_follow_up_v1(p_company uuid,p_request uuid,p_original uuid,p_actor uuid,
  p_kind text,p_reference text,p_received date,p_answer uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
 r public.supplier_switch_requests%rowtype;
 m public.ediel_messages%rowtype;
 task public.customer_operation_tasks%rowtype;
 due timestamptz;
BEGIN
 IF public.gridex_actor_has_company_permission(p_actor,p_company,'switching.write') IS NOT TRUE THEN
   RAISE EXCEPTION 'switch_follow_up_denied';
 END IF;
 IF p_kind IS NULL OR p_kind NOT IN ('contact','obstacle','monthly','answer','waiting')
   OR coalesce(length(btrim(p_reference)),0) NOT BETWEEN 1 AND 240 THEN RAISE EXCEPTION 'switch_follow_up_evidence'; END IF;
 SELECT * INTO r FROM public.supplier_switch_requests WHERE company_id=p_company AND id=p_request
  AND outbound_z03_message_id=p_original AND z03_variant IN ('L','LK') FOR UPDATE;
 SELECT * INTO m FROM public.ediel_messages WHERE company_id=p_company AND id=r.outbound_z03_message_id
  AND direction='outbound' AND message_family='PRODAT' AND message_code='Z03' AND message_sent_at IS NOT NULL
  AND metering_point_id=r.metering_point_id;
 IF NOT FOUND THEN RAISE EXCEPTION 'switch_follow_up_missing'; END IF;
 IF p_kind='obstacle' THEN
  IF r.status NOT IN ('submitted','accepted','manual_followup_required') OR r.paused_at IS NOT NULL THEN
    RAISE EXCEPTION 'switch_follow_up_not_open'; END IF;
  UPDATE public.supplier_switch_requests SET paused_at=now(),paused_by=p_actor,pause_reason=btrim(p_reference),
    updated_at=now(),updated_by=p_actor WHERE company_id=p_company AND id=r.id;
 ELSIF p_kind IN ('waiting','monthly','answer') THEN
  SELECT * INTO task FROM public.customer_operation_tasks WHERE company_id=p_company AND customer_id=r.customer_id
    AND metering_point_id=r.metering_point_id AND metadata->>'originalId'=p_original::text
    AND metadata->>'switchId'=r.id::text AND metadata->>'watch'=CASE WHEN p_kind='waiting' THEN 'waiting' ELSE 'monthly' END
    FOR UPDATE;
  IF p_kind='answer' THEN
   IF task.id IS NULL OR task.status<>'open' OR NOT EXISTS(
     SELECT FROM public.ediel_messages a WHERE a.company_id=p_company AND a.environment=m.environment AND a.id=p_answer
      AND a.message_family='PRODAT' AND a.message_code IN ('Z06','Z10') AND a.direction='inbound'
      AND a.metering_point_id=r.metering_point_id AND a.sender_ediel_id=m.receiver_ediel_id
      AND a.receiver_ediel_id=m.sender_ediel_id AND a.message_received_at>=m.message_sent_at AND (a.message_received_at AT TIME ZONE 'Europe/Stockholm')::date>=(task.metadata->>'received')::date
   ) THEN RAISE EXCEPTION 'switch_follow_up_answer'; END IF;
   UPDATE public.customer_operation_tasks SET status='done',resolved_at=now(),updated_at=now(),updated_by=p_actor,
    metadata=metadata||jsonb_build_object('answerId',p_answer) WHERE company_id=p_company AND id=task.id;
  ELSE
   IF task.id IS NOT NULL THEN RETURN; END IF;
   IF p_kind='monthly' AND NOT EXISTS(SELECT FROM public.ediel_messages z WHERE z.company_id=p_company AND z.environment=m.environment
    AND z.id=r.inbound_z04_message_id AND z.metering_point_id=r.metering_point_id AND z.message_family='PRODAT'
    AND z.message_received_at>=m.message_sent_at AND z.message_code='Z04' AND z.direction='inbound' AND z.sender_ediel_id=m.receiver_ediel_id AND z.receiver_ediel_id=m.sender_ediel_id)
   THEN RAISE EXCEPTION 'switch_follow_up_confirmation'; END IF;
   IF p_kind='waiting' AND (r.z03_variant<>'LK' OR r.inbound_z04_message_id IS NOT NULL OR r.status<>'submitted')
    THEN RAISE EXCEPTION 'switch_follow_up_not_open'; END IF;
   IF p_received IS NULL OR p_received<(m.message_sent_at AT TIME ZONE 'Europe/Stockholm')::date
    OR p_received>(now() AT TIME ZONE 'Europe/Stockholm')::date THEN RAISE EXCEPTION 'switch_follow_up_date'; END IF;
   due:=CASE WHEN p_kind='monthly' THEN (p_received+41)::timestamp AT TIME ZONE 'Europe/Stockholm'
    ELSE public.gridex_withdrawal_business_day_end_v1((p_received+3)::timestamp AT TIME ZONE 'Europe/Stockholm') END;
   INSERT INTO public.customer_operation_tasks(company_id,customer_id,site_id,metering_point_id,task_type,priority,title,description,
     due_at,metadata,created_by,updated_by)
    VALUES(p_company,r.customer_id,r.site_id,r.metering_point_id,'inbound_ediel_mail_review','high',
     CASE WHEN p_kind='monthly' THEN 'Kontrollera Z06 eller Z10 för begärd upplösning' ELSE 'Följ upp uteblivet Z04LK' END,
     'Kontakta nätföretaget direkt om svar saknas vid fristen. Registrera kontakten på bytet.',due,
     jsonb_build_object('originalId',p_original,'switchId',r.id,'watch',p_kind,'received',p_received,'environment',m.environment),p_actor,p_actor);
  END IF;
 END IF;
 INSERT INTO public.supplier_switch_events(company_id,switch_request_id,event_type,message,payload,created_by)
 VALUES(p_company,r.id,'grid_follow_up',btrim(p_reference),jsonb_build_object('originalId',p_original,'action',p_kind,
  'received',p_received,'answerId',p_answer,'dueAt',due),p_actor);
END $$;
REVOKE ALL ON FUNCTION public.gridex_switch_follow_up_v1(uuid,uuid,uuid,uuid,text,text,date,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_switch_follow_up_v1(uuid,uuid,uuid,uuid,text,text,date,uuid) TO service_role;
COMMIT;
