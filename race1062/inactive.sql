-- Only together with seed1061 in the disposable cluster owned by verify1061.
DO $inactive$
BEGIN
 IF current_setting('server_version_num')::integer/10000 <> 17 OR inet_server_addr() IS NOT NULL
    OR current_setting('listen_addresses')<>'' OR current_setting('session_replication_role')<>'origin'
    OR current_setting('data_directory') !~ '^/dev/shm/c1007-[a-zA-Z0-9_]{8}/data$'
    OR NOT EXISTS(SELECT FROM public.companies WHERE id='10610000-0000-4000-8000-000000000001'
      AND operating_environment='test' AND NOT live_ediel_enabled AND NOT ediel_production_enabled AND outbound_frozen)
    OR NOT EXISTS(SELECT FROM public.customers WHERE id='10610000-0000-4000-8000-000000000002'
      AND source='seed1061' AND company_id='10610000-0000-4000-8000-000000000001')
 THEN RAISE EXCEPTION 'inactive_requires_seed1061'; END IF;
 INSERT INTO public.customer_addresses(id,company_id,customer_id,type,street_1,postal_code,city,country,is_active)
 VALUES('10620000-0000-4000-8000-000000000009','10610000-0000-4000-8000-000000000001',
   '10610000-0000-4000-8000-000000000002','registered','Provvägen 2','11111','Provstad','SE',false);
END $inactive$;
