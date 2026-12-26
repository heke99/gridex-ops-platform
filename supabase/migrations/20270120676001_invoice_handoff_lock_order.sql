-- r4456, 25.24c: att bekräfta en fil och att låsa en annan månad i samma bolag kunde låsa varandra. Månadslåset håller
-- fakturaraderna i SHARE och behöver bolagsraden. Bekräftelsen höll bolagsraden och behövde fakturaraderna. Nu tar
-- bekräftelse och ångra tabellerna före bolagsraden, i samma ordning som godkännandet, filen och gallringen.
BEGIN;
SET LOCAL lock_timeout = '5s';

DO $check$
BEGIN
 IF (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid=to_regprocedure('gridex_invoice_file_archive.lock_handoff_v1(uuid,uuid,uuid)'))
  IS DISTINCT FROM '5c63bc247a6befd692442940a96a48e3972848b20c3ba6d046bb9be68eaa0d8f' THEN
  RAISE EXCEPTION 'invoice_file_handoff_lock_predecessor_changed' USING ERRCODE='55000';
 END IF;
END $check$;

-- File, tables, company, item, invoice.
CREATE OR REPLACE FUNCTION gridex_invoice_file_archive.lock_handoff_v1(p_company uuid, p_file uuid, p_actor uuid) RETURNS public.invoice_export_files
LANGUAGE plpgsql SET search_path TO pg_catalog AS $$
DECLARE f public.invoice_export_files;
BEGIN
 PERFORM public.gridex_invoice_export_hold_actor_v1(p_company, p_actor);
 IF p_file IS NULL THEN RAISE EXCEPTION 'invoice_file_not_found' USING ERRCODE = 'P0002'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('invoice-file-transfer:' || p_company::text || ':' || p_file::text, 0));
 SELECT * INTO f FROM public.invoice_export_files x WHERE x.company_id = p_company AND x.id = p_file;
 IF NOT FOUND THEN RAISE EXCEPTION 'invoice_file_not_found' USING ERRCODE = 'P0002'; END IF;
 -- The month lock holds the items in SHARE mode and then needs the company row. Wait for it before taking that row.
 LOCK TABLE public.customer_invoices, public.invoice_export_items IN ROW EXCLUSIVE MODE;
 PERFORM 1 FROM public.companies c WHERE c.id = p_company AND c.status IN ('active','onboarding') AND c.is_active AND NOT c.is_paused FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'invoice_file_handoff_company_not_operational' USING ERRCODE = '42501'; END IF;
 RETURN f;
END $$;
REVOKE ALL ON FUNCTION gridex_invoice_file_archive.lock_handoff_v1(uuid, uuid, uuid) FROM PUBLIC, anon, authenticated, service_role;
COMMIT;
