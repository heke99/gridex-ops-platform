-- Keep the existing application readable during rollout. It lists platform notices and
-- counts cases under the caller's current RLS. Raw source material stays on the server.
BEGIN;
SET LOCAL lock_timeout = '2s';
SET LOCAL statement_timeout = '12s';
SET LOCAL search_path = pg_catalog;
LOCK TABLE public.ediel_unresolved_items, public.ediel_unresolved_messages IN ACCESS SHARE MODE NOWAIT;

DO $check$
DECLARE
  items constant regclass := 'public.ediel_unresolved_items'::regclass;
  messages constant regclass := 'public.ediel_unresolved_messages'::regclass;
  permitted constant text[] := ARRAY[
    'id','company_id','status','environment','issue_type','reason','message_code',
    'inbound_email_message_id','source_message_id','ediel_message_id',
    'created_at','updated_at','extracted_identifiers'
  ];
BEGIN
  IF current_setting('session_replication_role') <> 'origin'
    OR NOT EXISTS (SELECT FROM pg_class WHERE oid=items AND relkind='r' AND relrowsecurity
        AND relowner='postgres'::regrole AND NOT relispartition)
    OR EXISTS (SELECT FROM pg_inherits WHERE inhparent=items OR inhrelid=items)
    OR EXISTS (SELECT FROM pg_roles WHERE rolname IN ('anon','authenticated') AND
        (rolsuper OR rolbypassrls OR rolcreaterole OR pg_has_role(oid,'service_role','MEMBER')
         OR pg_has_role(oid,'postgres','MEMBER') OR pg_has_role(oid,'pg_read_all_data','MEMBER')))
    OR NOT EXISTS (SELECT FROM pg_class WHERE oid=messages AND relkind='v' AND relowner='postgres'::regrole
        AND 'security_invoker=true'=ANY(reloptions))
    OR (SELECT count(*) FROM pg_policy
        WHERE polrelid=items AND polcmd='r' AND NOT polpermissive
          AND 'authenticated'::regrole::oid=ANY(polroles) AND polqual IS NOT NULL
          AND ((polname='protected_customer_select_guard' AND pg_get_expr(polqual,polrelid) LIKE '%public.gridex_user_is_platform_admin()%')
            OR (polname='tenant_lifecycle_select_guard' AND pg_get_expr(polqual,polrelid) LIKE '%public.gridex_is_current_session_allowed()%'))) <> 2
    OR NOT has_table_privilege('service_role',items,'SELECT')
    OR NOT has_table_privilege('service_role',messages,'SELECT')
    OR (SELECT count(*) FROM pg_attribute WHERE attrelid=items AND attnum>0 AND NOT attisdropped
        AND attname=ANY(permitted) AND has_column_privilege('authenticated',items,attnum,'SELECT')) <> cardinality(permitted)
  THEN RAISE EXCEPTION 'unresolved_reader_profile_changed' USING ERRCODE='55000'; END IF;

  REVOKE SELECT ON TABLE public.ediel_unresolved_messages, public.ediel_unresolved_items
    FROM PUBLIC, anon, authenticated;
  GRANT SELECT (id,company_id,status,environment,issue_type,reason,message_code,
    inbound_email_message_id,source_message_id,ediel_message_id,created_at,updated_at,extracted_identifiers)
    ON TABLE public.ediel_unresolved_items TO authenticated;

  IF has_any_column_privilege('anon',items,'SELECT')
    OR has_any_column_privilege('anon',messages,'SELECT')
    OR has_any_column_privilege('authenticated',messages,'SELECT')
    OR has_table_privilege('authenticated',items,'SELECT')
    OR has_any_column_privilege('authenticated',items,'SELECT WITH GRANT OPTION')
    OR EXISTS (SELECT FROM pg_attribute WHERE attrelid=items AND attnum>0 AND NOT attisdropped
        AND has_column_privilege('authenticated',items,attnum,'SELECT') IS DISTINCT FROM (attname=ANY(permitted)))
    OR NOT has_table_privilege('service_role',items,'SELECT')
    OR NOT has_table_privilege('service_role',messages,'SELECT')
  THEN RAISE EXCEPTION 'unresolved_reader_scope_changed' USING ERRCODE='55000'; END IF;
END;
$check$;
COMMIT;
