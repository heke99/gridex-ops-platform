DO $$BEGIN
 IF current_setting('data_directory')<>'/dev/shm/c1007-7dlhjrq4/data' OR current_database()<>'snapshot1062' OR current_setting('listen_addresses')<>'' OR inet_server_addr() IS NOT NULL OR (SELECT count(*) FROM public.customers)<>1 OR NOT EXISTS(SELECT FROM public.customers WHERE source='seed1061') OR EXISTS(SELECT FROM public.companies WHERE operating_environment='production' OR live_ediel_enabled OR NOT outbound_frozen)
 OR EXISTS(SELECT FROM public.ediel_outbox) OR EXISTS(SELECT FROM public.tenant_email_outbox) OR EXISTS(SELECT FROM gridex_first_mail.decisions)
 THEN RAISE EXCEPTION 'wrong local cluster'; END IF;
END$$;
