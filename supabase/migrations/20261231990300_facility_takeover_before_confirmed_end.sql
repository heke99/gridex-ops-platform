-- Byte i förväg när den tidigare kundens leveransslut är bekräftat (ellagen 1997:857: ett byte ska
-- kunna ske inom tre veckor och anmälas skyndsamt). Hittills räknades även ett bekräftat framtida slut som
-- hinder, så den nya kundens anmälan gick först dagen efter slutet och starten sköts upp.
-- Nu får den nya anläggningen ID:t och mätpunkten när slutet är bekräftat och inflyttningen ligger efter det.
-- Överlappsspärren är oförändrad. Faller slutet bort eller flyttas till den nya starten eller senare går ID och
-- mätpunkt tillbaka, det nya bytet stoppas och ett ärende öppnas.

ALTER TABLE public.metering_point_handovers ADD COLUMN IF NOT EXISTS previous_details jsonb NOT NULL DEFAULT '{}'::jsonb;
COMMENT ON COLUMN public.metering_point_handovers.previous_details IS 'Den tidigare kundens uppgifter på mätpunkten före bytet, för att kunna lämna tillbaka den.';

-- 'supply' med endDate = leveransen pågår till ett bekräftat slutdatum och inget annat hindrar.
CREATE OR REPLACE FUNCTION public.gridex_facility_holder_v1(p_company_id uuid, p_customer_id uuid, p_facility_id text)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog', 'pg_temp' AS $function$
DECLARE
  v_id text := public.gridex_normalize_facility_id(p_facility_id);
  v_today date := (statement_timestamp() AT TIME ZONE 'Europe/Stockholm')::date;
  v_result jsonb := jsonb_build_object('status', 'none');
  h record;
  v_points uuid[];
  v_ended uuid[];
  v_has_ended boolean;
  v_supplied boolean;
  v_unconfirmed boolean;
  v_end date;
  v_status text;
  v_rank integer;
  v_best integer := 0;
