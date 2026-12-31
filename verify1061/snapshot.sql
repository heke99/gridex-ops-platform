BEGIN READ ONLY;
SELECT current_setting('server_version_num'),current_setting('listen_addresses')='',inet_server_addr() is null, current_setting('statement_timeout'), (select count(*) from public.customer_contracts), (select count(*) from public.customers), (select count(*) from public.tenant_email_outbox), (select count(*) from public.ediel_outbox);
SELECT 'ACL',p.proname,has_function_privilege('service_role',p.oid,'execute'),has_function_privilege('authenticated',p.oid,'execute'),has_function_privilege('anon',p.oid,'execute')
FROM pg_proc p WHERE pronamespace='public'::regnamespace and proname in ('gridex_create_internal_customer_contract_v1','gridex_finalize_customer_contract_signature_v4','gridex_finalize_signature_before_new_business_v1','gridex_finalize_customer_contract_signature_v1','gridex_record_early_start_v1','gridex_get_customer_contract_signature_receipt_v1') ORDER BY 2;
ROLLBACK;
