-- C01/C05 (R44.3 rad 97 och 101) gäller varje elanvändare och även uppsägning.
-- Källor, lästa 2026-12-22 från data.riksdagen.se:
--   Ellag (1997:857) 9 kap. 23 c §, i kraft till och med 2026-12-31: "En elleverantör får
--   inte säga upp ett leveransavtal eller begära att överföringen av el till en elanvändare
--   ska avbrytas, om den omständighet som leverantören vill lägga till grund för åtgärden är
--   föremål för 1. ett sådant klagomål som avses i 19 § och klagomålet inte har besvarats av
--   elleverantören, eller 2. tvistlösning utanför domstol." Undantag: otillbörligt syfte.
--   Elmarknadslagen (2026:1281) 12 kap. 25 §, från 2027-01-01: samma med "transporten av el"
--   och klagomål enligt 18 §. 19 § respektive 18 § gäller elanvändare i allmänhet; de
--   konsumentspecifika reglerna finns i 11 kap. (1997) och 16 kap. (2026).
--
-- 1. Prövningen gäller också företagskunder. Kommunkoden hör till socialnämndsreglerna för
--    konsumenter och krävs därför inte längre av databasen; Z08H-spärren kräver den
--    fortfarande för konsumenter.
-- 2. Leverantörens uppsägning (gridex_record_supplier_termination_withdrawal_v2 i
--    20261223800100) kräver den
--    omständighet uppsägningen grundas på och en prövning av just den omständigheten, gjord
--    på uppsägningsdagen för samma kund, avtal och mätpunkt, registrerad av en användare och
--    med beslutet 'proceed'. Ett obesvarat klagomål eller en pågående tvistlösning om
--    omständigheten spärrar, om inte otillbörligt syfte är fastställt för just det hindret.
--    Regeln (C01/C05) följer uppsägningens svenska kalenderdag. v1 stängs för service_role.
-- Framåtmigrering: tidigare migreringar ändras inte.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

ALTER TABLE public.customer_disconnection_reviews ALTER COLUMN municipality_code DROP NOT NULL;

-- Hindren enligt 9 kap. 23 c § / 12 kap. 25 § för en åtgärd på p_action_on som grundas på
-- omständigheten p_matter. Tom array: en aktuell prövning tillåter åtgärden.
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
  -- ändrats eller fått en händelse efter prövningen, kräver en ny prövning.
  IF EXISTS (SELECT 1 FROM public.invoice_export_items i
      WHERE i.company_id = p_company_id AND i.customer_id = p_customer_id
        AND (i.customer_contract_id IS NULL OR i.customer_contract_id = p_contract_id) AND i.updated_at > r.created_at
        AND (i.provider_status IN ('partially_paid', 'paid', 'credited', 'cancelled', 'disputed')
          OR i.status IN ('cancelled', 'credited', 'disputed')))
    OR EXISTS (SELECT 1 FROM public.customer_invoices i
      WHERE i.company_id = p_company_id AND i.customer_id = p_customer_id
        AND coalesce(i.customer_contract_id, i.contract_id, p_contract_id) = p_contract_id AND i.updated_at > r.created_at
        AND i.status IN ('paid', 'cancelled', 'credited')) THEN
    v_gaps := v_gaps || 'betalningsstatus_andrad_efter_provning'::text;
  END IF;
  IF EXISTS (SELECT 1 FROM public.customer_cases c WHERE c.company_id = p_company_id AND c.customer_id = p_customer_id
        AND (c.created_at > r.created_at OR c.updated_at > r.created_at))
    OR EXISTS (SELECT 1 FROM public.customer_case_events e WHERE e.company_id = p_company_id AND e.customer_id = p_customer_id
        AND e.created_at > r.created_at)
    OR EXISTS (SELECT 1 FROM public.audit_logs a JOIN public.customer_cases c
          ON c.company_id = p_company_id AND c.customer_id = p_customer_id AND a.entity_id = c.id::text
        WHERE a.company_id = p_company_id AND a.entity_type = 'customer_cases' AND a.created_at > r.created_at) THEN
    v_gaps := v_gaps || 'kundarende_efter_provning'::text;
  END IF;
  IF r.complaint = 'unanswered' AND NOT r.complaint_abuse_established THEN v_gaps := v_gaps || (v_rule || '_klagomal_obesvarat'); END IF;
  IF r.resolution = 'pending' AND NOT r.resolution_abuse_established THEN v_gaps := v_gaps || (v_rule || '_tvistlosning_pagar'); END IF;
  IF cardinality(v_gaps) = 0 AND r.decision IS DISTINCT FROM 'proceed' THEN v_gaps := ARRAY['manuellt_beslut_saknas']; END IF;
  RETURN v_gaps;
END;
$body$;
REVOKE ALL ON FUNCTION public.gridex_complaint_block_gaps_v1(uuid, uuid, uuid, uuid, date, text) FROM PUBLIC, anon, authenticated, service_role;

RESET statement_timeout;
RESET lock_timeout;
