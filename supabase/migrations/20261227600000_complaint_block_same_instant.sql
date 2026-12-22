-- C01/C05: en fordran eller ett kundärende som ändras i samma ögonblick som prövningen sparas ska
-- kräva en ny prövning. Funktionen jämförde med "senare än" (>), så en ändring med exakt samma
-- tidpunkt som prövningen missades. Nu gäller "samma tid eller senare" (>=), samma sak som i
-- lib/customer-legal/disconnectionReview.ts. Att spara en prövning skriver inte själv i de
-- jämförda tabellerna, så en prövning spärrar aldrig sig själv.
-- Framåtmigrering: enda ändringen mot 20261223800000 är jämförelsen. Rättigheter ändras inte.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

CREATE OR REPLACE FUNCTION public.gridex_complaint_block_gaps_v1(
  p_company_id uuid, p_customer_id uuid, p_contract_id uuid, p_metering_point_id uuid, p_action_on date, p_matter text
) RETURNS text[] LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $body$
DECLARE
  v_rule constant text := CASE WHEN p_action_on < DATE '2027-01-01' THEN 'C01' ELSE 'C05' END;
  v_count integer;
  r public.customer_disconnection_reviews%ROWTYPE;
  v_gaps text[] := '{}';
BEGIN
  IF p_company_id IS NULL OR p_customer_id IS NULL OR p_contract_id IS NULL OR p_metering_point_id IS NULL OR p_action_on IS NULL THEN
    RETURN ARRAY[v_rule || '_provning_saknas'];
  END IF;
  SELECT count(*) INTO v_count FROM public.customer_disconnection_reviews x
   WHERE x.company_id = p_company_id AND x.customer_id = p_customer_id AND x.contract_id = p_contract_id
     AND x.metering_point_id = p_metering_point_id AND x.superseded_at IS NULL;
  IF v_count = 0 THEN RETURN ARRAY[v_rule || '_provning_saknas']; END IF;
  IF v_count > 1 THEN RETURN ARRAY['flera_oppna_avbrottsprovningar']; END IF;
  SELECT * INTO r FROM public.customer_disconnection_reviews x
   WHERE x.company_id = p_company_id AND x.customer_id = p_customer_id AND x.contract_id = p_contract_id
     AND x.metering_point_id = p_metering_point_id AND x.superseded_at IS NULL;
  IF r.action_on IS DISTINCT FROM p_action_on OR r.action_rule IS DISTINCT FROM v_rule THEN
    RETURN ARRAY[v_rule || '_provning_avser_annan_atgardsdag'];
  END IF;
  IF r.assessed_on IS DISTINCT FROM p_action_on THEN RETURN ARRAY[v_rule || '_provning_inaktuell']; END IF;
  IF r.applicable_law_reviewed IS NOT TRUE OR btrim(coalesce(r.source, '')) = '' OR r.created_by IS NULL THEN
    RETURN ARRAY[v_rule || '_provning_ofullstandig'];
  END IF;
  IF r.matter IS DISTINCT FROM p_matter THEN RETURN ARRAY[v_rule || '_provning_avser_annan_omstandighet']; END IF;
  -- Samma efterhandskontroll som Z08H (lib/customer-legal/disconnectionReview.ts): en status som
  -- ändrar fordran för avtalet eller utan avtal, eller ett kundärende för kunden som skapats,
  -- ändrats eller fått en händelse efter prövningen, kräver en ny prövning. Samma tidpunkt som
  -- prövningen räknas som efter: ordningen är då okänd, och en ny prövning släpper spärren.
  IF EXISTS (SELECT 1 FROM public.invoice_export_items i
      WHERE i.company_id = p_company_id AND i.customer_id = p_customer_id
        AND (i.customer_contract_id IS NULL OR i.customer_contract_id = p_contract_id) AND i.updated_at >= r.created_at
        AND (i.provider_status IN ('partially_paid', 'paid', 'credited', 'cancelled', 'disputed')
          OR i.status IN ('cancelled', 'credited', 'disputed')))
    OR EXISTS (SELECT 1 FROM public.customer_invoices i
      WHERE i.company_id = p_company_id AND i.customer_id = p_customer_id
        AND coalesce(i.customer_contract_id, i.contract_id, p_contract_id) = p_contract_id AND i.updated_at >= r.created_at
        AND i.status IN ('paid', 'cancelled', 'credited')) THEN
    v_gaps := v_gaps || 'betalningsstatus_andrad_efter_provning'::text;
  END IF;
  IF EXISTS (SELECT 1 FROM public.customer_cases c WHERE c.company_id = p_company_id AND c.customer_id = p_customer_id
        AND (c.created_at >= r.created_at OR c.updated_at >= r.created_at))
    OR EXISTS (SELECT 1 FROM public.customer_case_events e WHERE e.company_id = p_company_id AND e.customer_id = p_customer_id
        AND e.created_at >= r.created_at)
    OR EXISTS (SELECT 1 FROM public.audit_logs a JOIN public.customer_cases c
          ON c.company_id = p_company_id AND c.customer_id = p_customer_id AND a.entity_id = c.id::text
        WHERE a.company_id = p_company_id AND a.entity_type = 'customer_cases' AND a.created_at >= r.created_at) THEN
    v_gaps := v_gaps || 'kundarende_efter_provning'::text;
  END IF;
  IF r.complaint = 'unanswered' AND NOT r.complaint_abuse_established THEN v_gaps := v_gaps || (v_rule || '_klagomal_obesvarat'); END IF;
  IF r.resolution = 'pending' AND NOT r.resolution_abuse_established THEN v_gaps := v_gaps || (v_rule || '_tvistlosning_pagar'); END IF;
  IF cardinality(v_gaps) = 0 AND r.decision IS DISTINCT FROM 'proceed' THEN v_gaps := ARRAY['manuellt_beslut_saknas']; END IF;
  RETURN v_gaps;
END;
$body$;

RESET statement_timeout;
RESET lock_timeout;
