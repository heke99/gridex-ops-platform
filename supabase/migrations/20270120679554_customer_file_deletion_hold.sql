-- PROD-107: när en bilagefil redan håller på att tas bort går den inte att få tillbaka. Ett nytt hinder
-- (bevarandekrav, begränsning eller återöppnat ärende) som sparas i det ögonblicket såg ut att gälla
-- fast filen försvann. Nu nekas det med besked om att försöka igen, tills borttagningen har fått ett svar.
-- Borttagningen låser kundraden (FOR SHARE) när den börjar, så de två kan inte passera varandra.
-- Ingen gallring slås på här.
BEGIN;

CREATE FUNCTION public.gridex_guard_customer_file_deletion_v1() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO ''
AS $$
DECLARE
  target_customer uuid := CASE WHEN TG_TABLE_NAME = 'customers' THEN (to_jsonb(NEW)->>'id')::uuid ELSE (to_jsonb(NEW)->>'customer_id')::uuid END;
BEGIN
  IF TG_TABLE_NAME <> 'customers' THEN
    PERFORM 1 FROM public.customers c WHERE c.id = target_customer AND c.company_id = NEW.company_id FOR NO KEY UPDATE;
  END IF;
  IF EXISTS (
    SELECT FROM public.customer_data_purge_storage_queue q
    WHERE q.company_id = NEW.company_id AND q.customer_id = target_customer
      AND q.status = 'deleting' AND q.lease_expires_at > clock_timestamp()
  ) THEN
    RAISE EXCEPTION 'customer_file_deletion_in_progress' USING ERRCODE = '55006',
      HINT = 'En av kundens filer tas bort just nu. Vänta några minuter och försök igen.';
  END IF;
  RETURN NEW;
END
$$;
REVOKE ALL ON FUNCTION public.gridex_guard_customer_file_deletion_v1() FROM PUBLIC, anon, authenticated;

CREATE TRIGGER customer_file_deletion_hold BEFORE UPDATE OF legal_hold ON public.customers
  FOR EACH ROW WHEN (NEW.legal_hold AND NEW.legal_hold IS DISTINCT FROM OLD.legal_hold)
  EXECUTE FUNCTION public.gridex_guard_customer_file_deletion_v1();
CREATE TRIGGER customer_file_deletion_hold BEFORE INSERT ON public.customer_processing_restrictions
  FOR EACH ROW EXECUTE FUNCTION public.gridex_guard_customer_file_deletion_v1();
CREATE TRIGGER customer_file_deletion_hold BEFORE UPDATE OF status ON public.customer_cases
  FOR EACH ROW WHEN (OLD.status IN ('closed', 'resolved', 'cancelled') AND NEW.status NOT IN ('closed', 'resolved', 'cancelled'))
  EXECUTE FUNCTION public.gridex_guard_customer_file_deletion_v1();

COMMIT;
