-- H22 (API-granskningen 4.4): utan krav på kundbevis räcker en läckt API-nyckel och ett
-- kundnummer för att läsa bolagets alla kunder via kundportalens API. Nya bolag kräver därför
-- som standard att kundportalen styrker vem kunden är. Befintliga bolag påverkas inte: de får
-- värdet false när kolumnen skapas, och standardvärdet ändras först därefter.
--
-- Kravet gäller tills bolaget har en aktiv kundinloggning
-- (tenant_customer_identity_providers, purpose 'customer'). Därefter styr den inloggningens
-- egen inställning (enforcement). Kolumnen skrivs bara av service_role; inloggade användare
-- har sedan tidigare bara SELECT på companies.
ALTER TABLE public.companies
  ADD COLUMN IF NOT EXISTS customer_identity_required boolean NOT NULL DEFAULT false;
ALTER TABLE public.companies
  ALTER COLUMN customer_identity_required SET DEFAULT true;

COMMENT ON COLUMN public.companies.customer_identity_required IS
  'True: the customer portal API refuses calls until the company has a customer login that proves who the customer is. New companies default to true; companies created before the column keep false.';
