-- NY.66, GD1–GD6, SV.10. Prövningen avser en anmäld andel av den
-- uppmätta inmatningen. Registerandelarna beskriver varsin punkttyp.
BEGIN;
SET LOCAL check_function_bodies = on;
SET LOCAL lock_timeout = '5s';

CREATE UNIQUE INDEX energy_sharing_point_review_key ON public.energy_sharing_case_points(company_id,case_id,id);
CREATE TABLE gridex_production_settings.energy_sharing_pair_reviews (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 company_id uuid NOT NULL,
 case_id uuid NOT NULL,
 input_point_id uuid NOT NULL,
 output_point_id uuid NOT NULL,
 seq bigint GENERATED ALWAYS AS IDENTITY,
 case_updated_at timestamptz NOT NULL,
 share numeric(7,6) CHECK (share>0 AND share<=1),
 valid_from date,
 valid_to date,
 network_start date,
 request_day date,
 checks jsonb,
 revoked boolean NOT NULL,
 evidence_reference text NOT NULL CHECK (btrim(evidence_reference)<>''),
 created_by uuid NOT NULL,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 FOREIGN KEY (company_id,case_id,input_point_id) REFERENCES public.energy_sharing_case_points(company_id,case_id,id) ON DELETE CASCADE,
 FOREIGN KEY (company_id,case_id,output_point_id) REFERENCES public.energy_sharing_case_points(company_id,case_id,id) ON DELETE CASCADE,
 CHECK (input_point_id<>output_point_id),
 CHECK (revoked OR (share IS NOT NULL AND valid_from IS NOT NULL AND (valid_to IS NULL OR valid_to>=valid_from)
   AND network_start IS NOT NULL AND request_day IS NOT NULL AND checks IS NOT NULL
   AND checks='{"GD1":true,"GD2":true,"GD3":true,"GD4":true,"GD5":true,"GD6":true}'::jsonb))
);
CREATE INDEX energy_sharing_pair_review_latest ON gridex_production_settings.energy_sharing_pair_reviews
 (company_id,case_id,input_point_id,output_point_id,seq DESC);
-- Gallras med ärendet. Ingen direkt skrivning av klienter.
CREATE TRIGGER energy_sharing_review_no_edit BEFORE UPDATE ON gridex_production_settings.energy_sharing_pair_reviews
 FOR EACH ROW EXECUTE FUNCTION gridex_production_settings.immutable_v1();
ALTER TABLE gridex_production_settings.energy_sharing_pair_reviews ENABLE ROW LEVEL SECURITY;
ALTER TABLE gridex_production_settings.energy_sharing_pair_reviews FORCE ROW LEVEL SECURITY;
REVOKE ALL ON gridex_production_settings.energy_sharing_pair_reviews FROM PUBLIC, anon, authenticated, service_role;
INSERT INTO public.platform_table_classification(table_name,kind,rationale,null_company_meaning,classified_by) VALUES
 ('gridex_production_settings.energy_sharing_pair_reviews','tenant','Declared production share for two registered points of a single company and case',NULL,'migration:20270120409999')
 ON CONFLICT (table_name) DO NOTHING;

-- Skyddad identitet prövas även för motpartens anläggning.
CREATE FUNCTION gridex_production_settings.may_review_pair_v1(c uuid,k uuid,i uuid,o uuid,actor uuid)
RETURNS boolean LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE persons uuid[]; person uuid;
BEGIN
 SELECT ARRAY[x.customer_id,mi.customer_id,mo.customer_id] INTO STRICT persons
 FROM public.energy_sharing_cases x
 JOIN public.energy_sharing_case_points a ON a.company_id=x.company_id AND a.case_id=x.id AND a.id=i AND a.point_type='inmatning'
 JOIN public.energy_sharing_case_points b ON b.company_id=x.company_id AND b.case_id=x.id AND b.id=o AND b.point_type='uttag'
 JOIN public.metering_points mi ON mi.company_id=x.company_id AND mi.ediel_metering_point_id=a.metering_point_id AND mi.archived_at IS NULL
 JOIN public.metering_points mo ON mo.company_id=x.company_id AND mo.ediel_metering_point_id=b.metering_point_id AND mo.archived_at IS NULL
 WHERE x.company_id=c AND x.id=k AND a.metering_point_id<>b.metering_point_id;
 FOR person IN SELECT DISTINCT unnest(persons) LOOP
   IF person IS NULL OR NOT EXISTS (SELECT FROM public.customers WHERE company_id=c AND id=person)
     OR (public.gridex_protected_customer_access_v1(c,actor,person,'case') IN ('none','allowed')) IS NOT TRUE
   THEN RETURN false; END IF;
 END LOOP;
 RETURN true;
