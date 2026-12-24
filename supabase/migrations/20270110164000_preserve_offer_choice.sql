-- NY.50, J07, J08. Jämför med sparat utbud vid avslut.
CREATE OR REPLACE FUNCTION public.guard_last_resort_request_v1()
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
  -- Ett nytt kundval prövas separat. Den registrerade listan är låst
  -- för befintligt val, även vid återkallelse och avslut.
  IF previous#>'{choice,offeredIds}' IS NOT NULL AND choice IS DISTINCT FROM previous->'choice'
    AND (choice IS NULL OR state->>'kind' IS DISTINCT FROM 'request'
      OR previous#>>'{close,outcome}' IS NOT NULL OR state#>>'{close,outcome}' IS NOT NULL
      OR (choice->>'offerId',choice->>'selectedOn') IS NOT DISTINCT FROM
         (previous#>>'{choice,offerId}',previous#>>'{choice,selectedOn}')) THEN
    RAISE EXCEPTION 'last_resort_offers_invalid' USING ERRCODE='22023';
  END IF;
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

  IF closing AND (choice IS NULL OR choice IS DISTINCT FROM previous->'choice'
      OR jsonb_typeof(choice->'offeredIds') IS DISTINCT FROM 'array'
      OR (choice->'offeredIds' ? (choice->>'offerId')) IS NOT TRUE) THEN
    RAISE EXCEPTION 'last_resort_offers_invalid' USING ERRCODE='22023';
  END IF;
  IF choice IS NOT NULL AND choice IS DISTINCT FROM previous->'choice' THEN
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
