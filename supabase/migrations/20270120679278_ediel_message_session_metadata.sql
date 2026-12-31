-- Only the message metadata needed by signed-in readers. Full message access
-- stays on the server. No writes, policy changes or changes to processing roles.
BEGIN;
SET LOCAL search_path = pg_catalog;
SET LOCAL lock_timeout = '2s';
SET LOCAL statement_timeout = '12s';

DO $metadata$
DECLARE
  target constant regclass := 'public.ediel_messages'::regclass;
  allowed constant text[] := ARRAY[
    'id','company_id','customer_id','site_id','metering_point_id','switch_request_id',
    'grid_owner_data_request_id','grid_owner_information_request_id','outbound_request_id',
    'communication_route_id','related_message_id','direction','message_family','message_code',
    'message_version','environment','process_type','test_flag','status',
    'sender_ediel_id','receiver_ediel_id','sender_sub_address','receiver_sub_address',
    'receiver_email','subject','file_name','external_reference','transaction_reference',
    'correlation_reference','interchange_reference','contrl_status','aperak_status',
    'ack_outcome','ack_due_at','created_at','updated_at','message_received_at',
    'message_sent_at','acknowledged_at','failed_at'
  ];
  column_list text;
BEGIN
  LOCK TABLE ONLY public.ediel_messages IN SHARE ROW EXCLUSIVE MODE NOWAIT;
  IF NOT EXISTS (
    SELECT FROM pg_class WHERE oid=target AND relkind='r' AND relrowsecurity
  ) OR NOT EXISTS (
    SELECT FROM pg_policy WHERE polrelid=target AND polcmd='r' AND NOT polpermissive
      AND polname='protected_customer_select_guard' AND 'authenticated'::regrole=ANY(polroles)
  ) OR NOT EXISTS (
    SELECT FROM pg_policy WHERE polrelid=target AND polcmd='r' AND NOT polpermissive
      AND polname='tenant_lifecycle_select_guard' AND 'authenticated'::regrole=ANY(polroles)
  ) OR NOT has_table_privilege('service_role',target,'SELECT')
    OR EXISTS (SELECT FROM pg_roles WHERE rolname IN ('authenticated','anon') AND (rolsuper OR rolbypassrls))
  THEN RAISE EXCEPTION 'ediel_message_reader_profile_changed' USING ERRCODE='55000';
  END IF;

  -- Never add a privilege that the caller did not already have.
  IF EXISTS (SELECT FROM unnest(allowed) c WHERE NOT has_column_privilege('authenticated',target,c,'SELECT'))
  THEN RAISE EXCEPTION 'ediel_message_metadata_unavailable' USING ERRCODE='55000'; END IF;

  REVOKE SELECT ON TABLE public.ediel_messages FROM PUBLIC, anon, authenticated;
  -- Explicit column grants, including any inherited through group roles,
  -- must not allow a second route to the original message.
  SELECT string_agg(quote_ident(c), ',') INTO column_list FROM unnest(allowed) c;
  EXECUTE format('GRANT SELECT (%s) ON TABLE public.ediel_messages TO authenticated',column_list);

  IF has_any_column_privilege('anon',target,'SELECT')
    OR has_table_privilege('authenticated',target,'SELECT')
    OR NOT has_table_privilege('service_role',target,'SELECT')
    OR EXISTS (
      SELECT FROM pg_attribute a WHERE a.attrelid=target AND a.attnum>0 AND NOT a.attisdropped
        AND has_column_privilege('authenticated',target,a.attnum,'SELECT')
            IS DISTINCT FROM (a.attname::text=ANY(allowed))
    )
  THEN RAISE EXCEPTION 'ediel_message_read_scope_unconfirmed' USING ERRCODE='55000';
  END IF;
END
$metadata$;
COMMIT;
