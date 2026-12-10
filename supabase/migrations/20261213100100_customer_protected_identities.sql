-- Steg 11, G2-SKYDDAD-ID: källa för identiteten i egen Z01/Z03 för kund med skyddad
-- folkbokföring. De en gång anmälda personuppgifterna används inte efter avtalstecknandet;
-- nätföretagets registrerade kund-id används i första hand (NAD+UD med 3055=89, utan 1131),
-- annars födelsedatum (1131=1, 3055=260) (Elmarknadshandboken 26B s. 33; EIFS 2025:1;
-- matrisrader GA7-02, GA7-02-SVAR, VP-10). Uppgifterna är behörighetsstyrda till ett fåtal
-- personer (GA7-02-SVAR): ingen läsning för authenticated, bara serverrollen, och en
-- RESTRICTIVE bolagsguard för authenticated.
CREATE TABLE IF NOT EXISTS public.customer_protected_identities (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES public.companies (id) ON DELETE CASCADE,
  customer_id uuid NOT NULL,
  grid_owner_customer_id text,
  birth_date date,
  registered_by uuid,
  registered_at timestamptz NOT NULL DEFAULT now(),
  revoked_at timestamptz,
  CONSTRAINT customer_protected_identities_customer_fk FOREIGN KEY (customer_id) REFERENCES public.customers (id) ON DELETE CASCADE,
  CONSTRAINT customer_protected_identities_source_check CHECK (grid_owner_customer_id IS NOT NULL OR birth_date IS NOT NULL),
  CONSTRAINT customer_protected_identities_grid_id_check CHECK (
    grid_owner_customer_id IS NULL OR (grid_owner_customer_id = btrim(grid_owner_customer_id) AND length(grid_owner_customer_id) BETWEEN 1 AND 35 AND grid_owner_customer_id !~ '[[:cntrl:]]'))
);
CREATE UNIQUE INDEX IF NOT EXISTS customer_protected_identities_current_uidx
  ON public.customer_protected_identities (company_id, customer_id) WHERE revoked_at IS NULL;

-- Kunden ska tillhöra samma bolag som raden.
CREATE OR REPLACE FUNCTION public.customer_protected_identities_company_check_v1() RETURNS trigger
LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.customers c WHERE c.id = NEW.customer_id AND c.company_id = NEW.company_id) THEN
    RAISE EXCEPTION 'customer_protected_identity_company_mismatch' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.customer_protected_identities_company_check_v1() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS customer_protected_identities_company_check ON public.customer_protected_identities;
CREATE TRIGGER customer_protected_identities_company_check BEFORE INSERT OR UPDATE ON public.customer_protected_identities
  FOR EACH ROW EXECUTE FUNCTION public.customer_protected_identities_company_check_v1();

ALTER TABLE public.customer_protected_identities ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.customer_protected_identities FORCE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.customer_protected_identities FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON TABLE public.customer_protected_identities TO service_role;
DROP POLICY IF EXISTS customer_protected_identities_company_guard ON public.customer_protected_identities;
CREATE POLICY customer_protected_identities_company_guard ON public.customer_protected_identities
  AS RESTRICTIVE FOR ALL TO authenticated
  USING (public.gridex_can_read_company(company_id)) WITH CHECK (public.gridex_can_read_company(company_id));
DROP POLICY IF EXISTS customer_protected_identities_service ON public.customer_protected_identities;
CREATE POLICY customer_protected_identities_service ON public.customer_protected_identities
  AS PERMISSIVE FOR ALL TO service_role USING (true) WITH CHECK (true);

INSERT INTO public.platform_table_classification (table_name, kind, rationale, null_company_meaning, classified_by)
VALUES ('customer_protected_identities', 'tenant',
  'Identitet i PRODAT för kund med skyddad folkbokföring (nätets kund-id eller födelsedatum, EMH 26B s. 33); company_id NOT NULL.', NULL,
  'migration:20261213100100')
ON CONFLICT (table_name) DO NOTHING;
