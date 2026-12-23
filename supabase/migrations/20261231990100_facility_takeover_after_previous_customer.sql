-- Ny kund på en anläggning där bolaget har haft en tidigare kund (inflytt/övertagande).
-- Anläggnings-ID:t är unikt per bolag och ska förbli det: låsta uppslag (Ediel, inkommande
-- mejl) räknar med högst en träff. Därför släpper den tidigare kundens anläggning ID:t till
-- former_facility_id när dess leverans har slutat, och den nya kunden får det. Pågår leveransen
-- (eller en registrering) hos den andra kunden sparas den nya anläggningen med
-- claimed_facility_id och ett granskningsärende; ingen leverans avslutas automatiskt och
-- registreringen fortsätter när den gamla leveransen har slutat.

ALTER TABLE public.customer_sites ADD COLUMN IF NOT EXISTS claimed_facility_id text;
ALTER TABLE public.customer_sites ADD COLUMN IF NOT EXISTS former_facility_id text;
ALTER TABLE public.customer_sites ADD COLUMN IF NOT EXISTS facility_released_at timestamptz;
COMMENT ON COLUMN public.customer_sites.claimed_facility_id IS 'Anläggnings-ID som väntar på att en annan kunds leverans eller registrering avslutas.';
COMMENT ON COLUMN public.customer_sites.former_facility_id IS 'Anläggnings-ID som anläggningen hade tills en senare kund tog över det.';
CREATE INDEX IF NOT EXISTS customer_sites_company_claimed_facility_idx
  ON public.customer_sites (company_id, public.gridex_normalize_facility_id(claimed_facility_id)) WHERE claimed_facility_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS customer_sites_company_former_facility_idx
  ON public.customer_sites (company_id, former_facility_id) WHERE former_facility_id IS NOT NULL;

-- Vem en mätpunkt tillhörde före varje byte, och mätpunkten som den var då.
CREATE TABLE IF NOT EXISTS public.metering_point_handovers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  metering_point_id uuid NOT NULL REFERENCES public.metering_points(id) ON DELETE CASCADE,
  previous_customer_id uuid NOT NULL REFERENCES public.customers(id) ON DELETE CASCADE,
  previous_site_id uuid REFERENCES public.customer_sites(id) ON DELETE CASCADE,
  previous_status text,
  previous_end_date date,
  previous_closed_at timestamptz,
  new_customer_id uuid NOT NULL REFERENCES public.customers(id) ON DELETE CASCADE,
  new_site_id uuid REFERENCES public.customer_sites(id) ON DELETE CASCADE,
  effective_date date NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS metering_point_handovers_point_idx ON public.metering_point_handovers (company_id, metering_point_id, previous_customer_id, created_at DESC);
CREATE INDEX IF NOT EXISTS metering_point_handovers_previous_site_idx ON public.metering_point_handovers (previous_site_id);
CREATE INDEX IF NOT EXISTS metering_point_handovers_previous_customer_idx ON public.metering_point_handovers (previous_customer_id);
CREATE INDEX IF NOT EXISTS metering_point_handovers_new_customer_idx ON public.metering_point_handovers (new_customer_id);
CREATE INDEX IF NOT EXISTS metering_point_handovers_new_site_idx ON public.metering_point_handovers (new_site_id);
ALTER TABLE public.metering_point_handovers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.metering_point_handovers FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS metering_point_handovers_company_read ON public.metering_point_handovers;
CREATE POLICY metering_point_handovers_company_read ON public.metering_point_handovers FOR SELECT TO authenticated
  USING (public.gridex_can_read_company(company_id));
REVOKE ALL ON public.metering_point_handovers FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON public.metering_point_handovers TO authenticated, service_role;

-- Vad som hindrar att p_customer_id får anläggnings-ID:t i bolaget:
-- none (ingen annan har det), free (den andra kundens leverans är slut),
-- supply (pågående eller beslutad leverans), registration (inte avslutad registrering).
CREATE OR REPLACE FUNCTION public.gridex_facility_holder_v1(p_company_id uuid, p_customer_id uuid, p_facility_id text)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog', 'pg_temp' AS $function$
DECLARE
  v_id text := public.gridex_normalize_facility_id(p_facility_id);
  v_today date := (statement_timestamp() AT TIME ZONE 'Europe/Stockholm')::date;
  v_result jsonb := jsonb_build_object('status', 'none');
  h record;
  v_points uuid[];
  v_ended uuid[];
  v_supplied boolean;
  v_status text;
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
    SELECT coalesce(bool_or(
             coalesce(sp.actual_end_date, sp.end_date, CASE WHEN sp.status = 'ended' THEN '-infinity'::date ELSE 'infinity'::date END) >= v_today), false),
           coalesce(array_agg(coalesce(sp.customer_contract_id, sp.contract_id)) FILTER (WHERE
             coalesce(sp.actual_end_date, sp.end_date, CASE WHEN sp.status = 'ended' THEN '-infinity'::date ELSE 'infinity'::date END) < v_today), '{}')
      INTO v_supplied, v_ended
      FROM public.customer_supply_periods sp
     WHERE sp.company_id = p_company_id AND sp.customer_id = h.customer_id AND sp.metering_point_id = ANY (v_points)
       AND sp.status IN ('active', 'confirmed_by_grid_owner', 'ending', 'planned', 'pending', 'ended');

    IF v_supplied OR EXISTS (SELECT 1 FROM public.customer_sites s
         WHERE s.id = h.site_id AND s.company_id = p_company_id AND s.status = 'closed' AND s.move_out_date >= v_today) THEN
      v_status := 'supply';
    ELSIF EXISTS (SELECT 1 FROM public.supplier_switch_requests r
         WHERE r.company_id = p_company_id AND r.customer_id = h.customer_id
           AND (r.metering_point_id = ANY (v_points) OR h.site_id IN (r.customer_site_id, r.site_id))
           AND (r.status IN ('draft', 'queued', 'validated', 'ready_to_send', 'submitted', 'waiting_response', 'manual_followup_required')
             OR (r.status = 'accepted' AND cardinality(v_ended) = 0)))
       OR EXISTS (SELECT 1 FROM public.customer_contracts c
         WHERE c.company_id = p_company_id AND c.customer_id = h.customer_id
           AND (h.site_id IN (c.customer_site_id, c.site_id) OR c.metering_point_id = ANY (v_points))
           AND c.status IN ('draft', 'pending_signature', 'signed', 'active') AND NOT c.id = ANY (v_ended)) THEN
      v_status := 'registration';
    ELSIF cardinality(v_ended) > 0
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

    IF (v_result ->> 'status') = 'none' OR (v_status = 'supply' AND v_result ->> 'status' <> 'supply') OR (v_status = 'registration' AND v_result ->> 'status' = 'free') THEN
      v_result := jsonb_build_object('status', v_status, 'customerId', h.customer_id, 'siteId', h.site_id);
    END IF;
  END LOOP;
  RETURN v_result;
