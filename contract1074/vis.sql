\set ON_ERROR_STOP on
BEGIN READ ONLY;
DO $$
BEGIN
IF NOT (current_setting('listen_addresses')='' AND inet_server_addr() IS NULL AND inet_client_addr() IS NULL AND current_database()='snapshot1062' AND current_setting('data_directory')='/dev/shm/c1007-916a2jqg/data') THEN RAISE EXCEPTION 'wrong environment'; END IF;
END $$;
SET LOCAL request.jwt.claims='{"role":"service_role"}';
SET LOCAL search_path=pg_catalog;
SELECT 'fixture',EXISTS(SELECT FROM public.companies WHERE id='10610000-0000-4000-8000-000000000001') AS company,EXISTS(SELECT FROM public.customers WHERE id='10610000-0000-4000-8000-000000000002' AND company_id='10610000-0000-4000-8000-000000000001') AS customer;
SET LOCAL ROLE service_role;
SELECT has_schema_privilege(current_user,'auth','USAGE'),current_user,rolbypassrls,rolsuper FROM pg_roles WHERE rolname=current_user;
SELECT 'service',EXISTS(SELECT FROM public.companies WHERE id='10610000-0000-4000-8000-000000000001') AS company,EXISTS(SELECT FROM public.customers WHERE id='10610000-0000-4000-8000-000000000002' AND company_id='10610000-0000-4000-8000-000000000001') AS customer;
ROLLBACK;
