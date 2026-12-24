-- R44.5.6 11.1. En sammanslagning ska stanna inom ett bolag.
-- Förkontroll och byte av nyckel hör ihop. Inga kundkort rättas här.
DO $merge$
BEGIN
  LOCK TABLE public.customers IN SHARE ROW EXCLUSIVE MODE;
  IF EXISTS (
    SELECT FROM public.customers AS source
     WHERE source.merged_into_customer_id IS NOT NULL
       AND NOT EXISTS (
         SELECT FROM public.customers AS target
          WHERE target.company_id = source.company_id AND target.id = source.merged_into_customer_id
       )
  ) THEN
    RAISE EXCEPTION 'customers_merged_into_company_mismatch'
      USING ERRCODE = '23514',
            DETAIL = 'Ett sammanslaget kundkort saknar bolag eller pekar inte på ett befintligt kundkort i samma bolag.';
  END IF;

  -- En främmande nyckel ensam skulle tillåta en länk från ett kort utan company_id.
  -- Målets (company_id, id) har redan ett unikt index.
  ALTER TABLE public.customers
    DROP CONSTRAINT IF EXISTS customers_merged_into_customer_id_fkey,
    DROP CONSTRAINT IF EXISTS customers_merged_into_company_required,
    ADD CONSTRAINT customers_merged_into_company_required
      CHECK (merged_into_customer_id IS NULL OR company_id IS NOT NULL),
    ADD CONSTRAINT customers_merged_into_customer_id_fkey
      FOREIGN KEY (company_id, merged_into_customer_id) REFERENCES public.customers(company_id, id)
      ON DELETE SET NULL (merged_into_customer_id);
END
$merge$;
