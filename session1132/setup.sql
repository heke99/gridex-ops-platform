-- Only in the guarded, rolled-back synthetic transaction, before mock claims exist.
INSERT INTO public.companies(id,name,legal_name,slug,status,operating_environment,customer_number_prefix,
   contract_number_prefix,outbound_frozen,outbound_frozen_channels,outbound_freeze_reason)
 VALUES('11320000-0000-4000-8000-000000000002','Provbolag 1132','Provbolag 1132','provbolag-1132','active','test','WX','WY',true,
   ARRAY['ediel','manual_email','customer_email','invoice_export','webhook'],'Isolerat prov utan transport');
DO $isolation$
BEGIN
 IF (SELECT count(*) FROM public.companies)<>2 OR EXISTS (
   SELECT FROM public.companies WHERE (operating_environment='test' AND outbound_frozen
     AND NOT ediel_production_enabled AND NOT live_ediel_enabled) IS NOT TRUE)
   OR EXISTS(SELECT FROM gridex_first_z03.decisions) OR EXISTS(SELECT FROM gridex_first_z03.receipts)
   OR EXISTS(SELECT FROM gridex_first_z03.automation_choices)
   OR has_function_privilege('authenticated','gridex_first_z03.accept_version_v1(uuid,uuid,uuid,uuid,text,boolean)','EXECUTE')
   OR has_function_privilege('authenticated','gridex_first_z03.version_preview_v1(uuid,uuid,uuid,uuid)','EXECUTE')
 THEN RAISE EXCEPTION 'expected two frozen companies, no prior decisions and private helper functions'; END IF;
END$isolation$;
