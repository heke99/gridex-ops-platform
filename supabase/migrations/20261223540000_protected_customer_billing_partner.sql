-- R19 / G2-SKYDDAD-ID. Owner decision 2026-12-22: the billing partner receives all details
-- for a customer with protected population registration, so billing does not stop.
--
-- - Invoice files, transfers and partner exports to the billing partner are not held for this
--   reason. The ordinary GDPR hold is unchanged.
-- - Only a person with customers.protected_identity.manage opens such a file.
-- - Every handover is written to the audit log on the customer's register row, without values.
-- - Exports to another partner than the billing partner, and webhooks to partners, stay held.
-- No partner format has a field for protected registration, so none is set.
--
-- Can be run again: every object is replaced.
SET LOCAL lock_timeout = '5s';

-- Takes back the billing hold that 20261223520000 added to this function. What is left is the
-- GDPR decision exactly as it was before that migration.
CREATE OR REPLACE FUNCTION public.gridex_customer_processing_restricted_v1(p_company_id uuid, p_customer_id uuid, p_operation text, p_categories text[] DEFAULT NULL::text[]) RETURNS boolean
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$
BEGIN
  IF p_operation IS NULL OR NOT (p_operation = ANY (public.gridex_customer_restriction_operations_v1())) THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'customer_processing_operation_unknown';
  END IF;
  IF p_company_id IS NULL OR p_customer_id IS NULL THEN RETURN false; END IF;
  RETURN EXISTS (
    SELECT 1 FROM public.customer_processing_restrictions r
    WHERE r.company_id = p_company_id AND r.customer_id = p_customer_id
      AND r.status IN ('active', 'lift_decided') AND r.effective_from <= statement_timestamp()
      AND p_operation = ANY (r.operations)
      AND (p_categories IS NULL OR r.categories && p_categories)
      -- Ediel exceptions apply per message only (gridex_ediel_restriction_exception_valid_v1).
      AND NOT EXISTS (
        SELECT 1 FROM public.customer_processing_restriction_exceptions e
        WHERE e.company_id = r.company_id AND e.restriction_id = r.id AND e.operation = p_operation AND e.revoked_at IS NULL
          AND p_operation <> 'ediel_outbound' AND e.ediel_outbox_id IS NULL));