END
$function$;
REVOKE ALL ON FUNCTION public.gridex_facility_holder_v1(uuid, uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_facility_holder_v1(uuid, uuid, text) TO service_role;

-- Den tidigare kundens avslutade anläggning släpper ID:t. Anropas bara när hindret är 'free'.
CREATE OR REPLACE FUNCTION gridex_private.release_ended_facility_v1(p_company_id uuid, p_customer_id uuid, p_normalized text)
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path TO 'pg_catalog', 'pg_temp' AS $function$
  UPDATE public.customer_sites s
     SET former_facility_id = s.facility_id, facility_id = NULL, facility_released_at = statement_timestamp(), updated_at = statement_timestamp()
   WHERE s.company_id = p_company_id AND s.normalized_facility_id = p_normalized AND s.customer_id IS DISTINCT FROM p_customer_id
$function$;
REVOKE ALL ON FUNCTION gridex_private.release_ended_facility_v1(uuid, uuid, text) FROM PUBLIC, anon, authenticated, service_role;

-- Alla vägar som skriver ett anläggnings-ID går genom den här regeln.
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
  v_status := public.gridex_facility_holder_v1(NEW.company_id, NEW.customer_id, NEW.facility_id) ->> 'status';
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
REVOKE ALL ON FUNCTION public.gridex_customer_site_facility_claim_v1() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS a0_customer_sites_facility_claim_v1 ON public.customer_sites;
CREATE TRIGGER a0_customer_sites_facility_claim_v1 BEFORE INSERT OR UPDATE OF facility_id ON public.customer_sites
  FOR EACH ROW EXECUTE FUNCTION public.gridex_customer_site_facility_claim_v1();

-- Granskningsärendet öppnas och stängs med anspråket.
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
    CASE WHEN v_holder ->> 'status' = 'supply' THEN
      'Ni levererar fortfarande el till en annan kund på anläggnings-ID ' || NEW.claimed_facility_id || '. Kontrollera ID:t och om den nya kunden flyttar in eller tar över. Stämmer det: registrera utflytt eller avslut på den andra kunden. Den nya registreringen fortsätter när den leveransen har slutat. Leveransen avslutas aldrig automatiskt.'
    ELSE
      'En annan kund har en registrering som inte är avslutad på anläggnings-ID ' || NEW.claimed_facility_id || '. Kontrollera ID:t och vem som ska ha anläggningen. Är den andra registreringen inaktuell: avsluta den, så fortsätter den nya.'
    END,
    jsonb_build_object('facility_id', NEW.claimed_facility_id, 'reason', v_holder ->> 'status',
      'previous_customer_id', v_holder ->> 'customerId', 'previous_site_id', v_holder ->> 'siteId'));
  RETURN NULL;
END
$function$;
REVOKE ALL ON FUNCTION public.gridex_customer_site_facility_claim_task_v1() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS customer_sites_facility_claim_task_v1 ON public.customer_sites;
CREATE TRIGGER customer_sites_facility_claim_task_v1 AFTER INSERT OR UPDATE ON public.customer_sites
  FOR EACH ROW EXECUTE FUNCTION public.gridex_customer_site_facility_claim_task_v1();

-- Väntande registreringar får sitt anläggnings-ID när hindret är borta, den äldsta först.
-- Ett väntande bytesjobb körs då direkt.
CREATE OR REPLACE FUNCTION public.gridex_apply_waiting_facility_claims_v1(p_company_id uuid, p_facility_id text DEFAULT NULL, p_site_id uuid DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog', 'pg_temp' AS $function$
DECLARE
  c record;
  v_id text := public.gridex_normalize_facility_id(p_facility_id);
  v_status text;
  v_applied jsonb := '[]'::jsonb;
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
    SELECT s.id, s.customer_id, s.claimed_facility_id FROM public.customer_sites s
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
    v_status := public.gridex_facility_holder_v1(p_company_id, c.customer_id, c.claimed_facility_id) ->> 'status';
    EXIT WHEN v_status NOT IN ('free', 'none');
    UPDATE public.customer_sites s SET facility_id = c.claimed_facility_id, updated_at = statement_timestamp()
     WHERE s.id = c.id AND s.company_id = p_company_id;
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
REVOKE ALL ON FUNCTION public.gridex_apply_waiting_facility_claims_v1(uuid, text, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_apply_waiting_facility_claims_v1(uuid, text, uuid) TO service_role;

-- När leveransen har slutat fortsätter den väntande registreringen.
CREATE OR REPLACE FUNCTION public.gridex_supply_end_applies_facility_claims_v1()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog', 'pg_temp' AS $function$
DECLARE
  v_id text;
BEGIN
  IF NEW.status IS DISTINCT FROM 'ended' OR coalesce(NEW.actual_end_date, NEW.end_date) IS NULL THEN RETURN NULL; END IF;
  SELECT p.normalized_metering_point_id INTO v_id FROM public.metering_points p WHERE p.id = NEW.metering_point_id AND p.company_id = NEW.company_id;
  IF v_id IS NULL THEN RETURN NULL; END IF;
  BEGIN
    PERFORM public.gridex_apply_waiting_facility_claims_v1(NEW.company_id, v_id);
  EXCEPTION WHEN OTHERS THEN
    -- Leveransslutet står alltid fast. Bytesjobbet försöker igen.
    RAISE WARNING 'facility_claim_after_supply_end_failed: %', SQLERRM;
  END;
  RETURN NULL;
END
$function$;
REVOKE ALL ON FUNCTION public.gridex_supply_end_applies_facility_claims_v1() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS zz_supply_end_applies_facility_claims_v1 ON public.customer_supply_periods;
CREATE TRIGGER zz_supply_end_applies_facility_claims_v1 AFTER UPDATE OF status, end_date, actual_end_date ON public.customer_supply_periods
  FOR EACH ROW EXECUTE FUNCTION public.gridex_supply_end_applies_facility_claims_v1();

-- En mätpunkt kan aldrig ha två kunder med leverans samtidigt.
CREATE OR REPLACE FUNCTION public.gridex_supply_period_one_customer_v1()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog', 'pg_temp' AS $function$
BEGIN
  IF NEW.status NOT IN ('active', 'confirmed_by_grid_owner', 'ending', 'ended') THEN RETURN NEW; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('gridex-supply:' || NEW.company_id::text || ':' || NEW.metering_point_id::text, 0));
  IF EXISTS (
    SELECT 1 FROM public.customer_supply_periods o
     WHERE o.company_id = NEW.company_id AND o.metering_point_id = NEW.metering_point_id AND o.id <> NEW.id
       AND o.customer_id <> NEW.customer_id
       AND NOT EXISTS (SELECT 1 FROM public.customers m WHERE m.id = o.customer_id AND m.company_id = o.company_id AND m.merged_into_customer_id = NEW.customer_id)
       AND o.status IN ('active', 'confirmed_by_grid_owner', 'ending', 'ended')
       AND coalesce(NEW.market_start_at, coalesce(NEW.actual_start_date, NEW.start_date)::timestamp AT TIME ZONE 'Europe/Stockholm')
           < coalesce(o.market_end_at, (coalesce(o.actual_end_date, o.end_date) + 1)::timestamp AT TIME ZONE 'Europe/Stockholm', 'infinity'::timestamptz)
       AND coalesce(o.market_start_at, coalesce(o.actual_start_date, o.start_date)::timestamp AT TIME ZONE 'Europe/Stockholm')
           < coalesce(NEW.market_end_at, (coalesce(NEW.actual_end_date, NEW.end_date) + 1)::timestamp AT TIME ZONE 'Europe/Stockholm', 'infinity'::timestamptz)
  ) THEN
    RAISE EXCEPTION 'supply_period_overlaps_other_customer' USING ERRCODE = '23P01';
  END IF;
  RETURN NEW;
END
$function$;
REVOKE ALL ON FUNCTION public.gridex_supply_period_one_customer_v1() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS zy_customer_supply_periods_one_customer_v1 ON public.customer_supply_periods;
CREATE TRIGGER zy_customer_supply_periods_one_customer_v1
  BEFORE INSERT OR UPDATE OF customer_id, metering_point_id, status, start_date, end_date, actual_start_date, actual_end_date, market_start_at, market_end_at
  ON public.customer_supply_periods FOR EACH ROW EXECUTE FUNCTION public.gridex_supply_period_one_customer_v1();

-- Mätpunkten flyttas när den tidigare kundens leverans är slut. Värden efter en flytt stämplas
-- alltid efter leveransperiod för just den punkten (nedan), så flytten kräver inte längre att
-- hela bolaget har läget 'aktiv'.
CREATE OR REPLACE FUNCTION public.gridex_transfer_metering_point_customer_v1(p_company_id uuid, p_metering_point_id uuid, p_new_customer_id uuid, p_new_customer_site_id uuid, p_effective_date date)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog', 'pg_temp' AS $function$
DECLARE
  v_point public.metering_points%rowtype;
  v_today date := (statement_timestamp() AT TIME ZONE 'Europe/Stockholm')::date;
  -- En framtida inflyttningsdag hindrar inte: punkten är ledig när den gamla leveransen är slut.
  v_effective date := least(p_effective_date, v_today);
  v_status text;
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
  v_status := public.gridex_facility_holder_v1(p_company_id, p_new_customer_id, v_point.normalized_metering_point_id) ->> 'status';
  IF v_status = 'supply' THEN
    RAISE EXCEPTION 'previous_supply_period_not_ended' USING ERRCODE = '23514';
  ELSIF v_status = 'registration' THEN
    RAISE EXCEPTION 'previous_registration_not_closed' USING ERRCODE = '23514';
  END IF;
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
      previous_status, previous_end_date, previous_closed_at, new_customer_id, new_site_id, effective_date)
    VALUES (p_company_id, v_point.id, v_point.customer_id, coalesce(v_point.customer_site_id, v_point.site_id),
      v_point.status, v_point.end_date, v_point.closed_at, p_new_customer_id, p_new_customer_site_id, v_effective);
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

