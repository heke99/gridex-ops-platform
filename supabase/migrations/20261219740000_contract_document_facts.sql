-- Plan 20261219 avtalsmallar, step D: the contract data the contract templates need.
--
-- 1. Business representative (företrädare). The owner decided (plan section 6) that a
--    business contract names the person who signs for the customer: a name, required for a
--    business template, and an optional Swedish personal number. There is no BankID or ID
--    check of the representative. The values are stored on the contract row so that the
--    document, the signing request and the archive all print the same person:
--      customer_contracts.business_representative_name             2..200 characters, trimmed,
--                                                                    no control characters
--      customer_contracts.business_representative_personal_number  12 digits (canonical form
--                                                                    from canonicalSwedishPersonalNumber
--                                                                    in lib/validation/customerFields.ts),
--                                                                    only together with a name
--    Whether the customer is a business is checked by the staff action, which sees the
--    customer row; a CHECK constraint cannot.
-- 2. customer_contracts.discount_months (1..120): the campaign length in whole months was
--    declared in lib/customer-contracts/types.ts and accepted by the manual contract binding,
--    but only contract_offers had the column, so a manual contract lost it.
-- 3. Lock after signing. The signed-contract guard on customer_contracts
--    (trigger customer_contracts_lock_signed) now runs an Ediel retention clone,
--    gridex_ediel_retention.record_c40a67d5fa7766230451_guard_v1(), owned by the Ediel
--    record-class retention migration (20261001012305). It is not replaced here. A separate,
--    narrow guard freezes the three new columns and notice_days (20261219620000, which was not
--    frozen) once the contract is signed, active, terminated, cancelled or expired, or has
--    signed_at/locked_at, with the same error code and message shape
--    (55000 signed_customer_contract_immutable:<column>) and the same Ediel-qualified record
--    transition escape as the existing guard.
--
-- Existing data: every new column is NULL, so the constraints hold for every row; no row is
-- changed.
BEGIN;
SET LOCAL lock_timeout = '5s';

ALTER TABLE public.customer_contracts
  ADD COLUMN IF NOT EXISTS business_representative_name text,
  ADD COLUMN IF NOT EXISTS business_representative_personal_number text,
  ADD COLUMN IF NOT EXISTS discount_months integer;

COMMENT ON COLUMN public.customer_contracts.business_representative_name IS
  'Avtalsmallar step D: the person who signs a business contract for the customer (företrädare). No BankID or ID check (owner decision, plan 20261219 avtalsmallar section 6).';
COMMENT ON COLUMN public.customer_contracts.business_representative_personal_number IS
  'Avtalsmallar step D: optional personal number of the business representative, 12 digits. Only set together with business_representative_name.';
COMMENT ON COLUMN public.customer_contracts.discount_months IS
  'Avtalsmallar step D: campaign discount length in whole billing months (1..120), as on contract_offers.discount_months.';

DO $contract_document_facts_constraints$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_constraint WHERE conrelid='public.customer_contracts'::regclass
                 AND conname='customer_contracts_business_representative_name_check') THEN
    ALTER TABLE public.customer_contracts ADD CONSTRAINT customer_contracts_business_representative_name_check
      CHECK (business_representative_name IS NULL OR (
        char_length(business_representative_name) BETWEEN 2 AND 200
        AND business_representative_name = btrim(business_representative_name)
        AND business_representative_name !~ '[[:cntrl:]]'));
  END IF;
  IF NOT EXISTS (SELECT FROM pg_constraint WHERE conrelid='public.customer_contracts'::regclass
                 AND conname='customer_contracts_business_representative_pnr_check') THEN
    ALTER TABLE public.customer_contracts ADD CONSTRAINT customer_contracts_business_representative_pnr_check
      CHECK (business_representative_personal_number IS NULL OR (
        business_representative_personal_number ~ '^(18|19|20)[0-9]{10}$'
        AND business_representative_name IS NOT NULL));
  END IF;
  IF NOT EXISTS (SELECT FROM pg_constraint WHERE conrelid='public.customer_contracts'::regclass
                 AND conname='customer_contracts_discount_months_range_check') THEN
    ALTER TABLE public.customer_contracts ADD CONSTRAINT customer_contracts_discount_months_range_check
      CHECK (discount_months IS NULL OR discount_months BETWEEN 1 AND 120);
  END IF;
END
$contract_document_facts_constraints$;

CREATE OR REPLACE FUNCTION public.gridex_lock_signed_contract_document_facts_v1()
  RETURNS trigger
  LANGUAGE plpgsql
  SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE
  v_old jsonb := to_jsonb(old);
  v_new jsonb := to_jsonb(new);
  v_key text;
  v_qualified boolean := false;
BEGIN
  IF NOT (old.status IN ('signed','active','terminated','cancelled','expired')
          OR old.signed_at IS NOT NULL OR old.locked_at IS NOT NULL) THEN
    RETURN new;
  END IF;
  FOREACH v_key IN ARRAY ARRAY[
    'business_representative_name','business_representative_personal_number',
    'discount_months','notice_days'
  ] LOOP
    IF v_new->v_key IS DISTINCT FROM v_old->v_key THEN
      IF to_regprocedure('public.ediel_is_qualified_customer_record_transition_v1(text,jsonb,jsonb)') IS NOT NULL THEN
        EXECUTE 'SELECT public.ediel_is_qualified_customer_record_transition_v1($1,$2,$3)'
          INTO v_qualified USING tg_table_name, v_old, v_new;
      END IF;
      IF coalesce(v_qualified, false) THEN
        RETURN new;
      END IF;
      RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='signed_customer_contract_immutable:'||v_key;
    END IF;
  END LOOP;
  RETURN new;
END
$function$;

REVOKE ALL ON FUNCTION public.gridex_lock_signed_contract_document_facts_v1() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.gridex_lock_signed_contract_document_facts_v1() FROM anon, authenticated;

DROP TRIGGER IF EXISTS customer_contracts_lock_signed_document_facts ON public.customer_contracts;
CREATE TRIGGER customer_contracts_lock_signed_document_facts
  BEFORE UPDATE ON public.customer_contracts
  FOR EACH ROW
  WHEN (old.business_representative_name IS DISTINCT FROM new.business_representative_name
        OR old.business_representative_personal_number IS DISTINCT FROM new.business_representative_personal_number
        OR old.discount_months IS DISTINCT FROM new.discount_months
        OR old.notice_days IS DISTINCT FROM new.notice_days)
  EXECUTE FUNCTION public.gridex_lock_signed_contract_document_facts_v1();

COMMIT;
