-- G2-Z09B-MANADSSTART (rättningsplanen steg 11) följer samma undantag som
-- månadsspärren fick i steg 3 (20261208710000, ägarbeslut; G2-BRP-ANSVAR och
-- C2-Z09B): återställning efter registrerat bortfall inom fristen och Z09B efter
-- sen mottagen Z04 med leveransens startdatum. Appens månadsstartskontroll
-- (lib/ediel/flows/prodatBrpChange.ts) läser undantaget här i stället för att
-- räkna det själv. Funktionen läser bara händelsen i det angivna bolaget och
-- anropar den befintliga gridex_brp_changes.notice_exemption_v1 oförändrad.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

CREATE FUNCTION public.ediel_brp_change_notice_exemption_v1(p_company_id uuid, p_event_id uuid)
RETURNS text LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  e gridex_brp_changes.events%ROWTYPE;
BEGIN
  IF p_company_id IS NULL OR p_event_id IS NULL THEN
    RAISE EXCEPTION 'brp_change_notice_exemption_invalid_input' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO e FROM gridex_brp_changes.events WHERE id = p_event_id AND company_id = p_company_id;
  IF NOT FOUND THEN RETURN NULL; END IF;
  RETURN gridex_brp_changes.notice_exemption_v1(e.company_id, e.environment, e.metering_point_id,
    e.supply_period_id, e.supply_source_message_id, e.effective_at, now());
END $$;
REVOKE ALL ON FUNCTION public.ediel_brp_change_notice_exemption_v1(uuid,uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ediel_brp_change_notice_exemption_v1(uuid,uuid) TO service_role;