BEGIN
  IF v_id IS NULL THEN RETURN v_result; END IF;
  FOR h IN
    SELECT x.customer_id, x.site_id, min(x.point_id::text)::uuid AS point_id FROM (
      SELECT s.customer_id, s.id AS site_id, NULL::uuid AS point_id FROM public.customer_sites s
       WHERE s.company_id = p_company_id AND s.normalized_facility_id = v_id
      UNION ALL
      SELECT p.customer_id, coalesce(p.customer_site_id, p.site_id), p.id FROM public.metering_points p
       WHERE p.company_id = p_company_id AND p.normalized_metering_point_id = v_id
      UNION ALL
      -- En öppen leverans på punkten räknas även om punkten har bytt kund.
      SELECT sp.customer_id, NULL, sp.metering_point_id FROM public.customer_supply_periods sp
        JOIN public.metering_points p ON p.id = sp.metering_point_id AND p.company_id = sp.company_id
       WHERE sp.company_id = p_company_id AND p.normalized_metering_point_id = v_id AND sp.status <> 'ended'
    ) x WHERE x.customer_id IS NOT NULL AND x.customer_id IS DISTINCT FROM p_customer_id
      -- Ett kundkort som har slagits ihop med kunden är samma kund.
      AND NOT EXISTS (SELECT 1 FROM public.customers m WHERE m.id = x.customer_id AND m.company_id = p_company_id AND m.merged_into_customer_id = p_customer_id)
    GROUP BY x.customer_id, x.site_id ORDER BY x.customer_id, x.site_id
  LOOP
    SELECT coalesce(array_agg(p.id), '{}') INTO v_points FROM public.metering_points p
     WHERE p.company_id = p_company_id
       AND (p.normalized_metering_point_id = v_id OR (h.site_id IS NOT NULL AND h.site_id IN (p.customer_site_id, p.site_id)));
    -- Bekräftat slut: nätägaren har bekräftat det ('ending' eller 'ended') eller det faktiska slutet är satt.
    -- Ett slutdatum på en pågående leverans är bara planerat. Avtal utan period-id får inte göra listan okänd.
    SELECT coalesce(bool_or(x.last_day >= v_today), false),
           coalesce(bool_or(x.last_day >= v_today AND NOT x.confirmed), false),
           max(x.last_day) FILTER (WHERE x.last_day >= v_today AND x.confirmed),
           coalesce(bool_or(x.last_day < v_today OR x.confirmed), false),
           coalesce(array_remove(array_agg(x.contract_id) FILTER (WHERE x.last_day < v_today OR x.confirmed), NULL), '{}')
      INTO v_supplied, v_unconfirmed, v_end, v_has_ended, v_ended
      FROM (SELECT coalesce(sp.actual_end_date, sp.end_date, CASE WHEN sp.status = 'ended' THEN '-infinity'::date ELSE 'infinity'::date END) AS last_day,
                   coalesce(sp.customer_contract_id, sp.contract_id) AS contract_id,
                   isfinite(coalesce(sp.actual_end_date, sp.end_date)) AND (sp.status IN ('ending', 'ended') OR sp.actual_end_date IS NOT NULL) IS TRUE AS confirmed
      FROM public.customer_supply_periods sp
     WHERE sp.company_id = p_company_id AND sp.customer_id = h.customer_id AND sp.metering_point_id = ANY (v_points)
       AND sp.status IN ('active', 'confirmed_by_grid_owner', 'ending', 'planned', 'pending', 'ended')) x;

    IF v_unconfirmed OR NOT v_supplied AND EXISTS (SELECT 1 FROM public.customer_sites s
         WHERE s.id = h.site_id AND s.company_id = p_company_id AND s.status = 'closed' AND s.move_out_date >= v_today) THEN
      v_status := 'supply';
    ELSIF EXISTS (SELECT 1 FROM public.supplier_switch_requests r
         WHERE r.company_id = p_company_id AND r.customer_id = h.customer_id
           AND (r.metering_point_id = ANY (v_points) OR h.site_id IN (r.customer_site_id, r.site_id))
           AND (r.status IN ('draft', 'queued', 'validated', 'ready_to_send', 'submitted', 'waiting_response', 'manual_followup_required')
             OR (r.status = 'accepted' AND NOT v_has_ended)))
       OR EXISTS (SELECT 1 FROM public.customer_contracts c
         WHERE c.company_id = p_company_id AND c.customer_id = h.customer_id
           AND (h.site_id IN (c.customer_site_id, c.site_id) OR c.metering_point_id = ANY (v_points))
           AND c.status IN ('draft', 'pending_signature', 'signed', 'active') AND NOT c.id = ANY (v_ended)) THEN
      v_status := 'registration';
    ELSIF v_supplied THEN
      -- Pågår till ett bekräftat slutdatum och inget annat hindrar: 'supply' med endDate.
      v_status := 'ending';
    ELSIF v_has_ended
       OR EXISTS (SELECT 1 FROM public.customers k WHERE k.id = h.customer_id AND k.company_id = p_company_id
                   AND k.status IN ('archived', 'moved', 'terminated', 'inactive'))
       OR EXISTS (SELECT 1 FROM public.customer_sites s WHERE s.id = h.site_id AND s.company_id = p_company_id
                   AND (s.status IN ('closed', 'archived', 'inactive') OR s.is_active IS FALSE))
       OR EXISTS (SELECT 1 FROM public.customer_contracts c WHERE c.company_id = p_company_id AND c.customer_id = h.customer_id
                   AND (h.site_id IN (c.customer_site_id, c.site_id) OR c.metering_point_id = ANY (v_points))) THEN
      v_status := 'free';
    ELSE
      v_status := 'registration';
    END IF;

    v_rank := array_position(ARRAY['free', 'ending', 'registration', 'supply'], v_status);
    IF v_rank > v_best OR (v_rank = v_best AND v_status = 'ending' AND v_end::text > v_result ->> 'endDate') THEN
      v_best := v_rank;
      v_result := jsonb_build_object('status', CASE v_status WHEN 'ending' THEN 'supply' ELSE v_status END, 'customerId', h.customer_id, 'siteId', h.site_id)
        || CASE v_status WHEN 'ending' THEN jsonb_build_object('endDate', v_end) ELSE '{}'::jsonb END;
    END IF;
  END LOOP;
  RETURN v_result;
END
$function$;

-- Hindret för en kund som ska börja en viss dag. Utan angiven inflyttningsdag flyttas starten till dagen efter
-- slutet när bytet skapas (gridex_supply_start_after_other_customer_v1).
CREATE OR REPLACE FUNCTION gridex_private.facility_status_for_start_v1(p_company_id uuid, p_customer_id uuid, p_facility_id text, p_start date)
RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog', 'pg_temp' AS $function$
  SELECT CASE WHEN h.r ->> 'endDate' IS NOT NULL AND (p_start IS NULL OR p_start > (h.r ->> 'endDate')::date) THEN 'free' ELSE h.r ->> 'status' END
    FROM (SELECT public.gridex_facility_holder_v1(p_company_id, p_customer_id, p_facility_id) AS r) h
$function$;
REVOKE ALL ON FUNCTION gridex_private.facility_status_for_start_v1(uuid, uuid, text, date) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION gridex_private.facility_status_for_start_v1(uuid, uuid, text, date) TO service_role;

