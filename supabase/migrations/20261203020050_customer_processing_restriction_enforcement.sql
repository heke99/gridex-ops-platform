-- GDPR art. 18 enforcement in the database (owner decision 2026-12-02,
-- docs/gdpr/erasure-flow.md). The central queues that carry customer personal
-- data out of storage refuse new work for a customer whose restriction covers
-- the operation, unless an art. 18.2 exception is documented for it
-- (gridex_customer_processing_restricted_v1 from 20261203020040):
--   tenant_email_outbox (customer_id)                      communications
--   manual_email_outbox (request -> grid_owner_information_requests.customer_id)
--                                                          communications
--   partner_exports (customer_id)                          partner_export
--   invoice_export_items (insert, and attach to a file)    invoice_export
--   ediel_outbox (ediel_message -> ediel_messages.customer_id)
--                                                          ediel_outbound
--   customer_operation_jobs (insert)                       background_jobs
-- The guard raises 42501 customer_processing_restricted (DETAIL = operation),
-- so the enqueueing transaction stops; no data is changed or sent. Rows queued
-- before the restriction are stopped at send/claim time by the application
-- (lib/gdpr/restriction.ts). Status-only updates are never refused.

CREATE FUNCTION public.gridex_customer_processing_restriction_guard_v1() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  v_operation text := TG_ARGV[0];
  -- One function for several tables: read columns through jsonb.
  v_new jsonb := to_jsonb(NEW);
  v_company uuid := (v_new ->> 'company_id')::uuid;
  v_customer uuid;
BEGIN
  IF TG_TABLE_NAME = 'invoice_export_items' AND TG_OP = 'UPDATE' THEN
    IF v_new ->> 'export_file_id' IS NULL OR v_new -> 'export_file_id' = to_jsonb(OLD) -> 'export_file_id' THEN
      RETURN NEW;
    END IF;
  END IF;
  IF TG_TABLE_NAME = 'manual_email_outbox' THEN
    IF v_new ->> 'request_id' IS NULL THEN RETURN NEW; END IF;
    SELECT r.customer_id INTO v_customer FROM public.grid_owner_information_requests r
    WHERE r.id = (v_new ->> 'request_id')::uuid AND r.company_id = v_company;
  ELSIF TG_TABLE_NAME = 'ediel_outbox' THEN
    SELECT m.customer_id, coalesce(v_company, m.company_id) INTO v_customer, v_company FROM public.ediel_messages m
    WHERE m.id = (v_new ->> 'ediel_message_id')::uuid;
  ELSE
    v_customer := (v_new ->> 'customer_id')::uuid;
  END IF;
  IF v_customer IS NULL OR v_company IS NULL THEN RETURN NEW; END IF;
  PERFORM public.gridex_assert_customer_processing_allowed_v1(v_company, v_customer, v_operation);
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.gridex_customer_processing_restriction_guard_v1() FROM PUBLIC, anon, authenticated, service_role;

CREATE TRIGGER zzz_gdpr_processing_restriction_guard BEFORE INSERT ON public.tenant_email_outbox
  FOR EACH ROW EXECUTE FUNCTION public.gridex_customer_processing_restriction_guard_v1('communications');
CREATE TRIGGER zzz_gdpr_processing_restriction_guard BEFORE INSERT ON public.manual_email_outbox
  FOR EACH ROW EXECUTE FUNCTION public.gridex_customer_processing_restriction_guard_v1('communications');
CREATE TRIGGER zzz_gdpr_processing_restriction_guard BEFORE INSERT ON public.partner_exports
  FOR EACH ROW EXECUTE FUNCTION public.gridex_customer_processing_restriction_guard_v1('partner_export');
CREATE TRIGGER zzz_gdpr_processing_restriction_guard BEFORE INSERT OR UPDATE OF export_file_id ON public.invoice_export_items
  FOR EACH ROW EXECUTE FUNCTION public.gridex_customer_processing_restriction_guard_v1('invoice_export');
CREATE TRIGGER zzz_gdpr_processing_restriction_guard BEFORE INSERT ON public.ediel_outbox
  FOR EACH ROW EXECUTE FUNCTION public.gridex_customer_processing_restriction_guard_v1('ediel_outbound');
CREATE TRIGGER zzz_gdpr_processing_restriction_guard BEFORE INSERT ON public.customer_operation_jobs
  FOR EACH ROW EXECUTE FUNCTION public.gridex_customer_processing_restriction_guard_v1('background_jobs');
