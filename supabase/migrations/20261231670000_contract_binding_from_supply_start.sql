-- QB22 (owner decision 2026-12-20): the binding starts at the supply (delivery) start.
--
-- - The binding usually starts at the supply start, and its length is the contract's own
--   binding_months (several lengths per contract are supported; there is no binding in days
--   in the data model).
-- - Marker: customer_contracts.binding_start_basis. Every contract inserted after this
--   migration gets 'supply_start' (the guard stamps it on INSERT, whatever the writer sent);
--   it never changes afterwards. Existing rows keep NULL and are not corrected: no backfill,
--   no stored value changes.
-- - public.gridex_contract_binding_start_v1(contract): for 'supply_start' the actual or
--   confirmed supply start (actual_start_date, actual_start_at, confirmed_start_date,
--   confirmed_start_at, grid_owner_confirmed_start_at, ediel_confirmed_start_at), else the
--   planned or requested start (starts_at, expected_start_at, requested_start_date). For an
--   existing contract: starts_at, as the guard used before. Because the binding end is read
--   from the live start, it moves when activate_customer_supply_v1 records a later confirmed
--   start. public.gridex_contract_binding_ends_on_v1(contract) adds binding_months through
--   gridex_contract_binding_end_v1 (unchanged; same date N months later, never the
--   fullmakt's day-before rule). Mirrored by contractBindingStartOn/contractBindingEndsOn in
--   lib/customer-contracts/contractTerm.ts.
-- - The guard derives a fixed-term ends_at from that binding end, and re-derives it while the
--   contract is unsigned and its end is still the binding end. A signed contract's ends_at
--   stays frozen (Ediel retention lock); see the report.
--
-- Fail closed: the guard and both term functions must be the 20261219620000 bodies (prosrc
-- sha256) or this migration's post-image.
BEGIN;
SET LOCAL lock_timeout = '5s';

DO $binding_start_pre$
DECLARE
  body_hash text;
BEGIN
  SELECT encode(sha256(convert_to(p.prosrc,'UTF8')),'hex') INTO STRICT body_hash
  FROM pg_proc p
  WHERE p.oid='public.gridex_customer_contracts_auto_renew_guard()'::regprocedure;
  IF body_hash NOT IN (
    'cc359c00342ec0cdd1662fb3f7b1c9fd4e35b3aaf447945720a5cad165aadea4',
    '4afce59ae8ff487c602d5f7ad7affefdc3bb5de942e357b0aa4d34a85a0cf54c'
  ) THEN
    RAISE EXCEPTION 'binding_start_guard_preimage_changed:%', body_hash USING ERRCODE='55000';
  END IF;
  SELECT encode(sha256(convert_to(p.prosrc,'UTF8')),'hex') INTO STRICT body_hash
  FROM pg_proc p
  WHERE p.oid='public.gridex_contract_binding_end_v1(date,integer)'::regprocedure;
  IF body_hash <> 'e75df68578ff46a075ec9a20bac24227bb25415221f63c6c11f2238252ccfa38' THEN
    RAISE EXCEPTION 'binding_start_binding_end_changed:%', body_hash USING ERRCODE='55000';
  END IF;
  SELECT encode(sha256(convert_to(p.prosrc,'UTF8')),'hex') INTO STRICT body_hash
  FROM pg_proc p
  WHERE p.oid='public.gridex_contract_notice_period_end_v1(date,integer,integer)'::regprocedure;
  IF body_hash <> '138fde8106fc1abfa20a66a66810dab71027eca78791f10249909558e4ad1c7a' THEN
    RAISE EXCEPTION 'binding_start_notice_end_changed:%', body_hash USING ERRCODE='55000';
  END IF;
END
$binding_start_pre$;

-- No default while the column is added: existing rows stay NULL (not corrected).
ALTER TABLE public.customer_contracts ADD COLUMN IF NOT EXISTS binding_start_basis text;
ALTER TABLE public.customer_contracts ALTER COLUMN binding_start_basis SET DEFAULT 'supply_start';
COMMENT ON COLUMN public.customer_contracts.binding_start_basis IS
  'QB22: supply_start = the contract was created under the supply-start binding rule (binding starts at the actual or confirmed supply start, else the planned start). NULL = an existing contract from before migration 20261219670000, not corrected. Stamped on insert, never changed.';

DO $binding_start_constraint$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_constraint WHERE conrelid='public.customer_contracts'::regclass
                 AND conname='customer_contracts_binding_start_basis_check') THEN
    ALTER TABLE public.customer_contracts ADD CONSTRAINT customer_contracts_binding_start_basis_check
      CHECK (binding_start_basis IS NULL OR binding_start_basis = 'supply_start');
  END IF;
