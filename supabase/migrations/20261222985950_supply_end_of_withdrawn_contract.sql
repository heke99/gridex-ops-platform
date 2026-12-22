-- F39: leveransen av ett ångrat avtal upphör. Personalen fick uppgiften att bedöma en brytavgift och att fakturera
-- hela perioden, och uppgiften att avsluta leveransen stod kvar fast den var avslutad. Utgår från slutkroppen
-- i kedjan (senast 20261222412000); bara det som gäller en ånger som gäller är nytt.
CREATE FUNCTION gridex_billing_source.contract_withdrawal_stands_v1(p_company_id uuid, p_contract_id uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $f$
  SELECT coalesce((SELECT w.metadata->'withdrawalDecision'->>'decision' = 'valid' FROM public.customer_cases w
    WHERE w.company_id = p_company_id AND w.customer_contract_id = p_contract_id AND w.case_type = 'withdrawal' AND w.metadata ? 'withdrawalDecision'
    ORDER BY w.created_at DESC, w.id LIMIT 1), false)
$f$;
REVOKE ALL ON FUNCTION gridex_billing_source.contract_withdrawal_stands_v1(uuid, uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.gridex_supply_end_followup_v1()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  v_end date := coalesce(NEW.actual_end_date, NEW.end_date);
  v_key text := 'source-end:' || NEW.id::text || ':' || coalesce(NEW.actual_end_date, NEW.end_date)::text;
  v_contract public.customer_contracts%rowtype;
  v_contract_id uuid := coalesce(NEW.customer_contract_id, NEW.contract_id);
  v_binding_end date;
  v_scheduled_transition boolean := OLD.status='ending'
    AND NEW.source_end_message_id IS NOT DISTINCT FROM OLD.source_end_message_id
    AND NEW.market_state_version IS NOT DISTINCT FROM OLD.market_state_version;
  v_completed_end_source uuid;
  v_has_same_day_task boolean;
  v_has_blocking_task boolean;
  v_withdrawn boolean := false;
  v_settlement public.customer_withdrawal_settlements%rowtype;
BEGIN
  IF v_end IS NULL OR NEW.company_id IS NULL OR NEW.customer_id IS NULL
   OR coalesce(NEW.metadata->>'end_key','') <> ''
   OR NEW.status IS DISTINCT FROM 'ended'
   OR (NEW.market_end_at IS NOT NULL AND (NOT isfinite(NEW.market_end_at) OR NEW.market_end_at>now()))
   OR (NOT v_scheduled_transition AND OLD.end_date IS NOT DISTINCT FROM NEW.end_date
     AND OLD.actual_end_date IS NOT DISTINCT FROM NEW.actual_end_date AND OLD.status IN ('ending','ended')) THEN
    RETURN NEW;
  END IF;

  -- Timers change the status at the source's exact time. Read back the
  -- committed scheduled state before opening a first financial task.
  IF v_scheduled_transition THEN
    IF NEW.source_end_message_id IS NULL OR NEW.market_end_at IS NULL
       OR NEW.market_end_at IS DISTINCT FROM OLD.market_end_at
       OR NEW.end_date IS DISTINCT FROM OLD.end_date
       OR NEW.actual_end_date IS DISTINCT FROM OLD.actual_end_date THEN
      RETURN NEW;
    END IF;
    SELECT tr.source_message_id INTO v_completed_end_source
    FROM gridex_received_sources.supply_source_transitions tr
    JOIN public.ediel_messages source ON source.id=tr.source_message_id AND source.company_id=tr.company_id
    WHERE tr.company_id=NEW.company_id AND tr.source_message_id=NEW.source_end_message_id
      AND source.direction='inbound' AND source.message_family='PRODAT' AND source.message_code='Z05'
      AND tr.payload_hash=encode(sha256(convert_to(source.raw_payload,'UTF8')),'hex')
      AND EXISTS (
        SELECT FROM jsonb_array_elements(tr.resulting_states) saved
        WHERE saved->>'id'=NEW.id::text AND saved->>'company_id'=NEW.company_id::text
          AND saved->>'customer_id'=NEW.customer_id::text AND saved->>'metering_point_id'=NEW.metering_point_id::text
          AND coalesce(saved->>'customer_contract_id',saved->>'contract_id') IS NOT DISTINCT FROM v_contract_id::text
          AND saved->>'status'='ending'
          AND saved->>'source_end_message_id'=NEW.source_end_message_id::text
          AND saved->>'market_state_version'=NEW.market_state_version::text
          AND CASE WHEN pg_input_is_valid(saved->>'market_end_at','timestamptz')
            THEN (saved->>'market_end_at')::timestamptz=NEW.market_end_at ELSE false END
          AND coalesce(saved->>'actual_end_date',saved->>'end_date')=v_end::text
      );
    IF v_completed_end_source IS NULL THEN RETURN NEW; END IF;
  ELSIF NEW.market_end_at IS NOT NULL AND NEW.market_state_version IS NOT NULL THEN
    SELECT source.id INTO v_completed_end_source FROM public.ediel_messages source
    WHERE source.id=NEW.source_end_message_id AND source.company_id=NEW.company_id
      AND source.direction='inbound' AND source.message_family='PRODAT' AND source.message_code='Z05';
  END IF;
  -- Keep unqualified legacy tasks and unretracted sources as blockers. A new
  -- qualified end gets a task only when every prior same-day task is retracted.
  SELECT count(*)>0,coalesce(bool_or(CASE
    WHEN v_completed_end_source IS NULL
      OR t.metadata->>'source_end_message_id'=v_completed_end_source::text THEN true
    WHEN t.metering_point_id IS NOT DISTINCT FROM NEW.metering_point_id
      AND t.metadata->>'supply_period_id'=NEW.id::text
      AND pg_input_is_valid(t.metadata->>'source_end_message_id','uuid')
      AND t.metadata->>'market_state_version' IS NOT NULL
      AND t.metadata->>'market_end_at' IS NOT NULL
    THEN NOT gridex_received_sources.supply_end_retracted_v1(NEW.company_id,NEW.customer_id,NEW.metering_point_id,
      (t.metadata->>'source_end_message_id')::uuid,NEW.id,t.metadata->>'market_state_version',t.metadata->>'market_end_at')
    ELSE true END),false)
  INTO v_has_same_day_task,v_has_blocking_task
  FROM public.customer_operation_tasks t
  WHERE t.company_id=NEW.company_id AND t.customer_id=NEW.customer_id
    AND t.task_type='final_invoice_pending' AND t.metadata->>'end_key'=v_key;

  -- Ångern gäller: uppgiften att avsluta leveransen är utförd, ingen brytavgift prövas och bara den godkända
  -- ersättningen för elen före ångern får faktureras (lag 2005:59 2 kap. 14 och 15 §§).
  IF v_contract_id IS NOT NULL THEN
    v_withdrawn := gridex_billing_source.contract_withdrawal_stands_v1(NEW.company_id, v_contract_id);
  END IF;
  IF v_withdrawn THEN
    SELECT * INTO v_settlement FROM public.customer_withdrawal_settlements s WHERE s.company_id = NEW.company_id AND s.contract_id = v_contract_id;
    UPDATE public.customer_operation_tasks t SET status = 'done', resolved_at = now(), updated_at = now()
     WHERE t.company_id = NEW.company_id AND t.customer_id = NEW.customer_id AND t.task_type = 'withdrawal_supply_end'
       AND t.status IN ('open', 'in_progress', 'blocked') AND t.metadata->>'contractId' = v_contract_id::text
       AND NOT EXISTS (SELECT FROM public.customer_supply_periods other
        WHERE other.company_id = NEW.company_id AND coalesce(other.customer_contract_id, other.contract_id) = v_contract_id
          AND other.id <> NEW.id AND other.status IN ('active', 'confirmed_by_grid_owner', 'ending'));
  END IF;

  IF v_has_blocking_task THEN RETURN NEW; END IF;
  -- The prior same-day contract processing stands. Create only the new task.
  IF v_contract_id IS NOT NULL AND NOT v_has_same_day_task THEN
    SELECT * INTO v_contract FROM public.customer_contracts
     WHERE id = v_contract_id AND company_id = NEW.company_id AND customer_id = NEW.customer_id FOR UPDATE;
    IF FOUND AND v_contract.status IN ('signed','active') AND NOT EXISTS (
      SELECT 1 FROM public.customer_supply_periods other
       WHERE other.company_id = NEW.company_id AND coalesce(other.customer_contract_id, other.contract_id) = v_contract_id
         AND other.id <> NEW.id AND other.status IN ('active','confirmed_by_grid_owner')
         AND (coalesce(other.actual_end_date, other.end_date) IS NULL OR coalesce(other.actual_end_date, other.end_date) > v_end)) THEN
      BEGIN
        PERFORM public.gridex_record_customer_contract_event_v1(NEW.company_id, v_contract_id, NEW.customer_id, 'terminated', now(),
          'Avtalet upphörde eftersom leveransen till anläggningen upphörde.',
          jsonb_build_object('ends_at', v_end, 'termination_notice_date', now(), 'termination_reason', 'supply_end',
            'reason_code', 'supply_end', 'source_message_id', coalesce(v_completed_end_source,NEW.source_message_id)),
          NULL, NULL, 'supply-end:' || v_contract_id::text || ':' || v_key);
      EXCEPTION WHEN OTHERS THEN
        -- The received supply end stands; a person ends the contract.
        INSERT INTO public.customer_operation_tasks(company_id, customer_id, metering_point_id, task_type, status, priority, title, description, metadata)
        VALUES (NEW.company_id, NEW.customer_id, NEW.metering_point_id, 'contract_end_review', 'open', 'high',
          'Avsluta avtal efter leveransslut',
          'Leveransen har upphört men avtalet kunde inte avslutas automatiskt. Kontrollera och avsluta avtalet.',
          jsonb_build_object('contract_id', v_contract_id, 'supply_end_date', v_end, 'end_key', v_key, 'reason', SQLERRM));
      END;
      IF NOT v_withdrawn AND coalesce(v_contract.binding_months, 0) > 0 AND v_contract.starts_at IS NOT NULL THEN
        v_binding_end := (v_contract.starts_at + make_interval(months => v_contract.binding_months))::date;
        IF v_binding_end > v_end THEN
          INSERT INTO public.customer_operation_tasks(company_id, customer_id, metering_point_id, task_type, status, priority, title, description, metadata)
          VALUES (NEW.company_id, NEW.customer_id, NEW.metering_point_id, 'break_fee_review', 'open', 'normal',
            'Bedöm brytavgift vid leveransslut',
            'Leveransen upphörde före bindningstidens slut. Bedöm om avtalet medger en brytavgift; inget debiteras automatiskt.',
            jsonb_build_object('contract_id', v_contract_id, 'binding_months', v_contract.binding_months,
              'binding_ends_at', v_binding_end, 'supply_end_date', v_end, 'end_key', v_key));
        END IF;
      END IF;
    END IF;
  END IF;

  -- Kunden betalar inget för elen: det finns ingen slutfaktura att göra.
  IF v_withdrawn AND v_settlement.status = 'none' THEN RETURN NEW; END IF;

  INSERT INTO public.customer_operation_tasks(company_id, customer_id, metering_point_id, task_type, status, priority, title, description, metadata)
  VALUES (NEW.company_id, NEW.customer_id, NEW.metering_point_id, 'final_invoice_pending', 'open', 'high', 'Slutfaktura',
    'Leveransen upphör ' || to_char(v_end, 'YYYY-MM-DD') || '. '
      || CASE
        WHEN v_withdrawn AND v_settlement.status IN ('open', 'charge') THEN 'Kunden har ångrat avtalet. '
          || CASE WHEN v_settlement.status = 'open' THEN 'Besluta först om ersättningen, under Ånger på avtalet. ' ELSE '' END
          || 'Fakturera högst elen till och med ' || to_char(v_settlement.received_on - 1, 'YYYY-MM-DD')
          || ', enligt beslutet om ersättning. Elen från och med ' || to_char(v_settlement.received_on, 'YYYY-MM-DD') || ' faktureras inte.'
        ELSE gridex_billing_source.final_invoice_text_v1(gridex_billing_source.final_invoice_billing_end_v1(NEW)) END,
    jsonb_build_object('supply_end_date', v_end, 'end_reason', 'supply_end', 'end_key', v_key, 'supply_period_id', NEW.id)
      || (SELECT jsonb_build_object('last_billing_day', billing->'last_day', 'billing_end_basis', billing->'basis')
        FROM (SELECT gridex_billing_source.final_invoice_billing_end_v1(NEW) AS billing) final_billing)
      || CASE WHEN v_completed_end_source IS NOT NULL THEN jsonb_build_object(
        'source_end_message_id',v_completed_end_source,'market_state_version',NEW.market_state_version,'market_end_at',NEW.market_end_at)
      ELSE '{}'::jsonb END
      || CASE WHEN v_withdrawn AND v_settlement.status IN ('open', 'charge')
        THEN jsonb_build_object('last_billing_day', v_settlement.received_on - 1, 'billing_end_basis', 'withdrawal') ELSE '{}'::jsonb END);
  RETURN NEW;
END $function$;

-- Beslutet kan komma efter leveransslutet: då stängs den brytavgift som redan har lagts upp för bedömning.
CREATE FUNCTION public.gridex_withdrawn_contract_has_no_break_fee_v1() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $f$
BEGIN
  UPDATE public.customer_operation_tasks t SET status = 'cancelled', resolved_at = now(), updated_at = now()
   WHERE t.company_id = NEW.company_id AND t.customer_id = NEW.customer_id AND t.task_type = 'break_fee_review'
     AND t.status IN ('open', 'in_progress', 'blocked') AND t.metadata->>'contract_id' = NEW.customer_contract_id::text;
  RETURN NEW;
END $f$;
REVOKE ALL ON FUNCTION public.gridex_withdrawn_contract_has_no_break_fee_v1() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER customer_cases_withdrawal_ends_break_fee AFTER UPDATE OF metadata ON public.customer_cases FOR EACH ROW
  WHEN (NEW.case_type = 'withdrawal' AND NEW.metadata->'withdrawalDecision'->>'decision' = 'valid'
    AND OLD.metadata->'withdrawalDecision'->>'decision' IS DISTINCT FROM 'valid')
  EXECUTE FUNCTION public.gridex_withdrawn_contract_has_no_break_fee_v1();
