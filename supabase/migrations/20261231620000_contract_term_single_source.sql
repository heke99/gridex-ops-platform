-- AVT-015, AVT-016, AVT-037 (plan 20261219, section 4.5): the contract term from one source.
--
-- AVT-015: a customer contract may store its notice period in days
--   (customer_contracts.notice_days, 0..3650). Existing rows and every existing writer keep
--   notice_months; at most one unit is stored per row.
-- AVT-016: the binding is not the end date. gridex_customer_contracts_auto_renew_guard
--   derived ends_at = starts_at + binding_months for every unsigned row with a binding, so a
--   renewing contract got its binding end as its last day: the agreement PDF printed
--   "Avtalet gäller till och med <bindningens slut>", billing coverage
--   (lib/billing/underlayContractCoverage.ts, billingGate) and the contract billing cap
--   (gridex_billing_source.contract_last_billing_day_v1) treated it as fixed-term, and the
--   fixed-price binding review (OPS-1811B-17) never ran. Now ends_at is derived from the
--   binding only for a fixed-term contract (binding with auto_renew_enabled = false). A
--   registered notice still ends the contract at the latest of ends_at, the binding end and
--   the notice-period end, as before.
-- AVT-037: the binding end and the notice-period end are computed by
--   public.gridex_contract_binding_end_v1 and public.gridex_contract_notice_period_end_v1
--   (calendar dates, no session time zone); the trigger uses them and
--   lib/customer-contracts/contractTerm.ts mirrors them (same vectors in
--   __tests__/contract-term-single-source-sql.test.ts).
--
-- Existing data: no row is changed. Signed rows are frozen by the trigger and unsigned rows
-- keep their stored ends_at until they are edited. Renewing contracts that already carry a
-- binding-derived ends_at are listed by the dry-run query in the report for a separate,
-- owner-approved correction (plan section 9).
--
-- Fail closed: the guard body must be the 20261028091248 body (prosrc sha256) or this
-- migration's post-image.
BEGIN;
SET LOCAL lock_timeout = '5s';

DO $contract_term_pre$
DECLARE
  body_hash text;
BEGIN
  SELECT encode(sha256(convert_to(p.prosrc,'UTF8')),'hex') INTO STRICT body_hash
  FROM pg_proc p
  WHERE p.oid='public.gridex_customer_contracts_auto_renew_guard()'::regprocedure;
  IF body_hash NOT IN (
    'c9dab3134b805f248d3be5318d002b59ed7713a362f0c40755d8a0708b9c7c78',
    'cc359c00342ec0cdd1662fb3f7b1c9fd4e35b3aaf447945720a5cad165aadea4'
  ) THEN
    RAISE EXCEPTION 'contract_term_guard_preimage_changed:%', body_hash USING ERRCODE='55000';
  END IF;
END
$contract_term_pre$;

ALTER TABLE public.customer_contracts ADD COLUMN IF NOT EXISTS notice_days integer;
COMMENT ON COLUMN public.customer_contracts.notice_days IS
  'AVT-015: the notice period in days. NULL when the notice period is stored in notice_months (or not at all). At most one of notice_days and notice_months is set.';

DO $contract_term_constraints$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_constraint WHERE conrelid='public.customer_contracts'::regclass
                 AND conname='customer_contracts_notice_days_range_check') THEN
    ALTER TABLE public.customer_contracts ADD CONSTRAINT customer_contracts_notice_days_range_check
      CHECK (notice_days IS NULL OR notice_days BETWEEN 0 AND 3650);
  END IF;
  IF NOT EXISTS (SELECT FROM pg_constraint WHERE conrelid='public.customer_contracts'::regclass
                 AND conname='customer_contracts_notice_one_unit_check') THEN
    ALTER TABLE public.customer_contracts ADD CONSTRAINT customer_contracts_notice_one_unit_check
      CHECK (notice_days IS NULL OR notice_months IS NULL);
  END IF;
END
$contract_term_constraints$;

CREATE OR REPLACE FUNCTION public.gridex_contract_binding_end_v1(p_start date, p_binding_months integer)
RETURNS date
LANGUAGE sql IMMUTABLE
SET search_path TO 'pg_catalog'
AS $body$
  SELECT CASE
    WHEN p_start IS NULL OR p_binding_months IS NULL OR p_binding_months <= 0 THEN NULL
    ELSE (p_start + make_interval(months => p_binding_months))::date
  END
$body$;
COMMENT ON FUNCTION public.gridex_contract_binding_end_v1(date,integer) IS
  'AVT-016/AVT-037: the binding end, binding_months calendar months after the start (day clamped to the month end). Not the contract end date. Mirrored by contractBindingEnd in lib/customer-contracts/contractTerm.ts.';

CREATE OR REPLACE FUNCTION public.gridex_contract_notice_period_end_v1(
  p_notice_on date, p_notice_days integer, p_notice_months integer)
