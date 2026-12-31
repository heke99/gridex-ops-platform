DO $$BEGIN
 IF current_setting('data_directory')<>'/dev/shm/c1007-916a2jqg/data' OR current_setting('listen_addresses')<>'' OR inet_server_addr() IS NOT NULL OR (SELECT count(*) FROM public.customers)<>1 OR NOT EXISTS(SELECT FROM public.customers WHERE source='seed1061') OR EXISTS(SELECT FROM public.companies WHERE operating_environment='production' OR live_ediel_enabled OR NOT outbound_frozen)
 THEN RAISE EXCEPTION 'wrong local cluster'; END IF;
END$$;
SELECT pg_size_pretty(pg_database_size('postgres'));
CREATE DATABASE snapshot1062 TEMPLATE postgres;
SELECT pg_size_pretty(pg_database_size('snapshot1062'));
