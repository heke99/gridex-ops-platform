-- Steg 9 (dataattribution), identitet. Idempotent och bara framåt.
--
-- customers.normalized_personal_number är bara siffrorna, så 10 och 12
-- siffror för samma person (och YYYYMMDD-NNNN) blir olika nycklar och klarar
-- det unika indexet. customers.legal_identity_key är den normaliserade
-- identiteten enligt den befintliga funktionen
-- gridex_swedish_legal_identity_v1 (SE1: organisationsnummer med 10 siffror,
-- annars SE2: personnummer eller samordningsnummer med 12 siffror), räknad på
-- dagens datum i Europe/Stockholm. Den är unik per bolag.
--
-- Backfill utan automatik:
-- * Ett lagrat värde med ogiltigt format eller datum får ingen nyckel och
--   listas (customer_identity_invalid).
-- * Om flera kunder i samma bolag får samma nyckel behåller den äldsta
--   (created_at, id) nyckeln. De övriga får ingen nyckel och listas
--   (customer_identity_duplicate) med id för den kund de krockar med, för
--   manuell sammanslagning. Ingen kund slås ihop, ändras eller tas bort.
-- * Det lagrade råvärdet (personal_number, org_number) skrivs inte om; det är
--   kundens ursprungsuppgift. Sändning och jämförelse använder redan den
--   normaliserade formen (20261208560000).
-- Nya och ändrade identiteter får nyckeln av en trigger; en krock med en
-- befintlig kund i samma bolag spärras av det unika indexet.

ALTER TABLE public.customers ADD COLUMN IF NOT EXISTS legal_identity_key text;

COMMENT ON COLUMN public.customers.legal_identity_key IS
  'Normaliserad juridisk identitet (gridex_swedish_legal_identity_v1): SE1 10 siffror eller SE2 12 siffror. Unik per bolag. NULL när identitet saknas, är ogiltig eller är en listad dubblett (data_attribution_anomalies).';

CREATE OR REPLACE FUNCTION public.gridex_customer_legal_identity_key_v1()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'pg_temp'
AS $$
BEGIN
  -- SECURITY DEFINER bara för att läsa normaliseringsfunktionen, som inte är
  -- körbar för klientroller. Funktionen räknar ut nyckeln ur raden själv och
  -- läser eller skriver inget annat bolag.
  NEW.legal_identity_key := public.gridex_swedish_legal_identity_v1(
    NEW.org_number, NEW.personal_number, (statement_timestamp() AT TIME ZONE 'Europe/Stockholm')::date);
  RETURN NEW;
END
$$;
REVOKE ALL ON FUNCTION public.gridex_customer_legal_identity_key_v1() FROM PUBLIC, anon, authenticated;

DO $do$
DECLARE
  v_row record;
  v_key text;
  v_holder uuid;
  v_today date := (statement_timestamp() AT TIME ZONE 'Europe/Stockholm')::date;
BEGIN
  FOR v_row IN
    SELECT c.id, c.company_id, c.org_number, c.personal_number
      FROM public.customers c
     WHERE c.legal_identity_key IS NULL
     ORDER BY c.created_at, c.id
  LOOP
    IF public.gridex_swedish_legal_identity_unusable_v1(v_row.org_number, v_row.personal_number, v_today) THEN
      PERFORM public.gridex_record_data_attribution_anomaly_v1(
        v_row.company_id, 'customer_identity_invalid', 'customers', v_row.id,
        jsonb_build_object('reason', 'identity_format_or_date_invalid',
                           'field', CASE WHEN nullif(btrim(coalesce(v_row.org_number, '')), '') IS NOT NULL THEN 'org_number' ELSE 'personal_number' END));
      CONTINUE;
    END IF;
    v_key := public.gridex_swedish_legal_identity_v1(v_row.org_number, v_row.personal_number, v_today);
    CONTINUE WHEN v_key IS NULL;
    SELECT h.id INTO v_holder
      FROM public.customers h
     WHERE h.company_id IS NOT DISTINCT FROM v_row.company_id
       AND h.legal_identity_key = v_key
       AND h.id <> v_row.id
     LIMIT 1;
    IF v_holder IS NOT NULL THEN
      PERFORM public.gridex_record_data_attribution_anomaly_v1(
        v_row.company_id, 'customer_identity_duplicate', 'customers', v_row.id,
        jsonb_build_object('reason', 'same_normalized_identity', 'duplicate_of_customer_id', v_holder));
    ELSE
      UPDATE public.customers SET legal_identity_key = v_key WHERE id = v_row.id;
    END IF;
  END LOOP;
END
$do$;

CREATE UNIQUE INDEX IF NOT EXISTS customers_company_legal_identity_uidx
  ON public.customers (company_id, legal_identity_key) WHERE legal_identity_key IS NOT NULL;

DROP TRIGGER IF EXISTS customers_legal_identity_key_tg ON public.customers;
CREATE TRIGGER customers_legal_identity_key_tg
  BEFORE INSERT OR UPDATE OF personal_number, org_number ON public.customers
  FOR EACH ROW EXECUTE FUNCTION public.gridex_customer_legal_identity_key_v1();

-- Dubbletter för manuell sammanslagning, per bolag (security_invoker: läsarens RLS gäller).
CREATE OR REPLACE VIEW public.gridex_customer_legal_identity_duplicates_v WITH (security_invoker = true) AS
SELECT a.company_id, a.source_row_id AS customer_id,
       (a.details ->> 'duplicate_of_customer_id')::uuid AS duplicate_of_customer_id,
       a.detected_at
  FROM public.data_attribution_anomalies a
 WHERE a.anomaly_kind = 'customer_identity_duplicate'
   AND a.resolved_at IS NULL;
REVOKE ALL ON public.gridex_customer_legal_identity_duplicates_v FROM PUBLIC, anon;
GRANT SELECT ON public.gridex_customer_legal_identity_duplicates_v TO authenticated, service_role;
