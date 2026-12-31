\set ON_ERROR_STOP on
BEGIN READ ONLY;
DO $$
BEGIN
IF NOT (current_setting('listen_addresses')='' AND inet_server_addr() IS NULL AND inet_client_addr() IS NULL AND current_database()='snapshot1062' AND current_setting('data_directory')='/dev/shm/c1007-916a2jqg/data') THEN RAISE EXCEPTION 'wrong environment'; END IF;
END $$;
SET LOCAL ROLE service_role;
SELECT current_user,has_function_privilege('public.gridex_queue_company_email_v1(uuid,jsonb,jsonb,text)','execute') AS execute,has_schema_privilege('public','usage') AS usage;
SELECT t,has_table_privilege('public.'||t,'select') AS sel,has_table_privilege('public.'||t,'insert') AS ins,row_security_active(('public.'||t)::regclass) AS rls FROM unnest(array['companies','customers','customer_contracts','customer_sites','metering_points','communication_logs','tenant_email_outbox']) t;
ROLLBACK;