-- Kundens anläggning för en mätpunkt, också efter att punkten har fått en ny kund.
CREATE OR REPLACE FUNCTION gridex_private.metering_point_site_for_customer_v1(p_company_id uuid, p_metering_point_id uuid, p_customer_id uuid)
RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog', 'pg_temp' AS $function$
  SELECT CASE WHEN p.customer_id IS NULL OR p.customer_id = p_customer_id THEN coalesce(p.customer_site_id, p.site_id)
    ELSE (SELECT h.previous_site_id FROM public.metering_point_handovers h
           WHERE h.company_id = p_company_id AND h.metering_point_id = p.id AND h.previous_customer_id = p_customer_id
           ORDER BY h.created_at DESC, h.id DESC LIMIT 1) END
    FROM public.metering_points p WHERE p.id = p_metering_point_id AND p.company_id = p_company_id
$function$;
REVOKE ALL ON FUNCTION gridex_private.metering_point_site_for_customer_v1(uuid, uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION gridex_private.metering_point_site_for_customer_v1(uuid, uuid, uuid) TO service_role;

-- Värden på en punkt som har bytt kund följer alltid leveransperioden, med periodkundens anläggning.
CREATE OR REPLACE FUNCTION public.gridex_metering_value_period_attribution_v1()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  v_match jsonb;
  v_mode text;
  v_status text;
  v_site uuid;
BEGIN
  IF NEW.company_id IS NULL OR NEW.metering_point_id IS NULL THEN
    RETURN NEW;
  END IF;
  -- DGI-värden är bundna till sitt tillstånd vid lagring.
  IF TG_TABLE_NAME = 'metering_values' THEN
    IF NEW.permission_id IS NOT NULL THEN
      RETURN NEW;
    END IF;
  END IF;
  v_mode := public.gridex_metering_period_attribution_mode_v1(NEW.company_id);
  IF v_mode <> 'aktiv' AND EXISTS (SELECT 1 FROM public.metering_point_handovers h
       WHERE h.company_id = NEW.company_id AND h.metering_point_id = NEW.metering_point_id) THEN
    v_mode := 'aktiv';
  END IF;
  v_match := public.gridex_metering_supply_period_match_v1(NEW.company_id, NEW.metering_point_id, NEW.period_start, NEW.period_end);
  v_status := v_match ->> 'status';

  IF v_status = 'matched' THEN
    IF NEW.customer_id IS NOT DISTINCT FROM (v_match ->> 'customerId')::uuid OR v_mode = 'aktiv' THEN
      NEW.customer_id := (v_match ->> 'customerId')::uuid;
      NEW.supply_period_id := (v_match ->> 'supplyPeriodId')::uuid;
      IF NOT EXISTS (SELECT 1 FROM public.customer_sites s WHERE s.id = coalesce(NEW.customer_site_id, NEW.site_id)
                       AND s.company_id = NEW.company_id AND s.customer_id = NEW.customer_id) THEN
        v_site := gridex_private.metering_point_site_for_customer_v1(NEW.company_id, NEW.metering_point_id, NEW.customer_id);
        IF v_site IS NOT NULL THEN
          NEW.site_id := v_site;
          NEW.customer_site_id := v_site;
        END IF;
      END IF;
    END IF;
  ELSIF v_mode = 'aktiv' THEN
    NEW.customer_id := NULL;
    NEW.supply_period_id := NULL;
    NEW.status := 'quarantined';
    NEW.billing_status := 'blocked';
    NEW.billing_gate_status := 'blocked';
    NEW.billing_gate_reasons := coalesce(NEW.billing_gate_reasons, '[]'::jsonb) || jsonb_build_array('supply_period_quarantine');
  END IF;
  -- Avvikelserna listas en gång per sats och mätpunkt (statement-triggern nedan).
  RETURN NEW;
END
$function$;

-- Slutfaktura för den tidigare kunden: dess egen leveransperiod på punkten räcker som koppling.
CREATE OR REPLACE FUNCTION public.gridex_enforce_customer_contract_chain_v1()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_row jsonb:=to_jsonb(new);
  v_company_id uuid:=nullif(v_row->>'company_id','')::uuid;
  v_customer_id uuid:=nullif(v_row->>'customer_id','')::uuid;
  v_contract_id uuid:=coalesce(
    nullif(v_row->>'customer_contract_id','')::uuid,
    nullif(v_row->>'contract_id','')::uuid
  );
  v_metering_point_id uuid:=nullif(v_row->>'metering_point_id','')::uuid;
  v_underlay_id uuid:=nullif(v_row->>'billing_underlay_id','')::uuid;
  v_export_item_id uuid:=coalesce(
    nullif(v_row->>'invoice_export_item_id','')::uuid,
    nullif(v_row->>'canonical_export_item_id','')::uuid
  );
begin
  if v_company_id is null or v_customer_id is null then
    raise exception using errcode='23502',message='customer_chain_company_customer_required';
  end if;
  if v_contract_id is not null and not exists(
    select 1 from public.customer_contracts cc
    where cc.id=v_contract_id
      and cc.company_id=v_company_id
      and cc.customer_id=v_customer_id
  ) then
    raise exception using errcode='23514',message='customer_chain_contract_mismatch';
  end if;
  if v_metering_point_id is not null and not exists(
    select 1 from public.metering_points mp
    where mp.id=v_metering_point_id
      and mp.company_id=v_company_id
      and mp.customer_id=v_customer_id
  ) and not (tg_table_name='customer_supply_periods' and tg_op='UPDATE' and exists(
    -- En befintlig period på en punkt som senare fått en ny kund ligger kvar.
    select 1 from public.customer_supply_periods own
    where own.id=nullif(v_row->>'id','')::uuid and own.company_id=v_company_id
      and own.customer_id=v_customer_id and own.metering_point_id=v_metering_point_id
  )) and not (tg_table_name<>'customer_supply_periods' and exists(
    select 1 from public.customer_supply_periods sp
    where sp.company_id=v_company_id and sp.metering_point_id=v_metering_point_id and sp.customer_id=v_customer_id
      and sp.status in ('active','confirmed_by_grid_owner','ending','ended')
  )) then
    raise exception using errcode='23514',message='customer_chain_metering_point_mismatch';
  end if;
  if v_underlay_id is not null and not exists(
    select 1 from public.billing_underlays bu
    where bu.id=v_underlay_id
      and bu.company_id=v_company_id
      and bu.customer_id=v_customer_id
      and (
        v_contract_id is null
        or coalesce(bu.customer_contract_id,bu.contract_id)=v_contract_id
      )
  ) then
    raise exception using errcode='23514',message='customer_chain_underlay_mismatch';
  end if;
  if v_export_item_id is not null and not exists(
    select 1 from public.invoice_export_items iei
    where iei.id=v_export_item_id
      and iei.company_id=v_company_id
      and iei.customer_id=v_customer_id
      and (
        v_contract_id is null
        or iei.customer_contract_id=v_contract_id
      )
  ) then
    raise exception using errcode='23514',message='customer_chain_export_item_mismatch';
  end if;
  return new;
end
$function$;

-- Den tidigare kundens egna förbrukning ligger kvar på dennes anläggning.
CREATE OR REPLACE FUNCTION gridex_private.portal_consumption_supply_windows_v1(p_company_id uuid, p_customer_ids uuid[])
 RETURNS TABLE(customer_id uuid, metering_point_id uuid, starts_at timestamp with time zone, ends_at timestamp with time zone, confirmed boolean)
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog'
 SET "TimeZone" TO 'UTC'
AS $function$
  WITH scoped_periods AS MATERIALIZED (
    SELECT sp.id, sp.customer_id, sp.metering_point_id, sp.status, sp.actual_start_date,
      sp.start_date, sp.actual_end_date, sp.end_date, sp.market_start_at,
      sp.market_end_at, sp.market_state_version
    FROM public.customer_supply_periods sp
    JOIN public.metering_points mp
      ON (mp.company_id, mp.id) = (sp.company_id, sp.metering_point_id)
    JOIN public.customer_sites s
      ON (s.company_id, s.customer_id, s.id) =
         (sp.company_id, sp.customer_id, gridex_private.metering_point_site_for_customer_v1(sp.company_id, mp.id, sp.customer_id))
    WHERE sp.company_id = p_company_id
      AND sp.customer_id = ANY(p_customer_ids)
      AND sp.status IN ('active', 'confirmed_by_grid_owner', 'ending', 'ended')
      AND mp.measurement_type IN ('consumption', 'mixed')
  ), source_end_periods AS (
    SELECT p.id, p.customer_id,
      (row_number() OVER (PARTITION BY p.customer_id ORDER BY p.id) - 1) / 1000 AS batch_no
    FROM scoped_periods p
    WHERE p.actual_end_date IS NULL
      AND (p.status = 'ended' OR (p.status = 'ending' AND isfinite(p.end_date)
        AND isfinite(p.market_end_at)
        AND p.market_end_at > (p.end_date + 1)::timestamp AT TIME ZONE 'Europe/Stockholm'))
  ), source_end_batches AS (
    SELECT p.customer_id, array_agg(p.id ORDER BY p.id) AS ids
    FROM source_end_periods p
    GROUP BY p.customer_id, p.batch_no
  ), verified_ends AS MATERIALIZED (
    SELECT p.customer_id, e.period_id, e.market_state_version, e.effective_end_at
    FROM source_end_batches p
    CROSS JOIN LATERAL public.gridex_portal_verified_supply_ends_v1(p_company_id, p.customer_id, p.ids) e
  )
  SELECT p.customer_id, p.metering_point_id,
    greatest(
      coalesce(p.actual_start_date, p.start_date)::timestamp AT TIME ZONE 'Europe/Stockholm',
      coalesce(p.market_start_at, '-infinity'::timestamptz)
    ),
    least(
      coalesce((p.actual_end_date + 1)::timestamp AT TIME ZONE 'Europe/Stockholm', 'infinity'::timestamptz),
      CASE WHEN e.period_id IS NULL THEN
        coalesce((p.end_date + 1)::timestamp AT TIME ZONE 'Europe/Stockholm', 'infinity'::timestamptz)
      ELSE 'infinity'::timestamptz END,
      coalesce(e.effective_end_at, p.market_end_at, 'infinity'::timestamptz)
    ),
    p.actual_start_date IS NOT NULL AND p.market_start_at IS NOT NULL
      AND (p.status <> 'ended' OR p.actual_end_date IS NOT NULL OR e.period_id IS NOT NULL)
  FROM scoped_periods p
  LEFT JOIN verified_ends e
    ON (e.customer_id, e.period_id, e.market_state_version) = (p.customer_id, p.id, p.market_state_version)
      AND e.effective_end_at = p.market_end_at
$function$;

CREATE OR REPLACE FUNCTION gridex_private.portal_site_monthly_consumption_v1(p_company_id uuid, p_customer_ids uuid[], p_from_month date, p_to_month date)
 RETURNS TABLE(site_id uuid, month_key text, total_kwh numeric, value_count bigint, metering_point_count bigint, covered_seconds bigint, expected_seconds bigint, is_complete boolean, reason_codes text[], period_start timestamp with time zone, period_end timestamp with time zone)
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'pg_catalog', 'public'
AS $function$
begin
  if p_company_id is null
     or p_customer_ids is null
     or cardinality(p_customer_ids) = 0
     or cardinality(p_customer_ids) > 50
     or array_position(p_customer_ids, null) is not null then
    raise exception 'portal_consumption_scope_invalid' using errcode = '22023';
  end if;
  if p_from_month is null or p_to_month is null or p_from_month > p_to_month
     or p_to_month > (p_from_month + interval '36 months')::date then
    raise exception 'portal_consumption_period_invalid' using errcode = '22023';
  end if;
  if exists (
    select 1
    from unnest(p_customer_ids) as requested(customer_id)
    where not exists (
      select 1 from public.customers c
      where c.id = requested.customer_id and c.company_id = p_company_id
    )
  ) then
    raise exception 'portal_consumption_customer_scope_invalid' using errcode = '42501';
  end if;

  return query
  with month_bounds as (
    select
      to_char(m.local_start, 'YYYY-MM') as month_key,
      m.local_start at time zone 'Europe/Stockholm' as starts_at,
      (m.local_start + interval '1 month') at time zone 'Europe/Stockholm' as ends_at
    from generate_series(
      date_trunc('month', p_from_month::timestamp),
      date_trunc('month', p_to_month::timestamp),
      interval '1 month'
    ) as m(local_start)
  ), supply_bounds as (
    select w.customer_id, w.metering_point_id, w.starts_at, w.ends_at, w.confirmed
    from gridex_private.portal_consumption_supply_windows_v1(p_company_id, p_customer_ids) w
  ), series_windows as (
    select
      m.month_key,
      b.customer_id,
      b.metering_point_id,
      max(site.id::text)::uuid as site_id,
      -- Planned dates can locate a legacy review month. Only confirmed bounds
      -- contribute expected coverage or admit readings.
      range_agg(tstzrange(greatest(m.starts_at, b.starts_at), least(m.ends_at, b.ends_at), '[)'))
        filter (where b.confirmed) as expected_ranges,
      bool_or(not b.confirmed) as has_unconfirmed_supply
    from month_bounds m
    join supply_bounds b on b.starts_at < m.ends_at and b.ends_at > m.starts_at
    -- The supply windows already bind the point to a site of the same company and customer.
    join public.metering_points mp on (mp.company_id, mp.id) = (p_company_id, b.metering_point_id)
    join public.customer_sites site
      on (site.company_id, site.customer_id, site.id) = (p_company_id, b.customer_id, gridex_private.metering_point_site_for_customer_v1(p_company_id, mp.id, b.customer_id))
    where b.starts_at < b.ends_at
    group by m.month_key, b.customer_id, b.metering_point_id
  ), clipped_readings as (
    select
      w.month_key,
      w.customer_id,
      w.metering_point_id,
      mv.value_kwh,
      w.expected_ranges * tstzmultirange(r.reading_range) as reading_ranges,
      not (w.expected_ranges @> r.reading_range) as needs_energy_allocation
    from series_windows w
    join public.metering_values mv
      on mv.company_id = p_company_id and mv.customer_id = w.customer_id
      and mv.metering_point_id = w.metering_point_id
      and mv.period_start < upper(range_merge(w.expected_ranges))
      and mv.period_end > lower(range_merge(w.expected_ranges))
    cross join lateral (
      select case when mv.period_end > mv.period_start
        then tstzrange(mv.period_start, mv.period_end, '[)') end as reading_range
    ) r
    where w.expected_ranges && tstzmultirange(r.reading_range)
      and mv.is_current and mv.revision_status = 'current'
      and mv.direction = 'consumption' and mv.value_kwh is not null
  ), observed as (
    select
      r.month_key,
      r.customer_id,
      r.metering_point_id,
      count(*) as value_count,
      sum(r.value_kwh) as total_kwh,
      range_agg(r.reading_ranges) as covered_ranges,
      sum((
        select sum(extract(epoch from upper(u.span) - lower(u.span)))
        from unnest(r.reading_ranges) as u(span)
      )) as raw_seconds,
      bool_or(r.needs_energy_allocation) as needs_energy_allocation
    from clipped_readings r
    group by r.month_key, r.customer_id, r.metering_point_id
  ), coverage as (
    select
      w.site_id,
      w.month_key,
      w.metering_point_id,
      w.has_unconfirmed_supply,
      coalesce(o.value_count, 0) as value_count,
      o.total_kwh,
      coalesce(covered.seconds, 0) as covered_seconds,
      coalesce(expected.seconds, 0) as expected_seconds,
      coalesce(o.raw_seconds > covered.seconds, false) as overlaps,
      coalesce(o.needs_energy_allocation, false) as crosses_boundary
    from series_windows w
    left join observed o using (month_key, customer_id, metering_point_id)
    cross join lateral (
      select sum(extract(epoch from upper(u.span) - lower(u.span))) as seconds
      from unnest(w.expected_ranges) as u(span)
    ) expected
    cross join lateral (
      select sum(extract(epoch from upper(u.span) - lower(u.span))) as seconds
      from unnest(o.covered_ranges) as u(span)
    ) covered
  )
  select
    c.site_id,
    c.month_key,
    -- The union makes overlap visible. Energy requires a separate allocation
    -- rule when readings overlap or cross an authorized month or supply boundary.
    case when bool_or(c.overlaps or c.crosses_boundary) then null else sum(c.total_kwh) end,
    sum(c.value_count)::bigint,
    count(distinct c.metering_point_id)::bigint,
    sum(c.covered_seconds)::bigint,
    sum(c.expected_seconds)::bigint,
    bool_and(c.expected_seconds > 0 and c.covered_seconds = c.expected_seconds
      and not c.has_unconfirmed_supply and not c.overlaps and not c.crosses_boundary),
    array_remove(array[
      case when bool_or(c.covered_seconds < c.expected_seconds) then 'coverage_gap' end,
      case when bool_or(c.overlaps) then 'reading_overlap' end,
      case when bool_or(c.crosses_boundary) then 'reading_crosses_boundary' end,
      case when bool_or(c.has_unconfirmed_supply) then 'supply_unconfirmed' end
    ], null)::text[],
    min(m.starts_at),
    min(m.ends_at)
  from coverage c
  join month_bounds m on m.month_key = c.month_key
  group by c.site_id, c.month_key
  order by c.month_key desc, c.site_id;
end;
$function$;

CREATE OR REPLACE FUNCTION public.gridex_portal_consumption_authority_v1(p_company_id uuid, p_customer_id uuid, p_site_ids uuid[])
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'pg_catalog'
 SET "TimeZone" TO 'UTC'
AS $function$
DECLARE
  point_ids uuid[];
  point_rows jsonb;
  period_rows jsonb;
  requested_sites integer;
  points_owned boolean;
BEGIN
  IF current_user <> 'service_role' THEN
    RAISE EXCEPTION USING ERRCODE='42501', MESSAGE='consumption_authority_service_role_required';
  END IF;
  IF p_company_id IS NULL OR p_customer_id IS NULL OR p_site_ids IS NULL
      OR array_ndims(p_site_ids)>1 OR cardinality(p_site_ids)>100 THEN
    RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='invalid_consumption_site_scope';
  END IF;
  requested_sites := cardinality(p_site_ids);
  IF (SELECT count(DISTINCT id) FROM unnest(p_site_ids) AS input(id))<>requested_sites THEN
    RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='invalid_consumption_site_scope';
  END IF;
  IF (SELECT count(*) FROM public.customer_sites site
      WHERE (site.company_id,site.customer_id)=(p_company_id,p_customer_id) AND site.id=ANY(p_site_ids))<>requested_sites THEN
    RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='consumption_site_scope_changed';
  END IF;

  SELECT coalesce(array_agg(selected.id),ARRAY[]::uuid[]),
         coalesce(jsonb_agg(to_jsonb(selected) ORDER BY selected.id),'[]'::jsonb),
         coalesce(bool_and((selected.customer_id IS NULL OR selected.customer_id=p_customer_id)
           AND coalesce(selected.customer_site_id,selected.site_id)=ANY(p_site_ids)),true)
  INTO point_ids, point_rows, points_owned
  FROM (
    SELECT point.id,point.company_id,point.customer_id,point.site_id,point.customer_site_id,
           point.metering_point_id,point.site_facility_id,point.status
    FROM public.metering_points point
    LEFT JOIN public.customer_sites canonical
      ON (canonical.company_id,canonical.customer_id,canonical.id)=(p_company_id,p_customer_id,point.customer_site_id)
    WHERE point.company_id=p_company_id
      AND (point.customer_site_id=ANY(p_site_ids) OR point.site_id=ANY(p_site_ids))
      -- Suppress an old alias only when the actual canonical site is owned
      -- by this customer. Unverified links must hold the application read.
      AND (point.customer_site_id=ANY(p_site_ids) OR canonical.id IS NULL)
    UNION ALL
    -- Kundens tidigare punkt, som den var när en ny kund tog över den.
    SELECT point.id,point.company_id,former.previous_customer_id,former.previous_site_id,former.previous_site_id,
           point.metering_point_id,point.site_facility_id,coalesce(former.previous_status,'closed')
    FROM (
      SELECT DISTINCT ON (handover.metering_point_id) handover.* FROM public.metering_point_handovers handover
      WHERE handover.company_id=p_company_id AND handover.previous_customer_id=p_customer_id
      ORDER BY handover.metering_point_id, handover.created_at DESC, handover.id DESC
    ) former
    JOIN public.metering_points point ON point.id=former.metering_point_id AND point.company_id=p_company_id
      AND point.customer_id IS DISTINCT FROM p_customer_id
    WHERE former.previous_site_id=ANY(p_site_ids)
    LIMIT 1001
  ) AS selected;
  IF cardinality(point_ids)>1000 THEN
    RAISE EXCEPTION USING ERRCODE='54000', MESSAGE='consumption_point_capacity';
  END IF;
  IF points_owned IS NOT TRUE THEN
    RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='consumption_point_scope_changed';
  END IF;
  IF cardinality(point_ids)=0 THEN
    RETURN jsonb_build_object('points',point_rows,'point_count',0,'periods','[]'::jsonb,'period_count',0);
  END IF;

  SELECT coalesce(jsonb_agg(to_jsonb(selected) ORDER BY selected.id),'[]'::jsonb)
  INTO period_rows
  FROM (
    SELECT period.id,period.company_id,period.customer_id,period.metering_point_id,period.status,
           period.actual_start_date,period.actual_end_date,period.end_date,period.market_start_at,period.market_end_at,
           period.market_state_version
    FROM public.customer_supply_periods period
    WHERE (period.company_id,period.customer_id)=(p_company_id,p_customer_id) AND period.metering_point_id=ANY(point_ids)
    LIMIT 1001
  ) AS selected;
  IF jsonb_array_length(period_rows)>1000 THEN
    RAISE EXCEPTION USING ERRCODE='54000', MESSAGE='consumption_period_capacity';
  END IF;
  RETURN jsonb_build_object('points',point_rows,'point_count',cardinality(point_ids),
                            'periods',period_rows,'period_count',jsonb_array_length(period_rows));
END;
$function$;

-- Registrerad utflytt: punktens läge hos den utflyttade kunden, också efter att en ny kund tagit över.
CREATE OR REPLACE FUNCTION gridex_received_sources.planned_move_out_supply_window_v1(period public.customer_supply_periods, contract public.customer_contracts, start_at timestamp with time zone, end_at timestamp with time zone)
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog'
AS $function$
    SELECT coalesce(
      period.status IN ('active','confirmed_by_grid_owner')
      AND period.source='ediel_qualified_source' AND period.source_process='supplier_switch_confirmation'
      AND period.source_message_id IS NOT NULL AND period.source_end_message_id IS NULL
      AND period.actual_end_date IS NULL AND isfinite(period.end_date)
      AND period.metadata->>'planned_end_source'='customer_lifecycle_close'
      AND period.metadata->>'planned_end_reason'='move_out'
      AND contract.id=coalesce(period.customer_contract_id,period.contract_id)
      AND (period.contract_id IS NULL OR period.contract_id=contract.id)
      AND (period.customer_contract_id IS NULL OR period.customer_contract_id=contract.id)
      AND contract.company_id=period.company_id AND contract.customer_id=period.customer_id
      AND contract.metering_point_id=period.metering_point_id
      AND contract.status='terminated' AND contract.termination_reason='move_out'
      AND isfinite(contract.ended_at)
      AND ((contract.ended_at AT TIME ZONE 'UTC')::date=period.end_date
        OR (contract.ended_at AT TIME ZONE 'Europe/Stockholm')::date=period.end_date)
      AND isfinite(start_at) AND isfinite(end_at) AND start_at<end_at
      AND isfinite(period.market_start_at) AND period.market_start_at<=start_at
      AND end_at<=((period.end_date+1)::timestamp AT TIME ZONE 'Europe/Stockholm')
      AND (period.market_end_at IS NULL OR (isfinite(period.market_end_at) AND end_at<=period.market_end_at))
      AND EXISTS (
        SELECT FROM public.customers customer
        JOIN public.customer_lifecycle_events event
          ON event.company_id=customer.company_id AND event.customer_id=customer.id
          AND event.created_at=customer.lifecycle_closed_at AND event.created_by=customer.lifecycle_closed_by
        JOIN (
          SELECT mp.company_id,mp.id,mp.customer_id,mp.site_id,mp.customer_site_id,mp.status,mp.end_date,mp.closed_at FROM public.metering_points mp
          WHERE mp.company_id=period.company_id AND mp.id=period.metering_point_id
          UNION ALL
          SELECT h.company_id,h.metering_point_id,h.previous_customer_id,h.previous_site_id,h.previous_site_id,h.previous_status,h.previous_end_date,h.previous_closed_at
          FROM public.metering_point_handovers h WHERE h.company_id=period.company_id AND h.metering_point_id=period.metering_point_id
        ) point
          ON point.company_id=customer.company_id AND point.customer_id=customer.id AND point.id=period.metering_point_id
          AND point.status='closed' AND point.end_date=period.end_date AND point.closed_at=event.created_at
        JOIN public.customer_sites site
          ON site.company_id=customer.company_id AND site.customer_id=customer.id
          AND site.id=coalesce(point.site_id,point.customer_site_id)
          AND site.id=coalesce(contract.site_id,contract.customer_site_id)
          AND (point.customer_site_id IS NULL OR point.customer_site_id=site.id)
          AND (contract.customer_site_id IS NULL OR contract.customer_site_id=site.id)
          AND site.status='closed' AND site.move_out_date=period.end_date AND site.closed_at=event.created_at
        JOIN gridex_received_sources.normal_switch_confirmations confirmation
          ON confirmation.company_id=period.company_id AND confirmation.period_id=period.id
          AND confirmation.contract_id=contract.id AND confirmation.source_message_id=period.source_message_id
          AND coalesce(confirmation.confirmed_switch->>'site_id',confirmation.confirmed_switch->>'customer_site_id')=site.id::text
        JOIN public.customer_contract_events termination
          ON termination.company_id=customer.company_id AND termination.customer_id=customer.id
          AND termination.customer_contract_id=contract.id AND termination.happened_at=event.created_at
          AND termination.actor_user_id=event.created_by AND termination.event_type='terminated'
          AND termination.metadata->>'source'='admin_customer_card'
          AND termination.metadata->>'termination_reason'='move_out'
          AND termination.metadata->>'ends_at'=period.end_date::text
        WHERE customer.company_id=period.company_id AND customer.id=period.customer_id
          AND customer.status='moved' AND customer.moved_out_at=period.end_date
          AND event.event_type='move_out' AND event.event_status='completed' AND event.effective_date=period.end_date
          AND event.payload->>'source'='admin_customer_card'
          AND event.created_at=CASE
            WHEN period.metadata->>'planned_end_recorded_at'
              ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(\.[0-9]{1,6})?[+-][0-9]{2}:[0-9]{2}$'
              AND pg_input_is_valid(period.metadata->>'planned_end_recorded_at','timestamptz')
            THEN (period.metadata->>'planned_end_recorded_at')::timestamptz
          END
      ),false)
  $function$;

CREATE OR REPLACE FUNCTION public.gridex_ensure_billing_export_blocker_task_v1(p_company_id uuid, p_item_id uuid, p_actor_user_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
 SET lock_timeout TO '5s'
AS $function$
DECLARE
  item record;
  task record;
  run_id uuid;
  run_status text;
  candidate_ids uuid[];
  task_id uuid;
  item_key text;
  automation_key text;
  outcome text;
  hold_reason text;
  linked boolean:=false;
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'billing_export_blocker_service_role_required' USING ERRCODE='42501';
  END IF;
  IF p_company_id IS NULL OR p_item_id IS NULL OR p_actor_user_id IS NULL THEN
    RAISE EXCEPTION 'billing_export_blocker_command_invalid' USING ERRCODE='22023';
  END IF;

  PERFORM 1 FROM public.companies
  WHERE id=p_company_id AND is_active IS DISTINCT FROM false AND is_paused IS NOT TRUE
    AND coalesce(status,'active') NOT IN
      ('paused','suspended','inactive','closed','archived','pending_deletion','deleted','deleted_test_only')
  FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'billing_export_blocker_actor_or_company_forbidden' USING ERRCODE='42501';
  END IF;
  IF (
    public.gridex_actor_has_company_permission(p_actor_user_id,p_company_id,'billing_underlay.export')
    OR public.gridex_actor_has_company_permission(p_actor_user_id,p_company_id,'cases.write')
  ) IS DISTINCT FROM true THEN
    IF (
      public.gridex_actor_has_company_permission(p_actor_user_id,p_company_id,'metering.write')
      OR public.gridex_actor_has_company_permission(p_actor_user_id,p_company_id,'customers.write')
    ) IS TRUE THEN
      RETURN jsonb_build_object('itemId',p_item_id,'outcome','held','taskId',null,
        'taskCreated',false,'linked',false,'reason','capability_required');
    END IF;
    RAISE EXCEPTION 'billing_export_blocker_actor_or_company_forbidden' USING ERRCODE='42501';
  END IF;

  -- The run is locked before the item, like the existing export/result writers.
  SELECT i.billing_export_run_id INTO run_id FROM public.billing_export_run_items i
  WHERE i.company_id=p_company_id AND i.id=p_item_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'billing_export_blocker_item_not_found' USING ERRCODE='P0002';
  END IF;
  SELECT r.status INTO run_status FROM public.billing_export_runs r
  WHERE r.company_id=p_company_id AND r.id=run_id FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'billing_export_blocker_run_scope_changed' USING ERRCODE='23514';
  END IF;
  SELECT * INTO item FROM public.billing_export_run_items
  WHERE company_id=p_company_id AND id=p_item_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'billing_export_blocker_item_not_found' USING ERRCODE='P0002';
  END IF;
  IF item.billing_export_run_id IS DISTINCT FROM run_id
    OR (item.export_run_id IS NOT NULL AND item.export_run_id<>run_id) THEN
    RAISE EXCEPTION 'billing_export_blocker_run_scope_changed' USING ERRCODE='23514';
  END IF;

  IF item.status<>'blocked' OR item.export_status IN ('queued','sent','acknowledged')
    OR item.partner_result_type='accepted' OR run_status='cancelled' THEN
    hold_reason:='not_blocked';
  ELSIF item.customer_id IS NULL THEN
    hold_reason:='customer_unbound';
  END IF;
  IF hold_reason IS NOT NULL THEN
    RETURN jsonb_build_object('itemId',p_item_id,'outcome','held','taskId',null,
      'taskCreated',false,'linked',false,'reason',hold_reason);
  END IF;

  -- A customer-level blocker can legitimately lack a site, meter or contract.
  IF NOT EXISTS (SELECT FROM public.customers c
      WHERE c.company_id=item.company_id AND c.id=item.customer_id)
    OR (item.site_id IS NOT NULL AND NOT EXISTS (SELECT FROM public.customer_sites s
      WHERE s.company_id=item.company_id AND s.id=item.site_id AND s.customer_id=item.customer_id))
    OR (item.metering_point_id IS NOT NULL AND NOT EXISTS (
      SELECT FROM public.metering_points m
      LEFT JOIN public.customer_sites s ON s.id=coalesce(m.customer_site_id,m.site_id)
        AND s.company_id=m.company_id
      WHERE m.company_id=item.company_id AND m.id=item.metering_point_id
        AND (EXISTS (SELECT FROM public.metering_point_handovers h WHERE h.company_id=m.company_id AND h.metering_point_id=m.id
              AND h.previous_customer_id=item.customer_id AND (item.site_id IS NULL OR h.previous_site_id=item.site_id))
          OR ((m.customer_id IS NOT NULL OR s.customer_id IS NOT NULL)
        AND (m.customer_id IS NULL OR m.customer_id=item.customer_id)
        AND (coalesce(m.customer_site_id,m.site_id) IS NULL OR s.customer_id=item.customer_id)
        AND (m.site_id IS NULL OR m.customer_site_id IS NULL OR m.site_id=m.customer_site_id)
        AND (item.site_id IS NULL OR coalesce(m.customer_site_id,m.site_id)=item.site_id)))))
    OR (item.contract_id IS NOT NULL AND NOT EXISTS (SELECT FROM public.customer_contracts c
      WHERE c.company_id=item.company_id AND c.id=item.contract_id AND c.customer_id=item.customer_id))
    OR (item.billing_underlay_id IS NOT NULL AND NOT EXISTS (SELECT FROM public.billing_underlays u
      WHERE u.company_id=item.company_id AND u.id=item.billing_underlay_id AND u.customer_id=item.customer_id)) THEN
    RAISE EXCEPTION 'billing_export_blocker_item_scope_changed' USING ERRCODE='23514';
  END IF;

  item_key:=item.id::text;
  automation_key:='billing-export-blocker:'||item_key;
  SELECT array_agg(matched.id) INTO candidate_ids FROM (
    SELECT t.id FROM public.customer_operation_tasks t
    WHERE t.company_id=item.company_id AND t.customer_id=item.customer_id
      AND t.task_type='billing_export_blocker'
      AND (t.metadata->>'exportRunItemId'=item_key OR t.metadata->>'billingExportRunItemId'=item_key
        OR t.metadata->>'automationKey'=automation_key)
    ORDER BY t.id LIMIT 2 FOR UPDATE
  ) matched;
  IF coalesce(cardinality(candidate_ids),0)>1 THEN
    RAISE EXCEPTION 'billing_export_blocker_task_ambiguous' USING ERRCODE='23514';
  END IF;
  task_id:=coalesce(item.blocker_case_id,candidate_ids[1]);
  IF task_id IS NOT NULL THEN
    SELECT * INTO task FROM public.customer_operation_tasks
    WHERE company_id=item.company_id AND id=task_id FOR UPDATE;
    IF NOT FOUND OR task.id IS DISTINCT FROM candidate_ids[1] OR task.customer_id IS DISTINCT FROM item.customer_id
      OR task.site_id IS DISTINCT FROM item.site_id OR task.metering_point_id IS DISTINCT FROM item.metering_point_id
      OR task.task_type IS DISTINCT FROM 'billing_export_blocker'
      OR (task.metadata->>'source' IS NOT DISTINCT FROM 'billing_export_blocker'
        AND (task.metadata->>'exportRunItemId',task.metadata->>'exportRunId') IS DISTINCT FROM (item_key,run_id::text))
      OR (task.metadata->>'source' IS NOT DISTINCT FROM 'batch_2b_operations'
        AND (task.metadata->>'billingExportRunItemId',task.metadata->>'automationKey') IS DISTINCT FROM (item_key,automation_key))
      OR (coalesce(task.metadata->>'source','') NOT IN ('billing_export_blocker','batch_2b_operations'))
      OR (task.metadata ? 'billingExportRunItemId' AND task.metadata->>'billingExportRunItemId' IS DISTINCT FROM item_key)
      OR (task.metadata ? 'exportRunItemId' AND task.metadata->>'exportRunItemId' IS DISTINCT FROM item_key)
      OR (task.metadata ? 'automationKey' AND task.metadata->>'automationKey' IS DISTINCT FROM automation_key)
      OR (task.metadata ? 'exportRunId' AND task.metadata->>'exportRunId' IS DISTINCT FROM run_id::text)
      OR (task.metadata ? 'billingUnderlayId' AND task.metadata->>'billingUnderlayId' IS DISTINCT FROM item.billing_underlay_id::text)
      OR (task.metadata ? 'contractId' AND task.metadata->>'contractId' IS DISTINCT FROM item.contract_id::text) THEN
      RAISE EXCEPTION 'billing_export_blocker_task_scope_changed' USING ERRCODE='23514';
    END IF;
    IF task.status NOT IN ('open','in_progress','blocked') THEN
      RETURN jsonb_build_object('itemId',p_item_id,'outcome','held','taskId',task_id,
        'taskCreated',false,'linked',false,'reason','task_terminal');
    END IF;
    outcome:='reused';
  ELSE
    INSERT INTO public.customer_operation_tasks
      (company_id,customer_id,site_id,metering_point_id,task_type,status,priority,title,description,
       metadata,created_by,updated_by)
    VALUES (item.company_id,item.customer_id,item.site_id,item.metering_point_id,'billing_export_blocker','open','high',
      'Faktureringsrad blockerad','Faktureringsunderlaget behöver granskas innan den här raden kan exporteras.',
      jsonb_build_object('reasonCategory','billing_export_blocker','billingBlocked',true,'billingManualReview',true,
        'nextAction','Granska blockeraren i faktureringsunderlaget och kör om den berörda raden.',
        'source','billing_export_blocker','contractId',item.contract_id,'exportRunId',run_id,
        'exportRunItemId',item.id,'billingExportRunItemId',item.id,'billingUnderlayId',item.billing_underlay_id,
        'automationKey',automation_key),
      p_actor_user_id,p_actor_user_id)
    RETURNING id INTO task_id;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'billing_export_blocker_task_insert_missing' USING ERRCODE='23514';
    END IF;
    outcome:='created';
  END IF;
  IF item.blocker_case_id IS NULL THEN
    UPDATE public.billing_export_run_items SET blocker_case_id=task_id,updated_at=clock_timestamp()
    WHERE company_id=item.company_id AND id=item.id AND blocker_case_id IS NULL;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'billing_export_blocker_task_link_missing' USING ERRCODE='23514';
    END IF;
    linked:=true;
  END IF;
  RETURN jsonb_build_object('itemId',p_item_id,'outcome',outcome,'taskId',task_id,
    'taskCreated',outcome='created','linked',linked,'reason',null);
END
$function$;

-- Saknade slutvärden kan begäras för den tidigare kunden.
CREATE OR REPLACE FUNCTION public.gridex_create_grid_owner_data_request_v1(p_company_id uuid, p_request jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions', 'pg_catalog', 'pg_temp'
AS $function$
declare
  v_customer_id uuid := nullif(p_request->>'customer_id', '')::uuid;
  v_site_id uuid := nullif(p_request->>'site_id', '')::uuid;
  v_point_id uuid := nullif(p_request->>'metering_point_id', '')::uuid;
  v_grid_owner_id uuid := nullif(p_request->>'grid_owner_id', '')::uuid;
  v_operation_id uuid := nullif(p_request->>'operation_id', '')::uuid;
  v_scope text := coalesce(nullif(p_request->>'request_scope', ''), 'customer_masterdata');
  v_key text := nullif(p_request->>'automation_key', '');
  v_existing public.grid_owner_data_requests%rowtype;
  v_row public.grid_owner_data_requests%rowtype;
  v_payload jsonb;
  v_columns text;
begin
  if auth.role() <> 'service_role' then
    raise exception using errcode = '42501', message = 'grid_owner_data_request_service_role_required';
  end if;
  if p_company_id is null or v_customer_id is null then
    raise exception using errcode = '22023', message = 'grid_owner_data_request_payload_invalid';
  end if;

  perform 1 from public.customers
  where id = v_customer_id and company_id = p_company_id;
  if not found then
    raise exception using errcode = 'P0002', message = 'customer_not_found_for_tenant';
  end if;
  if v_site_id is not null then
    perform 1 from public.customer_sites
    where id = v_site_id and company_id = p_company_id and customer_id = v_customer_id;
    if not found then
      raise exception using errcode = 'P0002', message = 'site_not_found_for_customer';
    end if;
  end if;
  if v_point_id is not null then
    perform 1 from public.metering_points mp
    where mp.id = v_point_id
      and mp.company_id = p_company_id
      and (mp.customer_id = v_customer_id or mp.site_id = v_site_id
           or exists (select 1 from public.metering_point_handovers h where h.company_id = p_company_id
                       and h.metering_point_id = mp.id and h.previous_customer_id = v_customer_id)
           or mp.site_id in (select s.id from public.customer_sites s
                             where s.customer_id = v_customer_id and s.company_id = p_company_id));
    if not found then
      raise exception using errcode = 'P0002', message = 'metering_point_not_found_for_customer';
    end if;
  end if;

  -- Serialise concurrent creates of the same logical request.
  if v_key is not null or v_operation_id is not null then
    perform pg_advisory_xact_lock(hashtextextended(
      'grid_owner_data_request:' || p_company_id::text || ':' || coalesce(v_key, v_operation_id::text || ':' || v_scope), 0));
  end if;

  if v_key is not null then
    select * into v_existing
    from public.grid_owner_data_requests
    where company_id = p_company_id and automation_key = v_key and status in ('pending', 'sent')
    order by created_at desc
    limit 1;
    if found then
      return jsonb_build_object('request', to_jsonb(v_existing), 'existing', true);
    end if;
  end if;

  if v_operation_id is not null then
    select * into v_existing
    from public.grid_owner_data_requests
    where company_id = p_company_id
      and operation_id = v_operation_id
      and customer_id = v_customer_id
      and request_scope = v_scope
      and site_id is not distinct from v_site_id
      and metering_point_id is not distinct from v_point_id
      and grid_owner_id is not distinct from v_grid_owner_id
    order by created_at desc
    limit 1;
    if found then
      return jsonb_build_object('request', to_jsonb(v_existing), 'existing', true);
    end if;
  end if;

  v_payload := (p_request - array['id', 'company_id', 'status', 'created_at', 'updated_at'])
    || jsonb_build_object('company_id', p_company_id, 'status', 'pending', 'request_scope', v_scope);
  select string_agg(quote_ident(key), ', ' order by key) into v_columns
  from jsonb_object_keys(v_payload) as key
  where key in (
    select attname from pg_attribute
    where attrelid = 'public.grid_owner_data_requests'::regclass and attnum > 0 and not attisdropped
  );
  execute format(
    'insert into public.grid_owner_data_requests (%1$s) select %1$s from jsonb_populate_record(null::public.grid_owner_data_requests, $1) returning *',
    v_columns
  ) into v_row using v_payload;

  return jsonb_build_object('request', to_jsonb(v_row), 'existing', false);
end
$function$;
