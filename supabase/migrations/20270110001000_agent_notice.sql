-- NY.58. Svensk kalender även när sessionens tidszon är en annan.
ALTER TABLE public.tenant_counterparty_relations ADD COLUMN agent_start_notice_on date;

CREATE FUNCTION public.gridex_check_agent_notice_v1(p_notice date, p_change timestamptz)
RETURNS void LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  requested date := (p_change AT TIME ZONE 'Europe/Stockholm')::date;
  possible date;
BEGIN
  IF p_notice IS NULL OR NOT isfinite(p_notice) OR p_notice > (now() AT TIME ZONE 'Europe/Stockholm')::date
     OR requested IS NULL OR NOT isfinite(requested) THEN
    RAISE EXCEPTION 'agent_invalid_notice';
  END IF;
  -- Samma svenska helgdagskalender som gridex_ediel_readiness.workday_before_v1.
  possible := (public.gridex_withdrawal_business_day_end_v1(
    greatest(requested, p_notice + 14)::timestamp AT TIME ZONE 'Europe/Stockholm'
  ) AT TIME ZONE 'Europe/Stockholm')::date;
  IF requested IS DISTINCT FROM possible THEN
    RAISE EXCEPTION 'agent_first_possible_day %', to_char(possible,'YYYY-MM-DD');
  END IF;
END $$;
REVOKE ALL ON FUNCTION public.gridex_check_agent_notice_v1(date,timestamptz) FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public.gridex_guard_agent_notice_v1() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  IF NEW.relation_type <> 'ediel_transport_agent' THEN RETURN NEW; END IF;
  IF NEW.agent_start_notice_on IS NOT NULL OR (NEW.is_enabled AND
     (TG_OP='INSERT' OR NOT OLD.is_enabled OR NEW.valid_from IS DISTINCT FROM OLD.valid_from
      OR NEW.agent_start_notice_on IS DISTINCT FROM OLD.agent_start_notice_on)) THEN
    PERFORM public.gridex_check_agent_notice_v1(NEW.agent_start_notice_on, NEW.valid_from);
  END IF;
  -- Anmälningsdagen för avslut registreras i överlämningen (ONB-2).
  -- Saknas kolumnen eller värdet går det inte att sätta ett slut.
  IF NEW.valid_to IS NOT NULL AND (TG_OP='INSERT' OR NEW.valid_to IS DISTINCT FROM OLD.valid_to
     OR (to_jsonb(NEW)->>'agent_notice_on') IS DISTINCT FROM (to_jsonb(OLD)->>'agent_notice_on')) THEN
    PERFORM public.gridex_check_agent_notice_v1((to_jsonb(NEW)->>'agent_notice_on')::date, NEW.valid_to);
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.gridex_guard_agent_notice_v1() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER tenant_counterparty_relations_transport_agent_notice
BEFORE INSERT OR UPDATE ON public.tenant_counterparty_relations
FOR EACH ROW EXECUTE FUNCTION public.gridex_guard_agent_notice_v1();

CREATE FUNCTION public.gridex_admin_set_agent_start_notice_v1(
  p_company_id uuid, p_relation_id uuid, p_notice_on date, p_actor_user_id uuid, p_start_on date DEFAULT NULL
) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  r public.tenant_counterparty_relations%ROWTYPE;
BEGIN
  IF p_actor_user_id IS NULL OR p_notice_on IS NULL THEN RAISE EXCEPTION 'agent_invalid_notice'; END IF;
  SELECT * INTO r FROM public.tenant_counterparty_relations
    WHERE company_id=p_company_id AND id=p_relation_id AND relation_type='ediel_transport_agent' FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'agent_mandate_not_found'; END IF;
  IF r.valid_to<=now() THEN RAISE EXCEPTION 'agent_mandate_ended'; END IF;
  IF r.is_enabled THEN RAISE EXCEPTION 'agent_mandate_active'; END IF;
  UPDATE public.tenant_counterparty_relations
     SET agent_start_notice_on=p_notice_on,
         valid_from=coalesce(p_start_on::timestamp AT TIME ZONE 'Europe/Stockholm',r.valid_from),
         agreement_updated_by=p_actor_user_id, agreement_updated_at=now()
   WHERE company_id=p_company_id AND id=p_relation_id;
  RETURN r.id;
END $$;
REVOKE ALL ON FUNCTION public.gridex_admin_set_agent_start_notice_v1(uuid,uuid,date,uuid,date) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_admin_set_agent_start_notice_v1(uuid,uuid,date,uuid,date) TO service_role;
