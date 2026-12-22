-- QB6-6: avdragna kreditnotor frigörs när fakturan de drogs på makuleras
-- (ägarbeslut 2026-12-19, ovanpå QB6-5 20261219330000).
--
-- När en faktura som kreditnotor (eller delar av dem) drogs av på makuleras,
-- frigörs avräkningarna. Delarna blir då tillgängliga igen och dras av på
-- kundens nästa Capway-faktura enligt samma regler som tidigare.
--
-- Makulering är:
--   * kundfakturan (customer_invoices) får status cancelled, oavsett väg
--     (Capways händelse, spegeln eller en manuell åtgärd);
--   * fakturans exportpost (invoice_export_items) får status cancelled.
--
-- En avräkning tas aldrig bort. Den markeras som frigjord med tid och skäl, och
-- kan inte ändras därefter. Kreditering av en faktura med avdrag frigör ingenting
-- (det är en egen fråga till ägaren).
BEGIN;
SET LOCAL lock_timeout = '5s';

ALTER TABLE gridex_invoice_groups.single_credit_allocations
  ADD CONSTRAINT single_credit_allocations_release_reason
  CHECK (release_reason IS NULL OR release_reason IN ('target_invoice_cancelled', 'target_item_cancelled'));

-- Avräkningar är oföränderliga: bara en aktiv avräkning kan frigöras, en gång.
CREATE FUNCTION gridex_invoice_groups.single_credit_allocations_guard_v1() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'pg_catalog'
    AS $$
BEGIN
  IF TG_OP = 'DELETE' OR OLD.released_at IS NOT NULL OR NEW.released_at IS NULL
    OR (to_jsonb(NEW) - ARRAY['released_at', 'release_reason']) IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['released_at', 'release_reason']) THEN
    RAISE EXCEPTION 'capway_credit_allocation_immutable' USING ERRCODE = '55000';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER single_credit_allocations_guard
  BEFORE UPDATE OR DELETE ON gridex_invoice_groups.single_credit_allocations
  FOR EACH ROW EXECUTE FUNCTION gridex_invoice_groups.single_credit_allocations_guard_v1();

CREATE FUNCTION gridex_invoice_groups.release_credit_allocations_on_cancel_v1() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$
BEGIN
  IF TG_TABLE_NAME = 'customer_invoices' THEN
    UPDATE gridex_invoice_groups.single_credit_allocations a
    SET released_at = clock_timestamp(), release_reason = 'target_invoice_cancelled'
    WHERE a.company_id = NEW.company_id AND a.target_invoice_id = NEW.id AND a.released_at IS NULL;
  ELSE
    UPDATE gridex_invoice_groups.single_credit_allocations a
    SET released_at = clock_timestamp(), release_reason = 'target_item_cancelled'
    WHERE a.company_id = NEW.company_id AND a.target_item_id = NEW.id AND a.released_at IS NULL;
  END IF;
  RETURN NULL;
END
$$;
CREATE TRIGGER customer_invoices_release_credit_allocations
  AFTER UPDATE OF status ON public.customer_invoices
  FOR EACH ROW WHEN (NEW.status = 'cancelled' AND OLD.status IS DISTINCT FROM 'cancelled')
  EXECUTE FUNCTION gridex_invoice_groups.release_credit_allocations_on_cancel_v1();
CREATE TRIGGER invoice_export_items_release_credit_allocations
  AFTER UPDATE OF status ON public.invoice_export_items
  FOR EACH ROW WHEN (NEW.status = 'cancelled' AND OLD.status IS DISTINCT FROM 'cancelled')
  EXECUTE FUNCTION gridex_invoice_groups.release_credit_allocations_on_cancel_v1();

REVOKE ALL ON FUNCTION gridex_invoice_groups.single_credit_allocations_guard_v1(),
  gridex_invoice_groups.release_credit_allocations_on_cancel_v1()
  FROM PUBLIC, anon, authenticated, service_role;

COMMIT;