END $$;
REVOKE ALL ON FUNCTION public.gridex_customer_processing_restricted_v1(uuid,uuid,text,text[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_customer_processing_restricted_v1(uuid,uuid,text,text[]) TO service_role;

-- The names the product uses for the company's invoice provider.
CREATE OR REPLACE FUNCTION gridex_protected_customers.is_billing_partner_v1(p_target text) RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path = '' AS $$
  SELECT coalesce(lower(btrim(p_target)) IN ('billing_partner', 'file_export', 'nordfin', 'capway', 'capway_aptic'), false)
$$;
CREATE OR REPLACE FUNCTION gridex_protected_customers.is_protected_v1(p_company_id uuid, p_customer_id uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (SELECT 1 FROM public.customer_protected_identities p
    WHERE p.company_id = p_company_id AND p.customer_id = p_customer_id AND p.revoked_at IS NULL)
$$;

-- The protected customers in an invoice file, a consolidated invoice's file or an export run.
CREATE OR REPLACE FUNCTION gridex_protected_customers.in_export_v1(p_company_id uuid, p_export_id uuid) RETURNS uuid[]
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  WITH member AS (
    SELECT (r ->> 'invoice_export_item_id')::uuid AS item_id, NULL::uuid AS group_id FROM public.invoice_export_files f,
      jsonb_array_elements(f.rows) r WHERE f.company_id = p_company_id AND f.id = p_export_id AND f.preparation_kind IS NULL
    UNION ALL SELECT m.item_id, m.group_invoice_id FROM gridex_invoice_file_archive.mixed_members m WHERE m.company_id = p_company_id AND m.file_id = p_export_id
    UNION ALL SELECT NULL, n.invoice_id FROM gridex_invoice_groups.neutral_files n WHERE n.company_id = p_company_id AND n.file_id = p_export_id
  ), customer(id) AS (
    SELECT i.customer_id FROM member m JOIN public.invoice_export_items i ON i.company_id = p_company_id AND i.id = m.item_id
    UNION SELECT unnest(public.gridex_invoice_group_customers_v1(p_company_id, m.group_id)) FROM member m WHERE m.group_id IS NOT NULL
    UNION SELECT e.customer_id FROM public.billing_export_run_items e WHERE e.company_id = p_company_id AND e.billing_export_run_id = p_export_id
  )
  SELECT coalesce(array_agg(c.id ORDER BY c.id), '{}') FROM customer c WHERE gridex_protected_customers.is_protected_v1(p_company_id, c.id)
$$;

-- One audit row per customer. It names the register row, the channel and the file or run, never a value.
CREATE OR REPLACE FUNCTION gridex_protected_customers.log_handover_v1(p_company_id uuid, p_actor uuid, p_customers uuid[], p_channel text, p_reference uuid) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = '' AS $$
  INSERT INTO public.audit_logs (company_id, actor_user_id, actor_type, system_actor, entity_type, entity_id, action, metadata)
  SELECT p_company_id, p_actor, CASE WHEN p_actor IS NULL THEN 'system' ELSE 'user' END, CASE WHEN p_actor IS NULL THEN 'gridex_billing_partner_transfer' END,
    'customer_protected_identity', p.id::text, 'protected_identity.sent_to_billing_partner',
    jsonb_build_object('rule', 'R19', 'channel', p_channel, 'reference', p_reference)
  FROM public.customer_protected_identities p
  WHERE p.company_id = p_company_id AND p.customer_id = ANY (p_customers) AND p.revoked_at IS NULL AND p.grid_owner_id IS NULL
$$;

-- An invoice file: logged in the same transaction as the recorded handover.
CREATE OR REPLACE FUNCTION gridex_protected_customers.log_file_transfer_tg_v1() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  PERFORM gridex_protected_customers.log_handover_v1(NEW.company_id, NEW.transferred_by,
    gridex_protected_customers.in_export_v1(NEW.company_id, NEW.file_id), 'invoice_file', NEW.file_id);
  RETURN NULL;
END $$;
DROP TRIGGER IF EXISTS protected_customer_partner_handover ON public.invoice_export_file_transfers;
CREATE TRIGGER protected_customer_partner_handover AFTER INSERT ON public.invoice_export_file_transfers
  FOR EACH ROW EXECUTE FUNCTION gridex_protected_customers.log_file_transfer_tg_v1();

-- A direct provider connection: the entry is reserved immediately before the invoice is sent.
CREATE OR REPLACE FUNCTION gridex_protected_customers.log_provider_entry_tg_v1() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  PERFORM gridex_protected_customers.log_handover_v1(NEW.company_id, NEW.actor_id,
    ARRAY(SELECT i.customer_id FROM public.invoice_export_items i WHERE i.company_id = NEW.company_id AND i.id = NEW.item_id AND i.customer_id IS NOT NULL),
    'provider_connection', NEW.entry_id);
  RETURN NULL;
END $$;
DROP TRIGGER IF EXISTS protected_customer_partner_handover ON gridex_capway_dispatch.entries;
CREATE TRIGGER protected_customer_partner_handover AFTER INSERT ON gridex_capway_dispatch.entries
  FOR EACH ROW WHEN (NEW.phase = 'create') EXECUTE FUNCTION gridex_protected_customers.log_provider_entry_tg_v1();

-- Partner exports: only the billing partner may be given a protected customer.
CREATE OR REPLACE FUNCTION gridex_protected_customers.partner_export_guard_tg_v1() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NOT gridex_protected_customers.is_billing_partner_v1(NEW.target_system)
    AND gridex_protected_customers.is_protected_v1(NEW.company_id, NEW.customer_id) THEN
    RAISE EXCEPTION 'customer_processing_restricted' USING ERRCODE = '42501', DETAIL = 'partner_export';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS protected_customer_partner_guard ON public.partner_exports;
CREATE TRIGGER protected_customer_partner_guard BEFORE INSERT OR UPDATE OF target_system, customer_id, company_id ON public.partner_exports
  FOR EACH ROW EXECUTE FUNCTION gridex_protected_customers.partner_export_guard_tg_v1();
CREATE OR REPLACE FUNCTION gridex_protected_customers.log_partner_export_tg_v1() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NEW.status IN ('queued', 'sent') AND (TG_OP = 'INSERT' OR NEW.status IS DISTINCT FROM OLD.status) THEN
    PERFORM gridex_protected_customers.log_handover_v1(NEW.company_id, NEW.updated_by, ARRAY[NEW.customer_id], 'partner_export_' || NEW.status, NEW.id);
  END IF;
  RETURN NULL;
END $$;
DROP TRIGGER IF EXISTS protected_customer_partner_handover ON public.partner_exports;
CREATE TRIGGER protected_customer_partner_handover AFTER INSERT OR UPDATE OF status ON public.partner_exports
  FOR EACH ROW EXECUTE FUNCTION gridex_protected_customers.log_partner_export_tg_v1();

-- Asked before an invoice file, a consolidated file or an export run is opened. Logged per customer.
CREATE OR REPLACE FUNCTION public.gridex_protected_export_access_v1(p_company_id uuid, p_actor_user_id uuid, p_export_id uuid) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_customer uuid; v_access text; v_result text := 'none';
BEGIN
  FOREACH v_customer IN ARRAY gridex_protected_customers.in_export_v1(p_company_id, p_export_id) LOOP
    v_access := public.gridex_protected_customer_access_v1(p_company_id, p_actor_user_id, v_customer, 'invoice');
    IF v_access = 'denied' OR (v_access = 'allowed' AND v_result = 'none') THEN v_result := v_access; END IF;
  END LOOP;
  RETURN v_result;
END $$;
-- For files that are built or read in the request that hands them over.
CREATE OR REPLACE FUNCTION public.gridex_log_protected_export_handover_v1(p_company_id uuid, p_actor_user_id uuid, p_export_id uuid, p_channel text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF p_actor_user_id IS NULL OR p_channel IS NULL OR p_channel NOT IN ('export_run', 'consolidated_file') THEN
    RAISE EXCEPTION 'protected_identity_channel_unknown' USING ERRCODE = '22023';
  END IF;
  PERFORM gridex_protected_customers.log_handover_v1(p_company_id, p_actor_user_id,
    gridex_protected_customers.in_export_v1(p_company_id, p_export_id), p_channel, p_export_id);
END $$;

-- As in the schema, with one more answer: webhooks to a partner stay held for a protected customer.
CREATE OR REPLACE FUNCTION public.gridex_outbound_item_processing_restricted_v1(p_company_id uuid, p_channel text, p_item_id uuid) RETURNS boolean
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$
DECLARE t record;
BEGIN
  t := public.gridex_outbound_item_restriction_target_v1(p_company_id, p_channel, p_item_id);
  IF p_channel = 'webhook_deliveries' AND t.operation = 'partner_export'
     AND gridex_protected_customers.is_protected_v1(p_company_id, t.customer_id) THEN
    RETURN true;
  END IF;
  IF NOT public.gridex_customer_processing_restricted_v1(p_company_id, t.customer_id, t.operation) THEN
    RETURN false;
  END IF;
  IF p_channel = 'ediel_outbox' THEN
    RETURN NOT public.gridex_ediel_restriction_exception_valid_v1(p_company_id, p_item_id);
  END IF;
  RETURN true;
END $$;

REVOKE ALL ON FUNCTION gridex_protected_customers.is_billing_partner_v1(text) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION gridex_protected_customers.is_protected_v1(uuid,uuid) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION gridex_protected_customers.in_export_v1(uuid,uuid) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION gridex_protected_customers.log_handover_v1(uuid,uuid,uuid[],text,uuid) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION gridex_protected_customers.log_file_transfer_tg_v1() FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION gridex_protected_customers.log_provider_entry_tg_v1() FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION gridex_protected_customers.partner_export_guard_tg_v1() FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION gridex_protected_customers.log_partner_export_tg_v1() FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.gridex_protected_export_access_v1(uuid,uuid,uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_protected_export_access_v1(uuid,uuid,uuid) TO service_role;
REVOKE ALL ON FUNCTION public.gridex_log_protected_export_handover_v1(uuid,uuid,uuid,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_log_protected_export_handover_v1(uuid,uuid,uuid,text) TO service_role;
REVOKE ALL ON FUNCTION public.gridex_outbound_item_processing_restricted_v1(uuid,text,uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_outbound_item_processing_restricted_v1(uuid,text,uuid) TO service_role;
