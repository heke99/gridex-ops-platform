-- Ångerns omfattning (beslut 2026-12-31). Ett giltigt val som hör till kunden gäller bara den platsen, mätpunkten eller det avtalet,
-- även när ärendet pekar på en annan plats. Saknat, ogiltigt eller främmande id är inget val: då gäller ångern hela kunden.
-- Samma regel som lib/operations/withdrawalScope.ts.
BEGIN;
SET LOCAL lock_timeout = '5s';

DO $guard$
DECLARE wrong text;
BEGIN
  SELECT string_agg(e.target,', ') INTO wrong FROM (VALUES
    ('gridex_case_confirmation.withdrawal_at_place_v1(public.customer_cases,uuid,uuid,uuid)','f17266906c96e8ec6d19f4847408418b302309abb4bdd79e2eb115d804551695'),
    ('gridex_case_confirmation.withdrawal_covers_agreement_v1(public.customer_cases,uuid)','354eb8a347953137fdf4de450bb0f0436b0e3aef3e3252e41033faf648f14a87'),
    ('gridex_case_confirmation.withdrawal_covers_switch_v1(public.customer_cases,public.supplier_switch_requests)','8a487cc5aeeec66a53c033d37cde64e9305a78ae4aff49234b2773c5b870c20f')
  ) e(target,sum) WHERE NOT EXISTS (SELECT FROM pg_proc p WHERE p.oid=to_regprocedure(e.target)
    AND encode(sha256(convert_to(replace(p.prosrc,E'\r',''),'UTF8')),'hex')=e.sum);
  IF wrong IS NOT NULL THEN RAISE EXCEPTION 'withdrawal_scope_predecessor_changed' USING DETAIL=wrong; END IF;
END
$guard$;

-- Det valda objektet när det finns i bolaget och hör till ärendets kund, annars null. Ett hopslaget kort räknas till huvudkortet.
CREATE FUNCTION gridex_case_confirmation.withdrawal_place_v1(w public.customer_cases,p_type text)
RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $fn$
  SELECT o.id FROM (SELECT CASE WHEN pg_input_is_valid(btrim((w).metadata->>'scopeId'),'uuid') THEN btrim((w).metadata->>'scopeId')::uuid END AS id) x
  JOIN LATERAL (
    SELECT s.id,s.customer_id FROM public.customer_sites s WHERE p_type='site' AND s.company_id=(w).company_id AND s.id=x.id
    UNION ALL SELECT m.id,m.customer_id FROM public.metering_points m WHERE p_type='metering_point' AND m.company_id=(w).company_id AND m.id=x.id
    UNION ALL SELECT k.id,k.customer_id FROM public.customer_contracts k WHERE p_type='contract' AND k.company_id=(w).company_id AND k.id=x.id) o ON true
  WHERE (w).metadata->>'scopeType'=p_type AND (w).customer_id=ANY(gridex_case_confirmation.customer_cards_v1((w).company_id,o.customer_id))
$fn$;

-- Gäller ett ärende utan avtal den här platsen?
CREATE OR REPLACE FUNCTION gridex_case_confirmation.withdrawal_at_place_v1(w public.customer_cases,p_site uuid,p_site_other uuid,p_meter uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $fn$
  SELECT CASE WHEN k.place IS NOT NULL THEN coalesce(k.place IN (p_site,p_site_other),false)
      OR EXISTS (SELECT FROM public.metering_points m WHERE m.company_id=(w).company_id AND m.id=p_meter
        AND k.place IN (m.site_id,m.customer_site_id))
    WHEN k.point IS NOT NULL THEN coalesce(k.point=p_meter,false)
      OR (p_meter IS NULL AND EXISTS (SELECT FROM public.metering_points m WHERE m.company_id=(w).company_id AND m.id=k.point
        AND (m.site_id IN (p_site,p_site_other) OR m.customer_site_id IN (p_site,p_site_other))))
    ELSE true END
  FROM (SELECT gridex_case_confirmation.withdrawal_place_v1(w,'site') AS place,gridex_case_confirmation.withdrawal_place_v1(w,'metering_point') AS point) k
$fn$;

CREATE OR REPLACE FUNCTION gridex_case_confirmation.withdrawal_covers_agreement_v1(w public.customer_cases,p_agreement uuid)
RETURNS boolean LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $fn$
  SELECT CASE WHEN c.agreement IS NOT NULL THEN c.agreement=p_agreement
    ELSE EXISTS (SELECT FROM public.customer_contracts k WHERE k.company_id=(w).company_id AND k.id=p_agreement
      AND k.created_at<=gridex_case_confirmation.withdrawal_since_v1(w)
      AND (w).customer_id=ANY(gridex_case_confirmation.customer_cards_v1(k.company_id,k.customer_id))
      AND gridex_case_confirmation.withdrawal_at_place_v1(w,k.site_id,k.customer_site_id,k.metering_point_id)) END
  FROM (SELECT coalesce((w).customer_contract_id,gridex_case_confirmation.withdrawal_place_v1(w,'contract')) AS agreement) c
$fn$;

DO $patch$
DECLARE
  definition text:=replace(pg_get_functiondef('gridex_case_confirmation.withdrawal_covers_switch_v1(public.customer_cases,public.supplier_switch_requests)'::regprocedure),E'\r','');
  first_line constant text:=E'  IF w.company_id IS DISTINCT FROM s.company_id THEN RETURN false; END IF;\n';
BEGIN
  IF (length(definition)-length(replace(definition,first_line,'')))/length(first_line)<>1 THEN
    RAISE EXCEPTION 'withdrawal_scope_predecessor_changed';
  END IF;
  EXECUTE replace(definition,first_line,first_line||E'  w.customer_contract_id:=coalesce(w.customer_contract_id,gridex_case_confirmation.withdrawal_place_v1(w,''contract''));\n');
END
$patch$;

REVOKE ALL ON FUNCTION gridex_case_confirmation.withdrawal_place_v1(public.customer_cases,text) FROM PUBLIC,anon,authenticated,service_role;
COMMIT;