-- Första möjliga leveransdag på en mätpunkt med hänsyn till andra kunders leverans.
-- open = en annan kunds leverans saknar bekräftat slut.
CREATE OR REPLACE FUNCTION public.gridex_supply_start_after_other_customer_v1(p_company_id uuid, p_customer_id uuid, p_metering_point_id uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog', 'pg_temp' AS $function$
  SELECT jsonb_build_object('open', coalesce(bool_or(NOT x.confirmed), false), 'earliestStartDate', max(x.last_day) FILTER (WHERE x.confirmed) + 1)
    FROM (SELECT coalesce(sp.actual_end_date, sp.end_date) AS last_day,
                 (isfinite(coalesce(sp.actual_end_date, sp.end_date)) AND (sp.status IN ('ending', 'ended') OR sp.actual_end_date IS NOT NULL)) IS TRUE AS confirmed
            FROM public.customer_supply_periods sp
           WHERE sp.company_id = p_company_id AND sp.metering_point_id = p_metering_point_id AND sp.customer_id <> p_customer_id
             AND NOT EXISTS (SELECT 1 FROM public.customers m WHERE m.id = sp.customer_id AND m.company_id = sp.company_id AND m.merged_into_customer_id = p_customer_id)
             AND sp.status IN ('active', 'confirmed_by_grid_owner', 'ending', 'ended')
             AND NOT (sp.status = 'ended' AND coalesce(sp.actual_end_date, sp.end_date) IS NULL)) x
$function$;
REVOKE ALL ON FUNCTION public.gridex_supply_start_after_other_customer_v1(uuid, uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_supply_start_after_other_customer_v1(uuid, uuid, uuid) TO service_role;

CREATE OR REPLACE FUNCTION public.gridex_customer_site_facility_claim_v1()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog', 'pg_temp' AS $function$
DECLARE
  v_id text := public.gridex_normalize_facility_id(NEW.facility_id);
  v_status text;
BEGIN
  IF v_id IS NULL OR NEW.company_id IS NULL OR NEW.customer_id IS NULL THEN RETURN NEW; END IF;
  IF TG_OP = 'UPDATE' THEN
    IF v_id IS NOT DISTINCT FROM public.gridex_normalize_facility_id(OLD.facility_id) THEN RETURN NEW; END IF;
  END IF;
  -- En i taget per bolag och ID: två samtidiga registreringar kan inte båda ta det.
  PERFORM pg_advisory_xact_lock(hashtextextended('gridex-facility:' || NEW.company_id::text || ':' || v_id, 0));
  v_status := gridex_private.facility_status_for_start_v1(NEW.company_id, NEW.customer_id, NEW.facility_id, NEW.move_in_date);
  IF v_status IN ('supply', 'registration') THEN
    NEW.claimed_facility_id := NEW.facility_id;
    NEW.facility_id := CASE WHEN TG_OP = 'UPDATE' THEN OLD.facility_id END;
    RETURN NEW;
  END IF;
  IF v_status = 'free' THEN
    PERFORM gridex_private.release_ended_facility_v1(NEW.company_id, NEW.customer_id, v_id);
  END IF;
  NEW.claimed_facility_id := NULL;
  RETURN NEW;
END
$function$;

CREATE OR REPLACE FUNCTION public.gridex_customer_site_facility_claim_task_v1()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog', 'pg_temp' AS $function$
DECLARE
  v_holder jsonb;
  v_previous text := CASE WHEN TG_OP = 'UPDATE' THEN OLD.claimed_facility_id END;
BEGIN
  IF NEW.claimed_facility_id IS NOT DISTINCT FROM v_previous THEN RETURN NULL; END IF;
  IF v_previous IS NOT NULL THEN
    UPDATE public.customer_operation_tasks t
       SET status = 'done', resolved_at = statement_timestamp(), updated_at = statement_timestamp()
     WHERE t.company_id = NEW.company_id AND t.site_id = NEW.id AND t.task_type = 'facility_takeover_review'
       AND t.status IN ('open', 'in_progress', 'blocked');
  END IF;
  IF NEW.claimed_facility_id IS NULL THEN RETURN NULL; END IF;
  v_holder := public.gridex_facility_holder_v1(NEW.company_id, NEW.customer_id, NEW.claimed_facility_id);
  INSERT INTO public.customer_operation_tasks(company_id, customer_id, site_id, task_type, status, priority, title, description, metadata)
  VALUES (NEW.company_id, NEW.customer_id, NEW.id, 'facility_takeover_review', 'open', 'high',
    'Inflytt eller övertagande: anläggningen finns hos en annan kund',
    CASE WHEN v_holder ->> 'endDate' IS NOT NULL THEN
      'En annan kund har leverans på anläggnings-ID ' || NEW.claimed_facility_id || ' till och med ' || (v_holder ->> 'endDate') || ', men den nya kunden har inflyttning ' || coalesce(NEW.move_in_date::text, 'utan datum') || '. Kontrollera dagarna med kunderna. Rätta inflyttningsdagen till tidigast dagen efter leveransslutet om den är fel. Annars fortsätter den nya registreringen när leveransen har slutat. En anläggning har aldrig två leveranser samtidigt.'
    WHEN v_holder ->> 'status' = 'supply' THEN
      'Ni levererar fortfarande el till en annan kund på anläggnings-ID ' || NEW.claimed_facility_id || '. Kontrollera ID:t och om den nya kunden flyttar in eller tar över. Stämmer det: registrera utflytt eller avslut på den andra kunden. Den nya registreringen fortsätter när slutdatumet är bekräftat. Leveransen avslutas aldrig automatiskt.'
    ELSE
      'En annan kund har en registrering som inte är avslutad på anläggnings-ID ' || NEW.claimed_facility_id || '. Kontrollera ID:t och vem som ska ha anläggningen. Är den andra registreringen inaktuell: avsluta den, så fortsätter den nya.'
    END,
    jsonb_build_object('facility_id', NEW.claimed_facility_id, 'reason', v_holder ->> 'status',
      'previous_customer_id', v_holder ->> 'customerId', 'previous_site_id', v_holder ->> 'siteId', 'previous_end_date', v_holder ->> 'endDate'));
  RETURN NULL;
END
$function$;

CREATE OR REPLACE FUNCTION public.gridex_apply_waiting_facility_claims_v1(p_company_id uuid, p_facility_id text DEFAULT NULL, p_site_id uuid DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog', 'pg_temp' AS $function$
DECLARE
  c record;
  v_id text := public.gridex_normalize_facility_id(p_facility_id);
  v_status text;
  v_applied jsonb := '[]'::jsonb;
  v_last_day date;
BEGIN
  IF p_company_id IS NULL OR (v_id IS NULL AND p_site_id IS NULL) THEN
    RAISE EXCEPTION 'facility_claim_scope_required' USING ERRCODE = '22023';
  END IF;
  IF v_id IS NULL THEN
    SELECT public.gridex_normalize_facility_id(s.claimed_facility_id) INTO v_id
      FROM public.customer_sites s WHERE s.id = p_site_id AND s.company_id = p_company_id;
    IF v_id IS NULL THEN RETURN jsonb_build_object('applied', v_applied); END IF;
  END IF;
  FOR c IN
    SELECT s.id, s.customer_id, s.claimed_facility_id, s.move_in_date FROM public.customer_sites s
      JOIN public.customers k ON k.id = s.customer_id AND k.company_id = s.company_id
     WHERE s.company_id = p_company_id AND s.claimed_facility_id IS NOT NULL
       AND public.gridex_normalize_facility_id(s.claimed_facility_id) = v_id
       AND s.status NOT IN ('closed', 'archived') AND k.status NOT IN ('archived', 'moved', 'terminated')
       -- Ett anspråk utan levande avtal tar inte över en anläggning.
       AND (NOT EXISTS (SELECT 1 FROM public.customer_contracts a WHERE a.company_id = s.company_id AND s.id IN (a.customer_site_id, a.site_id))
         OR EXISTS (SELECT 1 FROM public.customer_contracts a WHERE a.company_id = s.company_id AND s.id IN (a.customer_site_id, a.site_id)
                     AND a.status IN ('draft', 'pending_signature', 'signature_failed', 'signed', 'active')))
     ORDER BY s.created_at, s.id
  LOOP
    v_status := gridex_private.facility_status_for_start_v1(p_company_id, c.customer_id, c.claimed_facility_id, c.move_in_date);
    EXIT WHEN v_status NOT IN ('free', 'none');
    v_last_day := (public.gridex_facility_holder_v1(p_company_id, c.customer_id, c.claimed_facility_id) ->> 'endDate')::date;
    UPDATE public.customer_sites s SET facility_id = c.claimed_facility_id, updated_at = statement_timestamp()
     WHERE s.id = c.id AND s.company_id = p_company_id;
    -- Ett byte som stoppades när slutet ändrades släpps om dess start fortfarande ligger efter slutet.
    -- Annars står det kvar tills bytesjobbet har flyttat starten.
    UPDATE public.supplier_switch_requests r
       SET lifecycle_blocked = false, lifecycle_block_source = NULL, paused_at = NULL, paused_by = NULL, pause_reason = NULL, updated_at = statement_timestamp()
     WHERE r.company_id = p_company_id AND r.customer_id = c.customer_id AND c.id IN (r.customer_site_id, r.site_id)
       AND r.lifecycle_block_source = 'facility_waiting_for_previous_customer' AND r.requested_start_date > coalesce(v_last_day, '-infinity'::date);
    UPDATE public.customer_operation_jobs j
       SET status = 'queued', run_after = statement_timestamp(), attempts = 0, updated_at = statement_timestamp()
     WHERE j.company_id = p_company_id AND j.customer_site_id = c.id
       AND j.status IN ('queued', 'needs_review') AND j.result ->> 'reason_code' = 'facility_waiting_for_previous_customer';
    v_applied := v_applied || to_jsonb(c.id);
    EXIT;
  END LOOP;
  RETURN jsonb_build_object('applied', v_applied);
END
$function$;

CREATE OR REPLACE FUNCTION gridex_private.prepare_site_facility_v1(p_company_id uuid, p_customer_id uuid, p_site_id uuid, p_facility_id text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog', 'pg_temp' AS $function$
DECLARE
  v_id text := public.gridex_normalize_facility_id(p_facility_id);
  v_status text;
  v_point uuid;
BEGIN
  IF v_id IS NULL THEN RETURN true; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('gridex-facility:' || p_company_id::text || ':' || v_id, 0));
  v_status := gridex_private.facility_status_for_start_v1(p_company_id, p_customer_id, p_facility_id,
    (SELECT s.move_in_date FROM public.customer_sites s WHERE s.id = p_site_id AND s.company_id = p_company_id));
  IF v_status = 'none' THEN RETURN true; END IF;
  IF v_status <> 'free' THEN
    UPDATE public.customer_sites s SET claimed_facility_id = btrim(p_facility_id), updated_at = statement_timestamp()
     WHERE s.id = p_site_id AND s.company_id = p_company_id AND s.customer_id = p_customer_id;
    RETURN false;
  END IF;
  PERFORM gridex_private.release_ended_facility_v1(p_company_id, p_customer_id, v_id);
  SELECT p.id INTO v_point FROM public.metering_points p
   WHERE p.company_id = p_company_id AND p.normalized_metering_point_id = v_id AND p.customer_id IS DISTINCT FROM p_customer_id;
  IF v_point IS NOT NULL THEN
    PERFORM public.gridex_transfer_metering_point_customer_v1(p_company_id, v_point, p_customer_id, p_site_id,
      (statement_timestamp() AT TIME ZONE 'Europe/Stockholm')::date);
  END IF;
  RETURN true;
END
$function$;

CREATE OR REPLACE FUNCTION public.gridex_transfer_metering_point_customer_v1(p_company_id uuid, p_metering_point_id uuid, p_new_customer_id uuid, p_new_customer_site_id uuid, p_effective_date date)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog', 'pg_temp' AS $function$
DECLARE
  v_point public.metering_points%rowtype;
  v_today date := (statement_timestamp() AT TIME ZONE 'Europe/Stockholm')::date;
  -- En framtida inflyttningsdag hindrar inte: punkten är ledig när den gamla leveransen är slut.
  v_effective date := least(p_effective_date, v_today);
  v_status text;
  v_running_until date;
BEGIN
  IF p_company_id IS NULL OR p_metering_point_id IS NULL OR p_new_customer_id IS NULL OR p_effective_date IS NULL THEN
    RAISE EXCEPTION 'metering_point_transfer_arguments_required' USING ERRCODE = '22004';
  END IF;
  IF coalesce(current_setting('role', true), '') <> 'service_role' AND current_user <> 'service_role'
     AND NOT public.gridex_can_write_company(p_company_id) THEN
    RAISE EXCEPTION 'metering_point_transfer_forbidden' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO v_point FROM public.metering_points
   WHERE id = p_metering_point_id AND company_id = p_company_id FOR UPDATE;
  IF v_point.id IS NULL THEN
    RAISE EXCEPTION 'metering_point_not_found' USING ERRCODE = 'P0002';
  END IF;
  PERFORM gridex_protected_customers.assert_caller_v1(p_company_id, v_point.customer_id);
  PERFORM gridex_protected_customers.assert_caller_v1(p_company_id, p_new_customer_id);
  IF NOT EXISTS (SELECT 1 FROM public.customers WHERE id = p_new_customer_id AND company_id = p_company_id) THEN
    RAISE EXCEPTION 'customer_not_in_company' USING ERRCODE = '42501';
  END IF;
  IF p_new_customer_site_id IS NOT NULL AND NOT EXISTS (
       SELECT 1 FROM public.customer_sites
        WHERE id = p_new_customer_site_id AND company_id = p_company_id AND customer_id = p_new_customer_id) THEN
    RAISE EXCEPTION 'customer_site_not_owned_by_customer' USING ERRCODE = '42501';
  END IF;
  IF v_point.customer_id IS NOT DISTINCT FROM p_new_customer_id THEN
    RETURN jsonb_build_object('transferred', false, 'reason', 'already_owner');
  END IF;
  v_status := gridex_private.facility_status_for_start_v1(p_company_id, p_new_customer_id, v_point.normalized_metering_point_id,
    coalesce((SELECT s.move_in_date FROM public.customer_sites s WHERE s.id = p_new_customer_site_id), CASE WHEN p_effective_date > v_today THEN p_effective_date END));
  IF v_status = 'supply' THEN
    RAISE EXCEPTION 'previous_supply_period_not_ended' USING ERRCODE = '23514';
  ELSIF v_status = 'registration' THEN
    RAISE EXCEPTION 'previous_registration_not_closed' USING ERRCODE = '23514';
  END IF;
  -- Slutet är bekräftat men har inte kommit: punkten flyttas i förväg så att bytet kan anmälas.
  -- Värden, portal och faktura följer leveransperioderna, inte vem som står på punkten.
  v_running_until := (public.gridex_facility_holder_v1(p_company_id, p_new_customer_id, v_point.normalized_metering_point_id) ->> 'endDate')::date;
  IF v_status = 'free' AND v_running_until IS NOT NULL THEN v_effective := v_running_until + 1; END IF;
  IF EXISTS (
       SELECT 1 FROM public.customer_supply_periods sp
        WHERE sp.company_id = p_company_id AND sp.metering_point_id = p_metering_point_id
          AND sp.customer_id IS DISTINCT FROM p_new_customer_id
          AND sp.status IN ('active', 'confirmed_by_grid_owner', 'ending', 'ended', 'planned', 'pending')
          AND coalesce(sp.actual_end_date, sp.end_date, CASE WHEN sp.status = 'ended' THEN '-infinity'::date ELSE 'infinity'::date END) >= v_effective) THEN
    RAISE EXCEPTION 'metering_point_transfer_before_previous_end' USING ERRCODE = '23514';
  END IF;
  IF v_point.customer_id IS NOT NULL THEN
    INSERT INTO public.metering_point_handovers(company_id, metering_point_id, previous_customer_id, previous_site_id,
      previous_status, previous_end_date, previous_closed_at, new_customer_id, new_site_id, effective_date, previous_details)
    VALUES (p_company_id, v_point.id, v_point.customer_id, coalesce(v_point.customer_site_id, v_point.site_id),
      v_point.status, v_point.end_date, v_point.closed_at, p_new_customer_id, p_new_customer_site_id, v_effective,
      jsonb_build_object('start_date', v_point.start_date, 'estimated_annual_consumption_kwh', v_point.estimated_annual_consumption_kwh,
        'customer_number', v_point.customer_number, 'external_customer_id', v_point.external_customer_id, 'metadata', v_point.metadata));
  END IF;
  -- Den fysiska punkten behåller nätdata. Den tidigare kundens egna uppgifter följer inte med.
  UPDATE public.metering_points
     SET customer_id = p_new_customer_id,
         customer_site_id = CASE WHEN v_point.customer_id IS NULL THEN coalesce(p_new_customer_site_id, customer_site_id) ELSE p_new_customer_site_id END,
         site_id = CASE WHEN v_point.customer_id IS NULL THEN coalesce(p_new_customer_site_id, site_id) ELSE p_new_customer_site_id END,
         status = CASE WHEN status IN ('closed', 'inactive', 'archived', 'ended', 'terminated') THEN 'draft' ELSE status END,
         start_date = CASE WHEN v_point.customer_id IS NULL THEN start_date END,
         end_date = NULL, closed_at = NULL, closed_reason = NULL, archived_at = NULL, archived_by = NULL, archive_reason = NULL,
         estimated_annual_consumption_kwh = CASE WHEN v_point.customer_id IS NULL THEN estimated_annual_consumption_kwh END,
         customer_number = CASE WHEN v_point.customer_id IS NULL THEN customer_number END,
         external_customer_id = CASE WHEN v_point.customer_id IS NULL THEN external_customer_id END,
         metadata = CASE WHEN v_point.customer_id IS NULL THEN metadata ELSE '{}'::jsonb END,
         updated_at = statement_timestamp()
   WHERE id = p_metering_point_id AND company_id = p_company_id;
  RETURN jsonb_build_object('transferred', true, 'previousCustomerId', v_point.customer_id, 'customerId', p_new_customer_id,
                            'effectiveDate', v_effective);
END
$function$;

-- Anläggningen lämnas tillbaka till kunden vars leverans fortsätter. Körs bara när den nya kunden inte har
-- någon leverans på punkten. Den nya registreringen väntar igen, dess byte stoppas och ärendet öppnas.
CREATE OR REPLACE FUNCTION gridex_private.return_facility_to_running_supply_v1(p_company_id uuid, p_metering_point_id uuid, p_customer_id uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog', 'pg_temp' AS $function$
DECLARE
  v_point public.metering_points%rowtype;
  v_handover public.metering_point_handovers%rowtype;
  v_new_site uuid;
  v_facility text;
  v_job uuid;
  v_sent boolean := false;
BEGIN
  SELECT * INTO v_point FROM public.metering_points WHERE id = p_metering_point_id AND company_id = p_company_id FOR UPDATE;
  SELECT * INTO v_handover FROM public.metering_point_handovers h
   WHERE h.company_id = p_company_id AND h.metering_point_id = p_metering_point_id ORDER BY h.created_at DESC, h.id DESC LIMIT 1;
  IF v_point.id IS NULL OR v_handover.id IS NULL OR v_handover.previous_customer_id <> p_customer_id
     OR v_handover.new_customer_id IS DISTINCT FROM v_point.customer_id THEN
    RETURN false;
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('gridex-facility:' || p_company_id::text || ':' || v_point.normalized_metering_point_id, 0));
  v_new_site := coalesce(v_point.customer_site_id, v_point.site_id);

  UPDATE public.supplier_switch_requests r
     SET lifecycle_blocked = true, lifecycle_block_source = 'facility_waiting_for_previous_customer', paused_at = coalesce(r.paused_at, statement_timestamp()),
         pause_reason = 'Startdatumet kontrolleras på nytt innan bytet kan fortsätta.', updated_at = statement_timestamp()
   WHERE r.company_id = p_company_id AND r.customer_id = v_point.customer_id AND r.metering_point_id = v_point.id
     AND r.lifecycle_blocked IS NOT TRUE AND r.status NOT IN ('completed', 'failed', 'cancelled', 'cancelled_before_start', 'rejected');
  SELECT EXISTS (SELECT 1 FROM public.supplier_switch_requests r
     WHERE r.company_id = p_company_id AND r.customer_id = v_point.customer_id AND r.metering_point_id = v_point.id
       AND r.status NOT IN ('completed', 'failed', 'cancelled', 'cancelled_before_start', 'rejected') AND r.submitted_at IS NOT NULL) INTO v_sent;

  INSERT INTO public.metering_point_handovers(company_id, metering_point_id, previous_customer_id, previous_site_id,
    previous_status, previous_end_date, previous_closed_at, new_customer_id, new_site_id, effective_date)
  VALUES (p_company_id, v_point.id, v_point.customer_id, v_new_site, v_point.status, v_point.end_date, v_point.closed_at,
    p_customer_id, v_handover.previous_site_id, (statement_timestamp() AT TIME ZONE 'Europe/Stockholm')::date);
  UPDATE public.metering_points p
     SET customer_id = p_customer_id, customer_site_id = v_handover.previous_site_id, site_id = v_handover.previous_site_id,
         status = coalesce(v_handover.previous_status, p.status), end_date = NULL, closed_at = NULL, closed_reason = NULL,
         start_date = (v_handover.previous_details ->> 'start_date')::date,
         estimated_annual_consumption_kwh = (v_handover.previous_details ->> 'estimated_annual_consumption_kwh')::numeric,
         customer_number = v_handover.previous_details ->> 'customer_number', external_customer_id = v_handover.previous_details ->> 'external_customer_id',
         metadata = coalesce(nullif(v_handover.previous_details -> 'metadata', 'null'::jsonb), '{}'::jsonb), updated_at = statement_timestamp()
   WHERE p.id = v_point.id AND p.company_id = p_company_id;

  SELECT s.facility_id INTO v_facility FROM public.customer_sites s WHERE s.id = v_new_site AND s.company_id = p_company_id
    AND s.normalized_facility_id = v_point.normalized_metering_point_id;
  IF v_facility IS NOT NULL THEN
    UPDATE public.customer_sites s SET facility_id = NULL, claimed_facility_id = v_facility, updated_at = statement_timestamp()
     WHERE s.id = v_new_site AND s.company_id = p_company_id;
  END IF;
  UPDATE public.customer_sites s SET facility_id = s.former_facility_id, former_facility_id = NULL, facility_released_at = NULL, updated_at = statement_timestamp()
   WHERE s.id = v_handover.previous_site_id AND s.company_id = p_company_id AND s.customer_id = p_customer_id
     AND s.facility_id IS NULL AND public.gridex_normalize_facility_id(s.former_facility_id) = v_point.normalized_metering_point_id;

  IF v_sent THEN
    UPDATE public.customer_operation_tasks t
       SET description = t.description || ' Den nya kundens anmälan är redan skickad till nätägaren. Återkalla den eller skicka en ny med ett senare startdatum.', updated_at = statement_timestamp()
     WHERE t.company_id = p_company_id AND t.site_id = v_new_site AND t.task_type = 'facility_takeover_review' AND t.status = 'open';
  END IF;

  -- Bytesjobbet väntar igen, så att registreringen fortsätter av sig själv när ett nytt slut är bekräftat.
  SELECT j.id INTO v_job FROM public.customer_operation_jobs j
   WHERE j.company_id = p_company_id AND j.customer_site_id = v_new_site AND j.job_type = 'start_supplier_switch'
     AND j.status IN ('queued', 'waiting_response', 'needs_review', 'completed')
   ORDER BY (j.status IN ('queued', 'waiting_response')) DESC, j.created_at DESC LIMIT 1;
  UPDATE public.customer_operation_jobs j
     SET status = 'queued', run_after = statement_timestamp() + interval '6 hours', attempts = 0, completed_at = NULL,
         result = coalesce(j.result, '{}'::jsonb) || jsonb_build_object('reason_code', 'facility_waiting_for_previous_customer'), updated_at = statement_timestamp()
   WHERE j.id = v_job;
  RETURN true;
END
$function$;
REVOKE ALL ON FUNCTION gridex_private.return_facility_to_running_supply_v1(uuid, uuid, uuid) FROM PUBLIC, anon, authenticated, service_role;

-- Ett bekräftat slut låter den väntande registreringen fortsätta. Ett slut som faller bort eller flyttas till
-- den nya kundens start eller senare lämnar tillbaka anläggningen.
CREATE OR REPLACE FUNCTION public.gridex_supply_end_applies_facility_claims_v1()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog', 'pg_temp' AS $function$
DECLARE
  v_id text;
  v_holder uuid;
  v_site uuid;
  v_start date;
  v_end date := coalesce(NEW.actual_end_date, NEW.end_date);
  v_confirmed boolean := (isfinite(coalesce(NEW.actual_end_date, NEW.end_date)) AND (NEW.status IN ('ending', 'ended') OR NEW.actual_end_date IS NOT NULL)) IS TRUE;
BEGIN
  SELECT p.normalized_metering_point_id, p.customer_id, coalesce(p.customer_site_id, p.site_id) INTO v_id, v_holder, v_site
    FROM public.metering_points p WHERE p.id = NEW.metering_point_id AND p.company_id = NEW.company_id;
  IF v_id IS NULL THEN RETURN NULL; END IF;

  IF v_holder IS DISTINCT FROM NEW.customer_id AND NEW.status IN ('active', 'confirmed_by_grid_owner', 'ending', 'ended')
     AND NOT EXISTS (SELECT 1 FROM public.customer_supply_periods n WHERE n.company_id = NEW.company_id AND n.metering_point_id = NEW.metering_point_id
                      AND n.customer_id = v_holder AND n.status IN ('active', 'confirmed_by_grid_owner', 'ending', 'ended')) THEN
    SELECT least(
        (SELECT s.move_in_date FROM public.customer_sites s WHERE s.id = v_site AND s.company_id = NEW.company_id),
        (SELECT min(coalesce(r.confirmed_start_date, r.requested_start_date)) FROM public.supplier_switch_requests r
          WHERE r.company_id = NEW.company_id AND r.customer_id = v_holder AND r.metering_point_id = NEW.metering_point_id
            AND r.status NOT IN ('completed', 'failed', 'cancelled', 'cancelled_before_start', 'rejected'))) INTO v_start;
    IF (NOT v_confirmed AND NOT (NEW.status = 'ended' AND v_end IS NULL))
       OR (v_end >= v_start AND v_end >= (statement_timestamp() AT TIME ZONE 'Europe/Stockholm')::date) THEN
      BEGIN
        PERFORM gridex_private.return_facility_to_running_supply_v1(NEW.company_id, NEW.metering_point_id, NEW.customer_id);
      EXCEPTION WHEN OTHERS THEN
        -- Leveransändringen står alltid fast, överlappsspärren hindrar en andra leverans och ärendet öppnas ändå.
        RAISE WARNING 'facility_return_after_supply_change_failed: %', SQLERRM;
        INSERT INTO public.customer_operation_tasks(company_id, customer_id, site_id, task_type, status, priority, title, description, metadata)
        VALUES (NEW.company_id, v_holder, v_site, 'facility_takeover_review', 'open', 'high', 'Den andra kundens leveransslut har ändrats',
          'Den andra kundens leveransslut på anläggnings-ID ' || v_id || ' har fallit bort eller flyttats. Stoppa den nya kundens byte tills slutet är klart. En anläggning har aldrig två leveranser samtidigt.',
          jsonb_build_object('facility_id', v_id, 'reason', 'supply', 'previous_customer_id', NEW.customer_id));
      END;
    END IF;
  END IF;

  IF NOT v_confirmed THEN RETURN NULL; END IF;
  BEGIN
    PERFORM public.gridex_apply_waiting_facility_claims_v1(NEW.company_id, v_id);
  EXCEPTION WHEN OTHERS THEN
    -- Leveransslutet står alltid fast. Bytesjobbet försöker igen.
    RAISE WARNING 'facility_claim_after_supply_end_failed: %', SQLERRM;
  END;
  RETURN NULL;
END
$function$;
