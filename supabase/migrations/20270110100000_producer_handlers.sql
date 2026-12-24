-- B.Q20. En gemensam bevakning per uppdrag. Prövningens huvudansvarige ligger kvar.
SET lock_timeout='5s';

CREATE TABLE public.ediel_producer_handlers (
  company_id uuid NOT NULL,
  mandate_id uuid NOT NULL,
  handlers uuid[] NOT NULL CHECK(cardinality(handlers)>0 AND array_position(handlers,NULL) IS NULL),
  PRIMARY KEY(company_id,mandate_id),
  FOREIGN KEY(company_id,mandate_id) REFERENCES public.ediel_producer_mandates(company_id,id) ON DELETE CASCADE
);
ALTER TABLE public.ediel_producer_handlers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ediel_producer_handlers FORCE ROW LEVEL SECURITY;
REVOKE ALL ON public.ediel_producer_handlers FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT ON public.ediel_producer_handlers TO authenticated;
-- Mandatets befintliga RLS avgör även om handläggarna får visas för en skyddad kund.
CREATE POLICY producer_handlers_read ON public.ediel_producer_handlers FOR SELECT TO authenticated
  USING (public.gridex_actor_has_company_permission(auth.uid(),company_id,'metering.write')
    AND EXISTS (SELECT FROM public.ediel_producer_mandates m
      WHERE m.company_id=ediel_producer_handlers.company_id AND m.id=ediel_producer_handlers.mandate_id));
INSERT INTO public.platform_table_classification(table_name,kind,rationale,classified_by)
  VALUES ('ediel_producer_handlers','tenant','Handläggare för bolagets producentuppdrag','migration:20270110100000');

CREATE FUNCTION public.gridex_producer_assign_registrar_v1() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
  INSERT INTO public.ediel_producer_handlers(company_id,mandate_id,handlers)
    VALUES(NEW.company_id,NEW.id,ARRAY[NEW.recorded_by]);
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.gridex_producer_assign_registrar_v1() FROM PUBLIC,anon,authenticated;
CREATE TRIGGER producer_assign_registrar AFTER INSERT ON public.ediel_producer_mandates
FOR EACH ROW EXECUTE FUNCTION public.gridex_producer_assign_registrar_v1();
INSERT INTO public.ediel_producer_handlers(company_id,mandate_id,handlers)
  SELECT m.company_id,m.id,ARRAY[m.recorded_by] FROM public.ediel_producer_mandates m
  ON CONFLICT(company_id,mandate_id) DO NOTHING;

