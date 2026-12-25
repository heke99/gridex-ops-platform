-- r4456: V32 G17. Internal evidence only, independent of activation.
BEGIN;
SET LOCAL lock_timeout='5s';
CREATE TABLE public.energy_sharing_point_tests(
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  company_id uuid NOT NULL,
  case_id uuid NOT NULL,
  point_id uuid NOT NULL REFERENCES public.energy_sharing_case_points(id) ON DELETE CASCADE,
  environment text NOT NULL CHECK(environment IN ('test','production')),
  evidence jsonb NOT NULL,
  recorded_by uuid NOT NULL,
  recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  FOREIGN KEY(company_id,case_id) REFERENCES public.energy_sharing_cases(company_id,id) ON DELETE CASCADE
);
CREATE INDEX sharing_point_tests_latest ON public.energy_sharing_point_tests(company_id,case_id,point_id,environment,id DESC);
ALTER TABLE public.energy_sharing_point_tests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.energy_sharing_point_tests FORCE ROW LEVEL SECURITY;
REVOKE ALL ON public.energy_sharing_point_tests FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT ON public.energy_sharing_point_tests TO authenticated;
CREATE POLICY sharing_point_tests_company ON public.energy_sharing_point_tests FOR SELECT TO authenticated
 USING (public.gridex_can_read_company(company_id));
CREATE POLICY sharing_point_tests_fence ON public.energy_sharing_point_tests AS RESTRICTIVE FOR ALL TO authenticated
 USING (public.gridex_can_read_company(company_id)
   AND public.gridex_actor_has_company_permission((SELECT auth.uid()),company_id,'ediel.energy_sharing.manage')
   AND case_id NOT IN (SELECT gridex_protected_customers.hidden_owned_from_caller_v1(false)))
 WITH CHECK (false);
INSERT INTO public.platform_table_classification(table_name,kind,rationale,null_company_meaning,classified_by)
 VALUES ('energy_sharing_point_tests','tenant','Provunderlag per delningspunkt med samma gallring som ärendet.',NULL,'migration:20270120440000');

CREATE FUNCTION public.gridex_sharing_point_tests_v1(p_company_id uuid,p_case_ids uuid[])
RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$
 SELECT coalesce(jsonb_agg(to_jsonb(t)),'[]') FROM (
   SELECT DISTINCT ON (case_id,point_id,environment) company_id,case_id,point_id,environment,evidence,recorded_at
   FROM public.energy_sharing_point_tests WHERE company_id=p_company_id AND case_id=ANY(p_case_ids)
   ORDER BY case_id,point_id,environment,id DESC
 ) t
$$;

CREATE FUNCTION public.gridex_sharing_point_test_v1(p_company_id uuid,p_case_id uuid,p_point_id uuid,p_environment text,p_evidence jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
  actor uuid:=auth.uid();
  customer uuid;
  kind text;
  previous public.energy_sharing_point_tests;
  field text;
  report boolean;
  versions jsonb;
BEGIN
  IF (public.gridex_can_read_company(p_company_id) AND
      public.gridex_actor_has_company_permission(actor,p_company_id,'ediel.energy_sharing.manage')) IS NOT TRUE THEN
    RAISE EXCEPTION 'energy_sharing_forbidden' USING ERRCODE='42501';
  END IF;
  SELECT c.customer_id,p.point_type INTO customer,kind
    FROM public.energy_sharing_cases c JOIN public.energy_sharing_case_points p
    ON (p.company_id,p.case_id)=(c.company_id,c.id)
    WHERE c.company_id=p_company_id AND c.id=p_case_id AND p.id=p_point_id AND c.status='bekraftad'
    FOR SHARE OF c FOR UPDATE OF p;
  IF NOT FOUND THEN RAISE EXCEPTION 'energy_sharing_case_not_found' USING ERRCODE='42501'; END IF;
  PERFORM gridex_protected_customers.assert_caller_v1(p_company_id,customer);

  IF (p_environment IN ('test','production') AND jsonb_typeof(p_evidence)='object'
      AND jsonb_typeof(p_evidence->'participant')='boolean') IS NOT TRUE THEN RAISE EXCEPTION 'sharing_test_invalid'; END IF;
  report:=(p_evidence-ARRAY['participant','scopeDecision'])<>'{}'::jsonb;
  -- Rapporten gäller samma utgåva för PRODAT och dess APERAK, även före provstart.
  IF report THEN
    versions:=gridex_ediel_rules.param('PRODAT-VERSION-SAND','versioner',
      TIMESTAMP '2027-04-01' AT TIME ZONE 'Europe/Stockholm');
    IF jsonb_typeof(versions) IS DISTINCT FROM 'array' OR versions IS DISTINCT FROM jsonb_build_array(versions->0)
       OR jsonb_typeof(versions->0) IS DISTINCT FROM 'string' OR btrim(versions->>0)='' THEN
      RAISE EXCEPTION 'sharing_test_invalid';
    END IF;
  END IF;
  IF report AND (p_evidence->'participant'='true'::jsonb
      AND p_evidence-ARRAY['scopeDecision','decision','reference','participant']=jsonb_build_object(
        'pointFunction',CASE kind WHEN 'uttag' THEN 'consumption' WHEN 'inmatning' THEN 'production' END,
        'process','measurementAccess','role','DGI','purpose','S19','minutes',15,'prodat',versions->0,'aperak',versions->0)) IS NOT TRUE
    THEN RAISE EXCEPTION 'sharing_test_invalid'; END IF;
  FOREACH field IN ARRAY ARRAY['scopeDecision','decision','reference'] LOOP
    CONTINUE WHEN NOT report AND field<>'scopeDecision';
    IF (jsonb_typeof(p_evidence->field)='string' AND length(btrim(p_evidence->>field)) BETWEEN 1 AND 256
        AND p_evidence->>field !~ '[[:cntrl:]]' AND btrim(p_evidence->>field)=p_evidence->>field) IS NOT TRUE
      THEN RAISE EXCEPTION 'sharing_test_invalid'; END IF;
  END LOOP;
  SELECT * INTO previous FROM public.energy_sharing_point_tests
    WHERE company_id=p_company_id AND case_id=p_case_id AND point_id=p_point_id AND environment=p_environment
    ORDER BY id DESC LIMIT 1;
  IF previous.evidence=p_evidence THEN RETURN jsonb_build_object('result','unchanged'); END IF;
  INSERT INTO public.energy_sharing_point_tests(company_id,case_id,point_id,environment,evidence,recorded_by)
    VALUES(p_company_id,p_case_id,p_point_id,p_environment,p_evidence,actor);
  RETURN jsonb_build_object('result','recorded');
END
$$;
REVOKE ALL ON FUNCTION public.gridex_sharing_point_test_v1(uuid,uuid,uuid,text,jsonb),public.gridex_sharing_point_tests_v1(uuid,uuid[]) FROM PUBLIC,anon,service_role;
GRANT EXECUTE ON FUNCTION public.gridex_sharing_point_test_v1(uuid,uuid,uuid,text,jsonb),public.gridex_sharing_point_tests_v1(uuid,uuid[]) TO authenticated;
COMMIT;
