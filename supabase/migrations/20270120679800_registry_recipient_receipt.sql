-- Läser om det finns ett kvitto för en mottagare i den senaste publikationen.
-- Används när svaret på en kontroll gick förlorat, innan någon försöker igen.
-- Svaret är bara en upplysning. Det godkänner inget och ändrar inget.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL check_function_bodies=on;

CREATE FUNCTION public.ediel_registry_recipient_receipt_v1(
 p_actor_user_id uuid,p_company_id uuid,p_receiver text
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog SET timezone='UTC'
 SET lock_timeout='2s' SET statement_timeout='60s' AS $$
DECLARE plan uuid; recorded timestamptz;
BEGIN
 PERFORM gridex_certificate_trust.lock_ca_root_v1(p_actor_user_id);
 IF (p_company_id IS NOT NULL AND p_receiver ~ '^[0-9]{5}$') IS NOT TRUE THEN RETURN NULL; END IF;
 SELECT s.plan_id INTO STRICT plan FROM gridex_registry_import.electricity_sources s
 WHERE s.file_time=(SELECT max(t.file_time) FROM gridex_registry_import.electricity_sources t);
 PERFORM FROM public.companies c WHERE c.id=p_company_id;
 IF NOT FOUND THEN RETURN NULL; END IF;
 SELECT max(r.recorded_at) INTO recorded
 FROM gridex_certificate_trust.registry_recipient_registrations r
 WHERE r.company_id=p_company_id AND r.receiver_ediel_id=p_receiver AND r.plan_id=plan;
 RETURN jsonb_build_object('companyId',p_company_id,'planId',plan,'receiverEdielId',p_receiver,
   'ageMs',CASE WHEN recorded IS NOT NULL
     THEN greatest(0,floor(extract(epoch from clock_timestamp()-recorded)*1000))::bigint END);
EXCEPTION WHEN no_data_found OR too_many_rows OR lock_not_available THEN RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION public.ediel_registry_recipient_receipt_v1(uuid,uuid,text)
 FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.ediel_registry_recipient_receipt_v1(uuid,uuid,text) TO service_role;
NOTIFY pgrst, 'reload schema';
COMMIT;