END
$binding_start_constraint$;

CREATE OR REPLACE FUNCTION public.gridex_contract_binding_start_v1(contract public.customer_contracts)
RETURNS date
LANGUAGE sql IMMUTABLE
SET search_path TO 'pg_catalog'
AS $body$
  SELECT CASE
    WHEN contract.binding_start_basis = 'supply_start' THEN coalesce(
      contract.actual_start_date, contract.actual_start_at,
      contract.confirmed_start_date, contract.confirmed_start_at,
      contract.grid_owner_confirmed_start_at, contract.ediel_confirmed_start_at,
      contract.starts_at, contract.expected_start_at, contract.requested_start_date)
    ELSE contract.starts_at
  END
$body$;
COMMENT ON FUNCTION public.gridex_contract_binding_start_v1(public.customer_contracts) IS
  'QB22: the day the binding starts. supply_start contracts: the actual or confirmed supply start, else the planned or requested start. Existing contracts: starts_at. Mirrored by contractBindingStartOn in lib/customer-contracts/contractTerm.ts.';

CREATE OR REPLACE FUNCTION public.gridex_contract_binding_ends_on_v1(contract public.customer_contracts)
RETURNS date
LANGUAGE sql IMMUTABLE
SET search_path TO 'pg_catalog'
AS $body$
  SELECT public.gridex_contract_binding_end_v1(
    public.gridex_contract_binding_start_v1(contract), contract.binding_months)
$body$;
COMMENT ON FUNCTION public.gridex_contract_binding_ends_on_v1(public.customer_contracts) IS
  'QB22: the binding end of a contract: its binding start plus its own binding_months. Not the contract end and not the fullmakt validity. Mirrored by contractBindingEndsOn in lib/customer-contracts/contractTerm.ts.';

REVOKE ALL ON FUNCTION public.gridex_contract_binding_start_v1(public.customer_contracts) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.gridex_contract_binding_ends_on_v1(public.customer_contracts) FROM PUBLIC, anon;
-- The guard runs as the writing role (service_role, authenticated, or a definer owner).
GRANT EXECUTE ON FUNCTION public.gridex_contract_binding_start_v1(public.customer_contracts) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.gridex_contract_binding_ends_on_v1(public.customer_contracts) TO authenticated, service_role;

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
  -- QB22 (owner decision 2026-12-20): every new contract binds from its supply start;
  -- an existing contract keeps its NULL marker and its stored values.
  if tg_op = 'INSERT' then
    new.binding_start_basis := 'supply_start';
  elsif new.binding_start_basis is distinct from old.binding_start_basis then
    raise exception using errcode = '55000', message = 'customer_contract_binding_start_basis_immutable';
  end if;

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
    -- QB22: an unsigned supply-start contract whose end is its binding end (fixed term)
    -- follows a moved supply start or binding length.
    if new.binding_start_basis = 'supply_start'
      and old.ends_at is not null and new.ends_at is not distinct from old.ends_at
      and old.termination_notice_date is null and new.termination_notice_date is null
      and not coalesce(old.auto_renew_enabled, false)
      and old.ends_at = public.gridex_contract_binding_ends_on_v1(old) then
      new.ends_at := null;
    end if;
  end if;

  -- AVT-037: one rule for the binding end and the notice-period end. QB22: the binding
  -- starts at gridex_contract_binding_start_v1 (starts_at for an existing contract).
  v_bound_until := public.gridex_contract_binding_end_v1(
    public.gridex_contract_binding_start_v1(new), nullif(v_binding_months, 0));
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

DO $binding_start_post$
BEGIN
  IF (
    SELECT encode(sha256(convert_to(p.prosrc,'UTF8')),'hex')
    FROM pg_proc p
    WHERE p.oid='public.gridex_customer_contracts_auto_renew_guard()'::regprocedure
  ) IS DISTINCT FROM '4afce59ae8ff487c602d5f7ad7affefdc3bb5de942e357b0aa4d34a85a0cf54c' THEN
    RAISE EXCEPTION 'binding_start_guard_postimage_changed' USING ERRCODE='55000';
  END IF;
END
$binding_start_post$;
COMMIT;