RETURNS date
LANGUAGE sql IMMUTABLE
SET search_path TO 'pg_catalog'
AS $body$
  SELECT CASE
    WHEN p_notice_on IS NULL THEN NULL
    WHEN p_notice_days IS NOT NULL AND p_notice_days BETWEEN 0 AND 3650 THEN p_notice_on + p_notice_days
    WHEN p_notice_months IS NOT NULL AND p_notice_months >= 0
      THEN (p_notice_on + make_interval(months => p_notice_months))::date
    ELSE p_notice_on
  END
$body$;
COMMENT ON FUNCTION public.gridex_contract_notice_period_end_v1(date,integer,integer) IS
  'AVT-015/AVT-037: the notice-period end; days win over months. Mirrored by noticePeriodEnd in lib/customer-contracts/contractTerm.ts.';

REVOKE ALL ON FUNCTION public.gridex_contract_binding_end_v1(date,integer) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.gridex_contract_notice_period_end_v1(date,integer,integer) FROM PUBLIC, anon;
-- The guard runs as the inserting role (service_role, authenticated, or a definer owner).
GRANT EXECUTE ON FUNCTION public.gridex_contract_binding_end_v1(date,integer) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.gridex_contract_notice_period_end_v1(date,integer,integer) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.gridex_customer_contracts_auto_renew_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public','auth','extensions'
AS $function$
declare
  v_binding_months integer;
  v_auto_renew_months integer;
  v_bound_until date;
  v_notice_until date;
begin
  v_binding_months := coalesce(new.binding_months, 0);
  v_auto_renew_months := coalesce(new.auto_renew_term_months, new.binding_months);

  if new.auto_renew_enabled and (v_auto_renew_months is null or v_auto_renew_months <= 0) then
    raise exception 'auto_renew_term_months or binding_months must be set when auto_renew_enabled=true';
  end if;

  if new.termination_reason is not null and new.termination_notice_date is null then
    raise exception 'termination_notice_date is required when termination_reason is set';
  end if;

  -- Agreement evidence and withdrawal/termination notice may legitimately be
  -- recorded before a future supply start date. starts_at is a delivery date,
  -- not an agreement timestamp.

  -- The canonical state machine validates delivered operation using the
  -- operational actual_start_date. Signed commercial starts_at stays frozen.
  -- A pre-delivery termination legitimately has no delivered start date.
  if new.status = 'active' and new.actual_start_date is null then
    raise exception 'actual_start_date is required when status is active';
  end if;

  if new.green_fee_mode = 'none' and coalesce(new.green_fee_value, 0) <> 0 then
    raise exception 'green_fee_value must be null or 0 when green_fee_mode = none';
  end if;

  if new.starts_at is not null and new.ends_at is not null and new.ends_at < new.starts_at then
    raise exception 'ends_at cannot be earlier than starts_at';
  end if;

  -- Binding/notice effects after signing belong to operational supply periods.
  -- Do not derive a new frozen commercial end date after the signed-row guard.
  if tg_op = 'UPDATE' then
    if old.status in ('signed','active','terminated','cancelled','expired')
      or old.signed_at is not null or old.locked_at is not null then
      return new;
    end if;
  end if;

  -- AVT-037: one rule for the binding end and the notice-period end.
  v_bound_until := public.gridex_contract_binding_end_v1(new.starts_at, nullif(v_binding_months, 0));
  -- As before, a notice without a positive notice period derives no end here.
  v_notice_until := case when coalesce(new.notice_days, 0) > 0 or coalesce(new.notice_months, 0) > 0
    then public.gridex_contract_notice_period_end_v1(
      new.termination_notice_date, nullif(new.notice_days, 0), new.notice_months) end;

  -- AVT-016: the binding end is the contract's last day only for a fixed term
  -- (binding without automatic renewal) or once a notice has been registered.
  if new.ends_at is null then
    if new.termination_notice_date is not null then
      new.ends_at := greatest(v_bound_until, v_notice_until);
    elsif not coalesce(new.auto_renew_enabled, false) then
      new.ends_at := v_bound_until;
    end if;
  elsif new.termination_notice_date is not null then
    new.ends_at := greatest(new.ends_at, v_bound_until, v_notice_until);
  end if;

  if new.status in ('terminated', 'expired') and new.ends_at is null then
    new.ends_at := greatest(v_bound_until, v_notice_until, new.starts_at);
  end if;

  if new.starts_at is not null and new.ends_at is not null and new.ends_at < new.starts_at then
    raise exception 'ends_at cannot be earlier than starts_at';
  end if;

  return new;
end;
$function$;

DO $contract_term_post$
BEGIN
  IF (
    SELECT encode(sha256(convert_to(p.prosrc,'UTF8')),'hex')
    FROM pg_proc p
    WHERE p.oid='public.gridex_customer_contracts_auto_renew_guard()'::regprocedure
  ) IS DISTINCT FROM 'cc359c00342ec0cdd1662fb3f7b1c9fd4e35b3aaf447945720a5cad165aadea4' THEN
    RAISE EXCEPTION 'contract_term_guard_postimage_changed' USING ERRCODE='55000';
  END IF;
END
$contract_term_post$;
COMMIT;