CREATE FUNCTION public.gridex_producer_handler_eligible_v1(p_company_id uuid,p_user_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
  SELECT EXISTS (
    SELECT FROM public.company_memberships m JOIN public.user_profiles u ON u.id=m.user_id
    WHERE m.company_id=p_company_id AND m.user_id=p_user_id AND m.is_active AND m.status='active'
      AND m.disabled_at IS NULL AND m.removed_at IS NULL AND u.user_status='active'
      AND public.gridex_actor_has_company_permission(p_user_id,p_company_id,'metering.write')
  )
$$;
REVOKE ALL ON FUNCTION public.gridex_producer_handler_eligible_v1(uuid,uuid) FROM PUBLIC,anon,authenticated;

CREATE FUNCTION public.gridex_set_producer_handlers_v1(
  p_company_id uuid,p_actor_user_id uuid,p_mandate_id uuid,p_handlers uuid[]
) RETURNS uuid[] LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
  selected uuid[];
  previous uuid[];
  protected boolean;
BEGIN
  IF NOT public.gridex_producer_handler_eligible_v1(p_company_id,p_actor_user_id) THEN
    RAISE EXCEPTION 'producer_mandate_forbidden' USING ERRCODE='42501';
  END IF;
  SELECT gridex_protected_customers.is_protected_v1(m.company_id,m.producer_customer_id)
    INTO protected FROM public.ediel_producer_mandates m
    WHERE m.company_id=p_company_id AND m.id=p_mandate_id FOR UPDATE;
  IF NOT FOUND OR (protected AND public.gridex_actor_has_company_permission(p_actor_user_id,p_company_id,'customers.protected_identity.manage') IS NOT TRUE) THEN
    RAISE EXCEPTION 'producer_mandate_not_found';
  END IF;
  IF coalesce(cardinality(p_handlers),0)=0 THEN RAISE EXCEPTION 'producer_mandate_handlers_required'; END IF;
  SELECT array_agg(DISTINCT h ORDER BY h) INTO selected FROM unnest(p_handlers) h;
  IF EXISTS (SELECT FROM unnest(selected) h WHERE NOT public.gridex_producer_handler_eligible_v1(p_company_id,h)
    OR (protected AND public.gridex_actor_has_company_permission(h,p_company_id,'customers.protected_identity.manage') IS NOT TRUE)) THEN
    RAISE EXCEPTION 'producer_mandate_handler_forbidden' USING ERRCODE='42501';
  END IF;
  SELECT handlers INTO STRICT previous FROM public.ediel_producer_handlers
    WHERE company_id=p_company_id AND mandate_id=p_mandate_id FOR UPDATE;
  IF previous=selected THEN RETURN selected; END IF;
  UPDATE public.ediel_producer_handlers SET handlers=selected WHERE company_id=p_company_id AND mandate_id=p_mandate_id;
  INSERT INTO public.audit_logs(company_id,actor_user_id,entity_type,entity_id,action,old_values,new_values,metadata)
    VALUES (p_company_id,p_actor_user_id,'ediel_producer_mandate',p_mandate_id::text,'ediel_producer_mandate.handlers_changed',
      jsonb_build_object('handlers',previous),jsonb_build_object('handlers',selected),jsonb_build_object('rule','B.Q20'));
  RETURN selected;
END $$;
REVOKE ALL ON FUNCTION public.gridex_set_producer_handlers_v1(uuid,uuid,uuid,uuid[]) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_set_producer_handlers_v1(uuid,uuid,uuid,uuid[]) TO service_role;

CREATE FUNCTION public.gridex_producer_candidates_v1(p_company_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
  IF public.gridex_can_read_company(p_company_id) IS NOT TRUE
     OR NOT public.gridex_producer_handler_eligible_v1(p_company_id,auth.uid()) THEN
    RAISE EXCEPTION 'producer_mandate_forbidden' USING ERRCODE='42501';
  END IF;
  RETURN (SELECT coalesce(jsonb_agg(jsonb_build_object('id',u.id,'name',coalesce(nullif(btrim(u.full_name),''),u.id::text))
            ORDER BY u.full_name,u.id),'[]'::jsonb)
    FROM public.user_profiles u JOIN public.company_memberships m ON m.user_id=u.id AND m.company_id=p_company_id
    WHERE public.gridex_producer_handler_eligible_v1(p_company_id,u.id));
END $$;
REVOKE ALL ON FUNCTION public.gridex_producer_candidates_v1(uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.gridex_producer_candidates_v1(uuid) TO authenticated;

-- Använd sessionens rättigheter på både prövningen och mandatet. Läs inga kunduppgifter.
CREATE FUNCTION public.gridex_producer_handlers_v1(p_company_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE
  candidates jsonb := public.gridex_producer_candidates_v1(p_company_id);
BEGIN
  RETURN jsonb_build_object('users',candidates,
    'assignments',(SELECT coalesce(jsonb_agg(jsonb_build_object('mandateId',h.mandate_id,'handlers',h.handlers)
      ORDER BY h.mandate_id),'[]'::jsonb) FROM public.ediel_producer_handlers h WHERE h.company_id=p_company_id),
    'alerts',(SELECT coalesce(jsonb_agg(jsonb_build_object('mandateId',m.id,'reviewId',r.id,'subjectType',r.subject_type,
      'status',r.status,'dueOn',r.due_on) ORDER BY r.due_on,r.id),'[]'::jsonb)
      FROM public.ediel_producer_handlers h
      JOIN public.ediel_producer_mandates m ON m.company_id=h.company_id AND m.id=h.mandate_id
      JOIN public.ediel_rule_reviews r ON r.company_id=m.company_id AND r.environment=m.environment
        AND r.metering_point_id=m.metering_point_id AND r.locked_facts->>'mandateId'=m.id::text
      WHERE h.company_id=p_company_id AND auth.uid()=ANY(h.handlers) AND r.rule_id='B.Q20'
        AND r.subject_type IN ('producer_application','producer_mandate_end') AND r.status IN ('watch','action_required','late')));
END $$;
REVOKE ALL ON FUNCTION public.gridex_producer_handlers_v1(uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.gridex_producer_handlers_v1(uuid) TO authenticated;
