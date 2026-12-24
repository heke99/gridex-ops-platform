-- NY.50, J07, J08. Ett beslut om begäran varken startar leveransen eller sänder Z03.
BEGIN;
CREATE FUNCTION public.last_resort_request_role_v1(
  p_company_id uuid, p_actor_user_id uuid, p_grid_owner_id uuid,
  p_environment text, p_grid_area text, p_day date
) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  supplier text;
  dso text;
  result jsonb;
BEGIN
  PERFORM public.gridex_last_resort_assert_actor_v1(p_company_id,p_actor_user_id,true);
  IF p_day IS NULL OR NOT isfinite(p_day) OR p_day<DATE '2027-07-01' OR nullif(btrim(p_grid_area),'') IS NULL
    OR to_regprocedure('public.gridex_last_resort_lookup_v1(uuid,text,text,date,text,text)') IS NULL THEN
    RETURN false;
  END IF;
  SELECT coalesce(nullif(btrim(CASE p_environment WHEN 'test' THEN c.test_ediel_id
    WHEN 'production' THEN c.production_ediel_id END),''),btrim(c.ediel_id)),g.ediel_id
  INTO supplier,dso FROM public.companies c JOIN public.grid_owners g ON g.id=p_grid_owner_id
    AND g.environment=p_environment AND g.is_active AND (g.company_id IS NULL OR g.company_id=c.id)
    WHERE c.id=p_company_id AND c.operating_environment=p_environment AND p_environment IN ('test','production');
  IF NOT FOUND OR (supplier ~ '^[0-9]{5}$' AND dso ~ '^[0-9]{5}$') IS NOT TRUE THEN RETURN false; END IF;
  SELECT public.gridex_last_resort_lookup_v1(p_company_id,p_environment,p_grid_area,p_day,dso,supplier) INTO result;
  RETURN coalesce(result @> jsonb_build_object('companyId',p_company_id,'environment',p_environment,
    'gridArea',p_grid_area,'day',p_day,'decision','own','enabled',true),false);
END
$$;
REVOKE ALL ON FUNCTION public.last_resort_request_role_v1(uuid,uuid,uuid,text,text,date)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.last_resort_request_role_v1(uuid,uuid,uuid,text,text,date) TO service_role;

CREATE FUNCTION public.guard_last_resort_request_v1()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  state jsonb := NEW.metadata->'lastResort';
  previous jsonb;
  choice jsonb := nullif(state->'choice','null'::jsonb);
  closing boolean := coalesce(state#>>'{close,outcome}'='contract_started',false);
  owner_id uuid;
  requested date := (state->>'day')::date;
  selection_day date;
  marketed text[];
  offered text[];
BEGIN
  IF TG_OP='UPDATE' AND OLD.source_business_process='last_resort_supply' THEN previous := OLD.metadata->'lastResort'; END IF;
  IF state#>>'{close,outcome}'='withdrawn' THEN RETURN NEW; END IF;

  -- Den befintliga ärendeprövningen verifierar båda granskade källorna och
  -- förbrukningsgränsen. Nätföretaget hämtas ur just punktens områdeskoppling.
  IF state#>>'{review,effect}'='deliver_on_request' THEN
    IF jsonb_typeof(state->'gridAgreementReference') IS DISTINCT FROM 'string'
      OR state->>'gridAgreementReference' !~ '[^[:space:]]' THEN
      RAISE EXCEPTION 'last_resort_grid_agreement_required' USING ERRCODE='22023';
    END IF;
    SELECT grid_owner_id INTO owner_id FROM public.last_resort_area_sources s
      WHERE s.id=(state#>>'{review,linkSourceId}')::uuid AND s.kind='area_link'
        AND s.company_id=NEW.company_id AND s.environment=state->>'environment'
        AND s.metering_point_id=NEW.metering_point_id AND s.grid_area_code=state->>'gridAreaCode'
        AND s.withdrawn_at IS NULL AND s.reviewed_at IS NOT NULL AND daterange(s.valid_from,s.valid_until) @> requested;
    IF owner_id IS NULL OR public.last_resort_request_role_v1(NEW.company_id,NEW.updated_by,owner_id,
      state->>'environment',state->>'gridAreaCode',requested) IS NOT TRUE THEN
      RAISE EXCEPTION 'last_resort_role_inactive' USING ERRCODE='22023';
    END IF;
  END IF;

  -- Tidigare val utan sparat utbud får omprövas. Vid nytt val eller avslut
  -- måste underlaget däremot visa hela utbudet på kundens valdag.
  -- Avslutet bekräftar det sparade valet. Ett byte kräver ett eget val först.
  IF closing AND choice IS DISTINCT FROM previous->'choice' THEN
    RAISE EXCEPTION 'last_resort_offers_invalid' USING ERRCODE='22023';
  END IF;
  IF closing OR (choice IS NOT NULL AND choice IS DISTINCT FROM previous->'choice') THEN
    selection_day := (choice->>'selectedOn')::date;
    IF jsonb_typeof(choice->'offeredIds') IS DISTINCT FROM 'array' OR selection_day IS NULL
      OR NOT isfinite(selection_day) OR selection_day<requested THEN
      RAISE EXCEPTION 'last_resort_offers_invalid' USING ERRCODE='22023';
    END IF;
    SELECT array_agg(id ORDER BY id) INTO offered FROM jsonb_array_elements_text(choice->'offeredIds') ids(id);
    -- Samma svenska kalenderdagar som i marketedPeriod. Giltig till är
    -- inkluderad, stängnings- och arkiveringsdagarna är exkluderade.
    SELECT array_agg(o.id::text ORDER BY o.id::text) INTO marketed FROM public.public_contract_offers o
      WHERE o.company_id=NEW.company_id AND o.energy_direction='consumption' AND o.is_public
        AND (o.published_at AT TIME ZONE 'Europe/Stockholm')::date<=selection_day
        AND (o.valid_from IS NULL OR o.valid_from<=selection_day)
        AND (o.valid_to IS NULL OR o.valid_to>=selection_day)
        AND (o.closed_at IS NULL OR (o.closed_at AT TIME ZONE 'Europe/Stockholm')::date>selection_day)
        AND (o.archived_at IS NULL OR (o.archived_at AT TIME ZONE 'Europe/Stockholm')::date>selection_day);
    IF marketed IS NULL OR offered IS DISTINCT FROM marketed OR (choice->>'offerId'=ANY(marketed)) IS NOT TRUE THEN
      RAISE EXCEPTION 'last_resort_offers_invalid' USING ERRCODE='22023';
    END IF;
  END IF;

  IF closing AND NOT EXISTS (
    SELECT FROM public.customer_contracts k WHERE k.id=(state#>>'{close,contractId}')::uuid
      AND k.company_id=NEW.company_id AND k.customer_id=NEW.customer_id AND k.metering_point_id=NEW.metering_point_id
      AND k.status IN ('signed','active') AND k.public_contract_offer_id=(choice->>'offerId')::uuid
  ) THEN RAISE EXCEPTION 'last_resort_contract_offer_mismatch' USING ERRCODE='22023'; END IF;
  RETURN NEW;
END
$$;
REVOKE ALL ON FUNCTION public.guard_last_resort_request_v1() FROM PUBLIC, anon, authenticated, service_role;
CREATE TRIGGER guard_last_resort_request BEFORE INSERT OR UPDATE OF metadata ON public.customer_cases
  FOR EACH ROW WHEN (NEW.source_business_process='last_resort_supply' AND NEW.metadata#>>'{lastResort,kind}'='request')
  EXECUTE FUNCTION public.guard_last_resort_request_v1();
COMMIT;
