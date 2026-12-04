-- P11 (ägarbeslut 2026-12-03): masterdata_audit_log bevaras som skrivskyddad historik.
--
-- Tabellen finns bara i produktion (ingen CREATE i kedjan, F-PARITY-3). Den skrivs av
-- public.log_masterdata_change() (SECURITY DEFINER, ägare postgres) via triggrarna
-- trg_{customer_sites,grid_owners,metering_points,customer_internal_notes}_audit. Triggrarna
-- stängs INTE av här; det sker först när P4 bevisligen tar över utan luckor.
--
-- Före: postgres, authenticated och service_role har arwdDxtm. Policyn masterdata_audit_log_read
-- släpper in varje authenticated med behörigheten masterdata.audit.read eller masterdata.write.
-- Behörigheten räknas över alla bolag och loggen saknar company_id, så en bolagsadmin i ett bolag
-- kan läsa ändringshistorik (to_jsonb av hela raden) för alla bolags anläggningar och mätpunkter.
--
-- Efter: inga skrivrättigheter för PUBLIC, anon, authenticated eller service_role. Läsning bara
-- för service_role (serverns behörighetskontrollerade vägar). Policyn ersätts med en som bara
-- släpper in plattformsadministratörer, utan grant till authenticated (försvar på djupet om någon
-- senare ger grant). Triggerns inserts fortsätter, eftersom funktionen kör som tabellägaren.
-- Gallring och GDPR-radering görs av ägarrollen enligt beslutade regler.
--
-- Nyinstallation (tabellen saknas): no-op.
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

DO $p11_masterdata_audit_log_read_only$
DECLARE
  v_table regclass := to_regclass('public.masterdata_audit_log');
  v_writer regprocedure := to_regprocedure('public.log_masterdata_change()');
  v_owner oid;
BEGIN
  IF v_table IS NULL THEN
    RAISE NOTICE 'p11_masterdata_audit_log_absent_noop';
    RETURN;
  END IF;
  SELECT c.relowner INTO v_owner FROM pg_class c WHERE c.oid = v_table;

  -- Skrivvägen måste överleva: varje trigger som skriver loggen ska köra som tabellägaren.
  IF v_writer IS NOT NULL AND NOT EXISTS (
    SELECT FROM pg_proc p WHERE p.oid = v_writer AND p.prosecdef AND p.proowner = v_owner
  ) THEN
    RAISE EXCEPTION 'p11_masterdata_audit_log_writer_not_owner_definer';
  END IF;
  IF EXISTS (
    SELECT FROM pg_proc p
     WHERE p.oid <> COALESCE(v_writer, 0::oid)
       AND p.prosrc ~* '\minsert\s+into\s+(public\.)?masterdata_audit_log\M'
       AND NOT (p.prosecdef AND p.proowner = v_owner)
  ) THEN
    RAISE EXCEPTION 'p11_masterdata_audit_log_unexpected_invoker_writer';
  END IF;

  EXECUTE 'REVOKE ALL ON TABLE public.masterdata_audit_log FROM PUBLIC, anon, authenticated, service_role';
  EXECUTE 'GRANT SELECT ON TABLE public.masterdata_audit_log TO service_role';
  EXECUTE 'ALTER TABLE public.masterdata_audit_log ENABLE ROW LEVEL SECURITY';
  EXECUTE 'DROP POLICY IF EXISTS masterdata_audit_log_read ON public.masterdata_audit_log';
  EXECUTE 'DROP POLICY IF EXISTS masterdata_audit_log_platform_admin_read ON public.masterdata_audit_log';
  EXECUTE 'CREATE POLICY masterdata_audit_log_platform_admin_read ON public.masterdata_audit_log '
          'AS PERMISSIVE FOR SELECT TO authenticated USING ((SELECT public.gridex_user_is_platform_admin()))';
  EXECUTE 'COMMENT ON TABLE public.masterdata_audit_log IS '
          || quote_literal('Skrivskyddad historik (P11, 2026-12-04). Skrivs bara av log_masterdata_change() '
          || '(SECURITY DEFINER). Saknar company_id; läsning bara för service_role. Bevarande och gallring '
          || 'följer reglerna för de loggade uppgifterna.');

  IF EXISTS (
    SELECT FROM pg_class c, aclexplode(c.relacl) a
     WHERE c.oid = v_table AND a.grantee <> v_owner
       AND (a.privilege_type <> 'SELECT' OR a.grantee <> 'service_role'::regrole)
  ) OR EXISTS (
    SELECT FROM pg_policy p WHERE p.polrelid = v_table AND p.polname <> 'masterdata_audit_log_platform_admin_read'
  ) THEN
    RAISE EXCEPTION 'p11_masterdata_audit_log_post_state_mismatch';
  END IF;
END
$p11_masterdata_audit_log_read_only$;
