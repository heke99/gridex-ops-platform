-- r4456: GD4, NY.66. An administrative timestamp is not a delivery day.
BEGIN;
SET LOCAL check_function_bodies=on;
SET LOCAL lock_timeout='5s';

ALTER TABLE public.energy_sharing_cases
 ADD COLUMN sharing_end_date date,
 ADD COLUMN reviewed_version_at_close timestamptz,
 ADD CONSTRAINT sharing_end_scope CHECK (
   (sharing_end_date IS NULL AND reviewed_version_at_close IS NULL)
   OR (status='avslutad' AND reviewed_version_at_close IS NOT NULL AND sharing_end_date IS NOT NULL
       AND isfinite(sharing_end_date) AND sharing_start_date IS NOT NULL AND sharing_end_date>=sharing_start_date)
 );

-- Leave undated legacy closures unresolved. The original transition RPC
-- cannot close new cases without recording the last delivery day.
CREATE FUNCTION gridex_production_settings.require_sharing_end_v1()
RETURNS trigger LANGUAGE plpgsql SET search_path TO pg_catalog AS $$
BEGIN
 IF NEW.status='avslutad' AND NEW.sharing_end_date IS NULL THEN
   RAISE EXCEPTION 'energy_sharing_end_date_required' USING ERRCODE='22023';
 END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION gridex_production_settings.require_sharing_end_v1() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER require_sharing_end BEFORE INSERT OR UPDATE OF status ON public.energy_sharing_cases
 FOR EACH ROW EXECUTE FUNCTION gridex_production_settings.require_sharing_end_v1();

CREATE FUNCTION public.gridex_energy_sharing_end_v1(p_company_id uuid,p_case_id uuid,p_last_day date,p_note text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog AS $$
DECLARE
 actor uuid:=auth.uid();
 c public.energy_sharing_cases;
 note text:=nullif(btrim(p_note),'');
BEGIN
 IF actor IS NULL OR public.gridex_actor_has_company_permission(actor,p_company_id,'ediel.energy_sharing.manage') IS NOT TRUE
 THEN RAISE EXCEPTION 'energy_sharing_forbidden' USING ERRCODE='42501'; END IF;
 SELECT * INTO c FROM public.energy_sharing_cases WHERE company_id=p_company_id AND id=p_case_id FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'energy_sharing_case_not_found' USING ERRCODE='P0002'; END IF;
 PERFORM gridex_protected_customers.assert_caller_v1(p_company_id,c.customer_id);
 IF c.status<>'bekraftad' THEN RAISE EXCEPTION 'energy_sharing_transition_invalid' USING ERRCODE='23514'; END IF;
 IF length(note)>1000 THEN RAISE EXCEPTION 'energy_sharing_invalid_command' USING ERRCODE='22023'; END IF;
 IF (isfinite(p_last_day) AND p_last_day>=c.sharing_start_date) IS NOT TRUE
 THEN RAISE EXCEPTION 'energy_sharing_end_date_required' USING ERRCODE='22023'; END IF;
 UPDATE public.energy_sharing_cases
 SET status='avslutad',sharing_end_date=p_last_day,reviewed_version_at_close=c.updated_at,
     handler_note=coalesce(note,handler_note),closed_at=now(),updated_at=now(),
     retain_until=now()+interval '36 months'
 WHERE company_id=p_company_id AND id=p_case_id;
 INSERT INTO public.audit_logs(company_id,actor_user_id,entity_type,entity_id,action,old_values,new_values,metadata)
 VALUES(p_company_id,actor,'energy_sharing_case',p_case_id::text,'energy_sharing.avslutad',
    jsonb_build_object('status',c.status),jsonb_build_object('status','avslutad','sharing_end_date',p_last_day),
    jsonb_build_object('manual',true,'note_recorded',note IS NOT NULL));
 RETURN jsonb_build_object('caseId',p_case_id,'from',c.status,'to','avslutad','lastDay',p_last_day);
END $$;
REVOKE ALL ON FUNCTION public.gridex_energy_sharing_end_v1(uuid,uuid,date,text) FROM PUBLIC,anon,service_role;
GRANT EXECUTE ON FUNCTION public.gridex_energy_sharing_end_v1(uuid,uuid,date,text) TO authenticated;

-- Closing does not change a decision. A review invalidated before closure
-- must remain invalid, including when a later decision was revoked.
DO $migration$
DECLARE
 body text:=pg_get_functiondef('gridex_production_settings.sharing_review_v1(uuid,uuid,uuid,uuid,date)'::regprocedure);
 needle text:=$a$c.status='bekraftad' AND c.updated_at=r.case_updated_at$a$;
BEGIN
 IF cardinality(string_to_array(body,needle))<>2 THEN RAISE EXCEPTION 'sharing_review_closure_source_changed'; END IF;
 EXECUTE replace(body,needle,$a$(
     (c.status='bekraftad' AND c.updated_at=r.case_updated_at)
     OR (c.status='avslutad' AND c.closed_at=c.updated_at AND c.reviewed_version_at_close=r.case_updated_at
         AND p_day<=c.sharing_end_date)
   )$a$);
END $migration$;
COMMIT;
