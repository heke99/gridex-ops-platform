-- C01/C05 för leverantörens uppsägning (källa och ordalydelse i 20261223800000 och
-- lib/customer-legal/complaintBlock.ts). Uppsägningen kräver den omständighet den grundas
-- på och en aktuell prövning av just den omständigheten (gridex_complaint_block_gaps_v1).
-- Framåtmigrering; v1 i 20261221200000 ändras inte men stängs för service_role.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

-- Leverantörens uppsägning med omständighet och spärr. En redan registrerad uppsägning för
-- avtalet besvaras som tidigare av v1 (samma tid ger befintlig händelse, annan tid avvisas).
CREATE OR REPLACE FUNCTION public.gridex_record_supplier_termination_withdrawal_v2(
  p_company_id uuid, p_customer_contract_id uuid, p_customer_id uuid,
  p_terminated_at timestamptz, p_registered_at timestamptz,
  p_due_at timestamptz, p_rule_id text, p_edition_hash text, p_period_from date, p_period_mode text,
  p_supply_end_on date, p_note text, p_ground text, p_actor_user_id uuid
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $body$
DECLARE
  v_contract record;
  v_day date;
  v_gaps text[];
  v_review uuid;
  v_result jsonb;
  v_event uuid;
BEGIN
  IF p_company_id IS NULL THEN
    RAISE EXCEPTION 'supplier_termination_company_required' USING ERRCODE = '22023';
  END IF;
  IF p_ground IS NULL OR p_ground <> btrim(p_ground) OR length(p_ground) NOT BETWEEN 1 AND 64 THEN
    RAISE EXCEPTION 'supplier_termination_ground_required' USING ERRCODE = '22023';
  END IF;
  IF p_terminated_at IS NULL OR NOT isfinite(p_terminated_at) THEN
    RAISE EXCEPTION 'supplier_termination_invalid_input' USING ERRCODE = '22023';
  END IF;
  SELECT c.id, c.customer_id, c.metering_point_id INTO v_contract FROM public.customer_contracts c
   WHERE c.company_id = p_company_id AND c.id = p_customer_contract_id AND c.customer_id = p_customer_id
   FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'supplier_termination_contract_not_in_company' USING ERRCODE = '42501';
  END IF;
  IF EXISTS (SELECT 1 FROM public.customer_contract_events e WHERE e.company_id = p_company_id
      AND e.customer_contract_id = v_contract.id AND e.event_type = 'supplier_termination_withdrawal') THEN
    RETURN public.gridex_record_supplier_termination_withdrawal_v1(p_company_id, p_customer_contract_id, p_customer_id,
      p_terminated_at, p_registered_at, p_due_at, p_rule_id, p_edition_hash, p_period_from, p_period_mode,
      p_supply_end_on, p_note, p_actor_user_id);
  END IF;
  v_day := (p_terminated_at AT TIME ZONE 'Europe/Stockholm')::date;
  IF v_contract.metering_point_id IS NOT NULL THEN
    v_gaps := public.gridex_complaint_block_gaps_v1(p_company_id, v_contract.customer_id, v_contract.id,
      v_contract.metering_point_id, v_day, p_ground);
    IF cardinality(v_gaps) > 0 THEN
      RAISE EXCEPTION 'supplier_termination_blocked:%', array_to_string(v_gaps, ',') USING ERRCODE = '23514';
    END IF;
    SELECT r.id INTO v_review FROM public.customer_disconnection_reviews r
     WHERE r.company_id = p_company_id AND r.customer_id = v_contract.customer_id AND r.contract_id = v_contract.id
       AND r.metering_point_id = v_contract.metering_point_id AND r.superseded_at IS NULL;
  END IF;
  -- v1 prövar uttagsavtal, mätpunkt, tider och frist och skriver händelse och uppgift.
  v_result := public.gridex_record_supplier_termination_withdrawal_v1(p_company_id, p_customer_contract_id, p_customer_id,
    p_terminated_at, p_registered_at, p_due_at, p_rule_id, p_edition_hash, p_period_from, p_period_mode,
    p_supply_end_on, p_note, p_actor_user_id);
  v_event := (v_result->'event'->>'id')::uuid;
  UPDATE public.customer_contract_events e
     SET metadata = e.metadata || jsonb_build_object('ground', p_ground, 'complaintReviewId', v_review,
       'complaintRule', CASE WHEN v_day < DATE '2027-01-01' THEN 'C01' ELSE 'C05' END)
   WHERE e.company_id = p_company_id AND e.id = v_event;
  RETURN jsonb_set(v_result, '{event,metadata}', coalesce(v_result->'event'->'metadata', '{}'::jsonb)
    || jsonb_build_object('ground', p_ground, 'complaintReviewId', v_review,
      'complaintRule', CASE WHEN v_day < DATE '2027-01-01' THEN 'C01' ELSE 'C05' END));
END;
$body$;
REVOKE ALL ON FUNCTION public.gridex_record_supplier_termination_withdrawal_v2(uuid,uuid,uuid,timestamptz,timestamptz,timestamptz,text,text,date,text,date,text,text,uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_record_supplier_termination_withdrawal_v2(uuid,uuid,uuid,timestamptz,timestamptz,timestamptz,text,text,date,text,date,text,text,uuid) TO service_role;
-- Uppsägning utan omständighet och spärr är inte längre en väg för applikationen.
REVOKE EXECUTE ON FUNCTION public.gridex_record_supplier_termination_withdrawal_v1(uuid,uuid,uuid,timestamptz,timestamptz,timestamptz,text,text,date,text,date,text,uuid) FROM service_role;

RESET statement_timeout;
RESET lock_timeout;

-- Händelsen är beviset på att uppsägningen är prövad: funktionen ovan och vakten i 20261223810000 litar på
-- den. Den skapas och ändras därför bara av registreringen, aldrig med en användares egen session.
DROP POLICY IF EXISTS supplier_termination_insert_guard ON public.customer_contract_events;
CREATE POLICY supplier_termination_insert_guard ON public.customer_contract_events AS RESTRICTIVE FOR INSERT TO authenticated
  WITH CHECK (event_type <> 'supplier_termination_withdrawal');
DROP POLICY IF EXISTS supplier_termination_update_guard ON public.customer_contract_events;
CREATE POLICY supplier_termination_update_guard ON public.customer_contract_events AS RESTRICTIVE FOR UPDATE TO authenticated
  USING (event_type <> 'supplier_termination_withdrawal') WITH CHECK (event_type <> 'supplier_termination_withdrawal');