EXCEPTION WHEN no_data_found OR too_many_rows THEN RETURN false;
END $$;

CREATE FUNCTION public.gridex_record_energy_sharing_pair_v1(p_company_id uuid,p_case_id uuid,
 p_input_point_id uuid,p_output_point_id uuid,p_review jsonb)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE actor uuid:=auth.uid(); c public.energy_sharing_cases; a public.energy_sharing_case_points; b public.energy_sharing_case_points;
 result uuid; fraction numeric; lo date; hi date; network_day date; requested date; revoke_pair boolean;
 evidence text:=nullif(btrim(p_review->>'evidenceReference'),'');
BEGIN
 IF actor IS NULL OR public.gridex_actor_has_company_permission(actor,p_company_id,'ediel.energy_sharing.manage') IS NOT TRUE
 THEN RAISE EXCEPTION 'energy_sharing_forbidden' USING ERRCODE='42501'; END IF;
 SELECT * INTO c FROM public.energy_sharing_cases WHERE company_id=p_company_id AND id=p_case_id FOR UPDATE;
 IF NOT FOUND OR c.status<>'bekraftad' OR gridex_production_settings.may_review_pair_v1(
    p_company_id,p_case_id,p_input_point_id,p_output_point_id,actor) IS NOT TRUE
 THEN RAISE EXCEPTION 'energy_sharing_forbidden' USING ERRCODE='42501'; END IF;
 IF jsonb_typeof(p_review) IS DISTINCT FROM 'object' OR jsonb_typeof(p_review->'revoked') IS DISTINCT FROM 'boolean'
    OR jsonb_typeof(p_review->'evidenceReference') IS DISTINCT FROM 'string' OR evidence IS NULL
    OR EXISTS (SELECT FROM jsonb_object_keys(p_review) k WHERE k NOT IN
      ('share','validFrom','validTo','networkStart','requestDay','evidenceReference','checks','revoked','reviewId'))
 THEN RAISE EXCEPTION 'energy_sharing_review_invalid'; END IF;
 revoke_pair:=(p_review->>'revoked')::boolean;
 IF revoke_pair THEN
   IF (SELECT r.revoked OR r.id::text IS DISTINCT FROM (p_review->>'reviewId') FROM gridex_production_settings.energy_sharing_pair_reviews r
      WHERE r.company_id=p_company_id AND r.case_id=c.id AND r.input_point_id=p_input_point_id
        AND r.output_point_id=p_output_point_id ORDER BY r.seq DESC LIMIT 1) IS NOT FALSE
   THEN RAISE EXCEPTION 'energy_sharing_review_missing'; END IF;
 ELSE
   SELECT * INTO STRICT a FROM public.energy_sharing_case_points WHERE company_id=p_company_id AND case_id=c.id AND id=p_input_point_id;
   SELECT * INTO STRICT b FROM public.energy_sharing_case_points WHERE company_id=p_company_id AND case_id=c.id AND id=p_output_point_id;
   IF p_review->'checks' IS DISTINCT FROM '{"GD1":true,"GD2":true,"GD3":true,"GD4":true,"GD5":true,"GD6":true}'::jsonb
      OR (p_review->>'share' ~ '^(0[.][0-9]{1,6}|1([.]0{1,6})?)$') IS NOT TRUE
      OR EXISTS (SELECT FROM unnest(ARRAY['validFrom','validTo','networkStart','requestDay']) k
        WHERE p_review->>k IS NOT NULL AND p_review->>k !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$')
   THEN RAISE EXCEPTION 'energy_sharing_review_invalid'; END IF;
   BEGIN
     fraction:=(p_review->>'share')::numeric;
     lo:=(p_review->>'validFrom')::date; hi:=(p_review->>'validTo')::date;
     network_day:=(p_review->>'networkStart')::date; requested:=(p_review->>'requestDay')::date;
   EXCEPTION WHEN data_exception THEN RAISE EXCEPTION 'energy_sharing_review_invalid'; END;
   IF fraction<=0 OR lo IS NULL OR hi<lo OR c.sharing_start_date IS NULL
      OR lo<greatest(c.sharing_start_date,a.valid_from,b.valid_from)
      OR coalesce(hi,'infinity'::date)>least(a.valid_to,b.valid_to)
      OR network_day IS NULL OR requested IS NULL
      OR requested>(public.gridex_ediel_smode_now_v1() AT TIME ZONE 'Europe/Stockholm')::date
      OR public.gridex_energy_sharing_start_window_v1(c.sharing_start_date,requested,
         greatest(network_day,public.gridex_energy_sharing_case_network_start_v1(p_company_id,c.id)))->>'result' IS DISTINCT FROM 'ok'
   THEN RAISE EXCEPTION 'energy_sharing_review_dates'; END IF;
 END IF;
 INSERT INTO gridex_production_settings.energy_sharing_pair_reviews(company_id,case_id,input_point_id,output_point_id,
   case_updated_at,share,valid_from,valid_to,network_start,request_day,checks,revoked,evidence_reference,created_by)
 VALUES(p_company_id,c.id,p_input_point_id,p_output_point_id,c.updated_at,fraction,lo,hi,network_day,requested,
   CASE WHEN NOT revoke_pair THEN p_review->'checks' END,revoke_pair,evidence,actor) RETURNING id INTO result;
 RETURN result;
END $$;

-- Välj alltid senaste prövning först. Äldre rader får aldrig dyka upp igen vid återkallelse.
CREATE FUNCTION gridex_production_settings.sharing_review_v1(p_company_id uuid,p_case_id uuid,
 p_input_point_id uuid,p_output_point_id uuid,p_day date)
RETURNS jsonb LANGUAGE sql STABLE SET search_path = pg_catalog AS $$
 SELECT jsonb_build_object('reviewId',r.id,'share',trim_scale(r.share)::text)
 FROM (SELECT * FROM gridex_production_settings.energy_sharing_pair_reviews
    WHERE company_id=p_company_id AND case_id=p_case_id AND input_point_id=p_input_point_id
      AND output_point_id=p_output_point_id ORDER BY seq DESC LIMIT 1) r
 JOIN public.energy_sharing_cases c ON c.company_id=r.company_id AND c.id=r.case_id
 WHERE NOT r.revoked AND c.status='bekraftad' AND c.updated_at=r.case_updated_at
   AND p_day>=r.valid_from AND (r.valid_to IS NULL OR p_day<=r.valid_to)
   AND c.sharing_start_date>=greatest(r.network_start,public.gridex_energy_sharing_case_network_start_v1(c.company_id,c.id))
$$;
REVOKE ALL ON FUNCTION gridex_production_settings.may_review_pair_v1(uuid,uuid,uuid,uuid,uuid),
 gridex_production_settings.sharing_review_v1(uuid,uuid,uuid,uuid,date) FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION public.gridex_record_energy_sharing_pair_v1(uuid,uuid,uuid,uuid,jsonb) FROM PUBLIC,anon,service_role;
GRANT EXECUTE ON FUNCTION public.gridex_record_energy_sharing_pair_v1(uuid,uuid,uuid,uuid,jsonb) TO authenticated;
CREATE FUNCTION public.gridex_energy_sharing_pair_overview_v1(p_company_id uuid,p_case_ids uuid[])
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE actor uuid:=auth.uid(); result jsonb;
BEGIN
 IF actor IS NULL OR public.gridex_actor_has_company_permission(actor,p_company_id,'ediel.energy_sharing.manage') IS NOT TRUE
 THEN RAISE EXCEPTION 'energy_sharing_forbidden' USING ERRCODE='42501'; END IF;
 SELECT coalesce(jsonb_agg(jsonb_build_object('caseId',r.case_id,'reviewId',r.id,'inputPointId',r.input_point_id,
    'outputPointId',r.output_point_id,'share',trim_scale(r.share)::text,'revoked',r.revoked,'validFrom',r.valid_from,
    'validTo',r.valid_to,'evidenceReference',r.evidence_reference,'changed',r.case_updated_at<>c.updated_at)
    ORDER BY r.seq DESC),'[]'::jsonb) INTO result
 FROM (SELECT DISTINCT ON (case_id,input_point_id,output_point_id) * FROM gridex_production_settings.energy_sharing_pair_reviews
    WHERE company_id=p_company_id AND case_id=ANY(p_case_ids) ORDER BY case_id,input_point_id,output_point_id,seq DESC) r
 JOIN public.energy_sharing_cases c ON c.company_id=r.company_id AND c.id=r.case_id AND c.status='bekraftad'
 WHERE gridex_production_settings.may_review_pair_v1(r.company_id,r.case_id,r.input_point_id,r.output_point_id,actor);
 RETURN result;
END $$;
REVOKE ALL ON FUNCTION public.gridex_energy_sharing_pair_overview_v1(uuid,uuid[]) FROM PUBLIC,anon,service_role;
GRANT EXECUTE ON FUNCTION public.gridex_energy_sharing_pair_overview_v1(uuid,uuid[]) TO authenticated;
COMMIT;
