-- Rättade mätvärden (20261223820000) för krediterade och omfakturerade underlag.
-- 1. "Fakturan är krediterad" kräver att fakturan är helt krediterad när den finns i systemet. Annars skulle månaden
--    beräknas och faktureras på nytt medan hela eller en del av den gamla fakturan står kvar. Finns fakturan bara hos
--    fakturapartnern gäller kreditfakturans nummer, som förut.
-- 2. En omfakturering avgörs med samma beslut som andra fakturerade underlag.
-- 3. En omfakturering som inte är fakturerad räknas om på sitt eget underlag. Månadens körning rör den inte, så den nya
--    uppgiften väntar och uppgiften till personalen säger vad som ska göras. gridex_rebill_underlays_v1 stänger den.
-- Funktionerna ändras där de skiljer sig. Allt annat i dem är oförändrat.
BEGIN;
SET LOCAL lock_timeout = '10s';
SET LOCAL check_function_bodies = on;

DO $patch$
DECLARE
  edit text[];
  definition text;
BEGIN
  FOREACH edit SLICE 1 IN ARRAY ARRAY[
    ['public.gridex_decide_billing_underlay_correction_v1(uuid,uuid,uuid,text,text,text)',
     '  OR NOT gridex_billing_source.is_live_underlay_v1(u)',
     '  OR NOT (gridex_billing_source.is_live_underlay_v1(u) OR (coalesce(u.payload ? ''rebill_of'',false) AND u.status IN (''pending'',''received'',''validated'',''exported'')))
  -- Ett omfakturerat underlag är redan ersatt. Rättelsen gäller omfaktureringen.
  OR gridex_billing_source.is_rebilled_underlay_v1(p_company_id,u.id)'],
    ['public.gridex_decide_billing_underlay_correction_v1(uuid,uuid,uuid,text,text,text)',
     ' v_at:=clock_timestamp();',
     ' IF p_decision=''credited'' AND EXISTS(SELECT FROM public.customer_invoices i WHERE i.company_id=p_company_id AND i.status IS DISTINCT FROM ''cancelled''
   AND (i.billing_underlay_id=u.id OR i.id IN (SELECT s.invoice_id FROM gridex_invoice_groups.sources s WHERE (s.company_id,s.billing_underlay_id)=(p_company_id,u.id))))
  AND NOT gridex_billing_source.underlay_is_fully_credited_v1(p_company_id,u.id) THEN
  RAISE EXCEPTION ''billing_correction_full_credit_required'' USING ERRCODE=''55000''; END IF;
 v_at:=clock_timestamp();'],
    ['public.gridex_decide_billing_underlay_correction_v1(uuid,uuid,uuid,text,text,text)',
     ' RETURN v_decision||jsonb_build_object(''taskId'',t.id,''replayed'',false);',
     ' RETURN v_decision||jsonb_build_object(''taskId'',t.id,''replayed'',false,''rebill'',coalesce(u.payload ? ''rebill_of'',false));'],
    ['gridex_billing_source.settle_source_underlay_v1(uuid,uuid,text,text,uuid)',
     '   ELSIF hold IS NOT NULL THEN',
     '   ELSIF coalesce(l.payload ? ''rebill_of'',false) AND coalesce(hold,''locked'')=''locked'' THEN
    wait:=coalesce(wait,''rebill'');review:=review||l.id;reasons:=reasons||''rebill_recalculate''::text;
   ELSIF hold IS NOT NULL THEN'],
    ['gridex_billing_source.settle_source_underlay_v1(uuid,uuid,text,text,uuid)',
     '  ELSE ''Mätpunkten har redan ett underlag för andra eller fler dagar.',
     '  WHEN wait=''rebill'' THEN ''Perioden faktureras om på ett eget underlag. Uppgiften räknas med när det underlaget räknas om.''
  ELSE ''Mätpunkten har redan ett underlag för andra eller fler dagar.'],
    ['gridex_billing_source.open_correction_task_v1(public.billing_underlays,public.billing_underlays,text)',
     '  WHEN ''partial'' THEN',
     '  WHEN ''rebill_recalculate'' THEN ''Underlaget är en omfakturering som inte är fakturerad än. Öppna underlaget och välj Räkna om underlaget, så byggs fakturan på de nya mätvärdena. Uppgiften stängs när underlaget är omräknat.''
  WHEN ''partial'' THEN']
  ] LOOP
    definition := pg_get_functiondef(edit[1]::regprocedure);
    IF length(definition) - length(replace(definition, edit[2], '')) <> length(edit[2]) THEN
      RAISE EXCEPTION 'correction_decision_anchor_missing: %', edit[1] USING ERRCODE = '55000';
    END IF;
    EXECUTE replace(definition, edit[2], edit[3]);
  END LOOP;
END
$patch$;
COMMIT;
