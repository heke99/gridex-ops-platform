-- r4456: NY.61, NY.66, GD4. An external recipient is a declared point
-- only. Never resolve a person or read consumption in a different company.
BEGIN;
SET LOCAL check_function_bodies=on;
SET LOCAL lock_timeout='5s';

ALTER TABLE public.energy_sharing_case_points
 ADD COLUMN external_supplier boolean NOT NULL DEFAULT false,
 ADD CONSTRAINT sharing_external_recipient CHECK (
   NOT external_supplier OR (point_type='uttag' AND handler_note IS NOT NULL AND handler_note ~ '[^[:space:]]')
 );

CREATE FUNCTION public.gridex_energy_sharing_add_external_v1(
 p_company_id uuid,p_case_id uuid,p_metering_point_id text,p_share numeric,p_valid_from date,p_valid_to date,p_note text)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog AS $$
DECLARE
 actor uuid:=auth.uid();
 c public.energy_sharing_cases;
 note text:=btrim(p_note);
 result uuid;
BEGIN
 IF actor IS NULL OR public.gridex_actor_has_company_permission(actor,p_company_id,'ediel.energy_sharing.manage') IS NOT TRUE
 THEN RAISE EXCEPTION 'energy_sharing_forbidden' USING ERRCODE='42501'; END IF;
 SELECT * INTO c FROM public.energy_sharing_cases WHERE company_id=p_company_id AND id=p_case_id FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'energy_sharing_case_not_found' USING ERRCODE='P0002'; END IF;
 PERFORM gridex_protected_customers.assert_caller_v1(p_company_id,c.customer_id);
 IF c.status IN ('avvisad','avslutad') THEN RAISE EXCEPTION 'energy_sharing_case_closed' USING ERRCODE='23514'; END IF;
 IF (p_metering_point_id ~ '^[0-9]{18}$' AND p_share>0 AND p_share<=1 AND round(p_share,6)=p_share
     AND isfinite(p_valid_from) AND (p_valid_to IS NULL OR (isfinite(p_valid_to) AND p_valid_to>=p_valid_from))
     AND note ~ '[^[:space:]]' AND length(note)<=1000) IS NOT TRUE
 THEN RAISE EXCEPTION 'energy_sharing_external_invalid' USING ERRCODE='22023'; END IF;
 IF c.metering_point_id=p_metering_point_id OR EXISTS (
   SELECT FROM public.metering_points m WHERE m.company_id=p_company_id AND m.archived_at IS NULL
    AND p_metering_point_id IN (m.ediel_metering_point_id,m.metering_point_id,m.meter_point_id)
 ) OR EXISTS (
   SELECT FROM public.energy_sharing_case_points p WHERE p.company_id=p_company_id AND p.case_id=p_case_id
    AND p.metering_point_id=p_metering_point_id AND daterange(p.valid_from,p.valid_to,'[]') && daterange(p_valid_from,p_valid_to,'[]')
 ) THEN RAISE EXCEPTION 'energy_sharing_external_conflict' USING ERRCODE='23514'; END IF;
 IF (SELECT coalesce(sum(p.share),0) FROM public.energy_sharing_case_points p
    WHERE p.company_id=p_company_id AND p.case_id=p_case_id AND p.point_type='uttag'
     AND daterange(p.valid_from,p.valid_to,'[]') && daterange(p_valid_from,p_valid_to,'[]'))+p_share>1
 THEN RAISE EXCEPTION 'energy_sharing_share_total_exceeded' USING ERRCODE='23514'; END IF;
 INSERT INTO public.energy_sharing_case_points(company_id,case_id,metering_point_id,point_type,share,
    valid_from,valid_to,handler_note,created_by,external_supplier)
 VALUES(p_company_id,p_case_id,p_metering_point_id,'uttag',p_share,p_valid_from,p_valid_to,note,actor,true) RETURNING id INTO result;
 UPDATE public.energy_sharing_cases SET updated_at=clock_timestamp() WHERE company_id=p_company_id AND id=p_case_id;
 INSERT INTO public.audit_logs(company_id,actor_user_id,entity_type,entity_id,action,new_values,metadata)
 VALUES(p_company_id,actor,'energy_sharing_case',p_case_id::text,'energy_sharing.point_added',
   jsonb_build_object('point_id',result,'point_type','uttag','share',p_share,'valid_from',p_valid_from,
     'valid_to',p_valid_to,'external_supplier',true),jsonb_build_object('manual',true));
 RETURN result;
END $$;
REVOKE ALL ON FUNCTION public.gridex_energy_sharing_add_external_v1(uuid,uuid,text,numeric,date,date,text)
 FROM PUBLIC,anon,service_role;
GRANT EXECUTE ON FUNCTION public.gridex_energy_sharing_add_external_v1(uuid,uuid,text,numeric,date,date,text) TO authenticated;

-- Require the case owner and producer checks even when no local recipient
-- exists. A local recipient retains all protected-customer checks.
DO $migration$
DECLARE
 access_check text:=pg_get_functiondef('gridex_production_settings.may_review_pair_v1(uuid,uuid,uuid,uuid,uuid)'::regprocedure);
 review text:=pg_get_functiondef('gridex_production_settings.sharing_review_v1(uuid,uuid,uuid,uuid,date)'::regprocedure);
 patch record;
 needle text:=$a$'reviewId',r.id,'share',trim_scale(r.share)::text$a$;
BEGIN
 FOR patch IN SELECT * FROM (VALUES
   ('ARRAY[x.customer_id,mi.customer_id,mo.customer_id]',
    'CASE WHEN b.external_supplier THEN ARRAY[x.customer_id,mi.customer_id] ELSE ARRAY[x.customer_id,mi.customer_id,mo.customer_id] END'),
   ('JOIN public.metering_points mo ON mo.company_id=x.company_id AND mo.ediel_metering_point_id=b.metering_point_id',
    'LEFT JOIN public.metering_points mo ON mo.company_id=x.company_id AND b.metering_point_id IN (mo.ediel_metering_point_id,mo.metering_point_id,mo.meter_point_id)'),
   ('AND a.metering_point_id<>b.metering_point_id;',
    'AND a.metering_point_id<>b.metering_point_id
     AND ((b.external_supplier AND mo.id IS NULL) OR (NOT b.external_supplier AND mo.ediel_metering_point_id=b.metering_point_id));')
 ) AS changes(src,dst) LOOP
   IF cardinality(string_to_array(access_check,patch.src))<>2 THEN RAISE EXCEPTION 'sharing_external_access_source_changed'; END IF;
   access_check:=replace(access_check,patch.src,patch.dst);
 END LOOP;
 IF cardinality(string_to_array(review,needle))<>2 THEN RAISE EXCEPTION 'sharing_external_review_source_changed'; END IF;
 EXECUTE access_check;
 EXECUTE replace(review,needle,needle||$a$,'external',(
    SELECT o.external_supplier FROM public.energy_sharing_case_points o WHERE o.company_id=r.company_id
      AND o.case_id=r.case_id AND o.id=r.output_point_id AND o.point_type='uttag')$a$);
END $migration$;
COMMIT;
