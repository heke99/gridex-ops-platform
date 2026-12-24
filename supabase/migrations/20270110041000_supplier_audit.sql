-- NY.53, NY.58. Spara före- och eftervärden i samma transaktion som ändringen.
SET lock_timeout = '5s';

-- Läs de faktiska raderna efter normalisering och låsning i UPSERT.
CREATE FUNCTION public.gridex_audit_supplier_areas_v1() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  IF TG_OP='UPDATE' AND OLD.codes IS NOT DISTINCT FROM NEW.codes THEN RETURN NEW; END IF;
  INSERT INTO public.audit_logs(company_id,actor_user_id,entity_type,entity_id,action,old_values,new_values,created_at)
  VALUES (NEW.company_id,NEW.updated_by,'ediel_supplier_areas',NEW.company_id::text || ':' || NEW.environment,
    'ediel_supplier_areas.saved',
    CASE WHEN TG_OP='UPDATE' THEN jsonb_build_object('environment',OLD.environment,'codes',OLD.codes) END,
    jsonb_build_object('environment',NEW.environment,'codes',NEW.codes),clock_timestamp());
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.gridex_audit_supplier_areas_v1() FROM PUBLIC,anon,authenticated;
CREATE TRIGGER supplier_areas_audit AFTER INSERT OR UPDATE ON public.ediel_supplier_areas
FOR EACH ROW EXECUTE FUNCTION public.gridex_audit_supplier_areas_v1();

-- NY.58. Lägg ett nytt, avstängt uppdrag på det befintliga bolaget.
-- Profilen, tidigare uppdrag och sändvägar ändras inte vid registreringen.
CREATE OR REPLACE FUNCTION public.gridex_admin_transfer_agent_v1(
  p_company_id uuid, p_environment text, p_notice_on date, p_change_on date, p_actor_user_id uuid
) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  today date := (now() AT TIME ZONE 'Europe/Stockholm')::date;
  start_at timestamptz := p_change_on::timestamp AT TIME ZONE 'Europe/Stockholm';
  company_ediel text;
  agent uuid;
  agent_ediel text;
  new_relation uuid;
  previous public.tenant_counterparty_relations%ROWTYPE;
BEGIN
  IF public.canonical_actor_is_platform_admin(p_actor_user_id) IS NOT TRUE THEN
    RAISE EXCEPTION 'agent_transfer_forbidden';
  END IF;
  IF p_change_on<=today THEN
    PERFORM public.gridex_check_agent_notice_v1(p_notice_on,(today+1)::timestamp AT TIME ZONE 'Europe/Stockholm');
    RAISE EXCEPTION 'agent_first_possible_day %', to_char(
      public.gridex_withdrawal_business_day_end_v1((today+1)::timestamp AT TIME ZONE 'Europe/Stockholm')
      AT TIME ZONE 'Europe/Stockholm','YYYY-MM-DD');
  END IF;
  PERFORM public.gridex_check_agent_notice_v1(p_notice_on,start_at);
  SELECT CASE p_environment WHEN 'production' THEN production_ediel_id WHEN 'test' THEN test_ediel_id END
    INTO company_ediel FROM public.companies WHERE id=p_company_id FOR UPDATE;
  IF NOT FOUND OR nullif(btrim(company_ediel),'') IS NULL OR 1<>(
    SELECT count(*) FROM public.tenant_ediel_profiles p
      WHERE p.company_id=p_company_id AND p.environment=p_environment AND p.market='electricity'
        AND p.valid_from<=start_at AND (p.valid_to IS NULL OR start_at<p.valid_to)
  ) THEN RAISE EXCEPTION 'agent_transfer_profile_missing'; END IF;
  SELECT a.actor_id,a.ediel_id INTO STRICT agent,agent_ediel
    FROM public.gridex_platform_agent_v1(p_environment,p_change_on) a;
  IF agent_ediel=company_ediel THEN RAISE EXCEPTION 'ediel_transport_agent_not_distinct'; END IF;
  IF NOT (
    SELECT count(*)=1 AND bool_and(i.identifier_value=company_ediel AND i.actor_id<>agent)
      FROM public.tenant_actor_identifiers i WHERE i.company_id=p_company_id AND i.environment=p_environment
        AND i.identifier_type='EdielId' AND i.valid_from<=start_at AND (i.valid_to IS NULL OR start_at<i.valid_to)
  ) THEN RAISE EXCEPTION 'agent_transfer_profile_mismatch'; END IF;
  SELECT * INTO previous FROM public.tenant_counterparty_relations r
    WHERE r.company_id=p_company_id AND r.environment=p_environment AND r.relation_type='ediel_transport_agent'
      AND r.valid_from<=now() AND (r.valid_to IS NULL OR r.valid_to>now()) FOR UPDATE;
  IF FOUND AND previous.valid_to IS DISTINCT FROM start_at THEN
    RAISE EXCEPTION 'agent_transfer_previous_open';
  END IF;
  new_relation := public.gridex_admin_create_ediel_transport_agent_v1(
    p_company_id,p_environment,agent,start_at,p_actor_user_id);
  PERFORM public.gridex_admin_set_agent_start_notice_v1(
    p_company_id,new_relation,p_notice_on,p_actor_user_id,p_change_on);
  INSERT INTO public.audit_logs(company_id,actor_user_id,entity_type,entity_id,action,old_values,new_values,created_at)
  VALUES (p_company_id,p_actor_user_id,'ediel_transport_agent',new_relation::text,'ediel_transport_agent.transferred',
    CASE WHEN previous.id IS NOT NULL THEN jsonb_build_object(
      'relationId',previous.id,'actorId',previous.counterparty_actor_id,'environment',previous.environment,
      'enabled',previous.is_enabled,'validFrom',previous.valid_from,'validTo',previous.valid_to) END,
    jsonb_build_object('relationId',new_relation,'actorId',agent,'environment',p_environment,
      'enabled',false,'validFrom',start_at,'changeOn',p_change_on,'noticeOn',p_notice_on),
    clock_timestamp());
  RETURN new_relation;
END $$;
REVOKE ALL ON FUNCTION public.gridex_admin_transfer_agent_v1(uuid,text,date,date,uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_admin_transfer_agent_v1(uuid,text,date,date,uuid) TO service_role;
