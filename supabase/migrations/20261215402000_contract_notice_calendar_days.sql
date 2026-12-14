-- The production contract table uses timestamptz where staging uses date.
-- Keep civil dates unchanged. Resolve start instants in the Swedish calendar.
-- Patch only the pinned function definitions, preserving grants and triggers.
BEGIN;
SET LOCAL lock_timeout = '3s';

DO $calendar$
DECLARE
  command_oid constant regprocedure := 'public.gridex_record_customer_contract_event_v1(uuid,uuid,uuid,text,timestamptz,text,jsonb,uuid,timestamptz,text)'::regprocedure;
  guard_oid constant regprocedure := 'public.gridex_guard_customer_contract_termination_notice_v1()'::regprocedure;
  contract_day constant text := $expr$(case
      when pg_typeof(v_contract.termination_notice_date) = 'date'::regtype then v_contract.termination_notice_date::date
      else (v_contract.termination_notice_date::timestamptz at time zone 'Europe/Stockholm')::date end)$expr$;
  direct_day constant text := replace(contract_day, 'v_contract.', 'new.');
  command_sql text;
  guard_sql text;
BEGIN
  SELECT pg_get_functiondef(oid) INTO STRICT command_sql FROM pg_catalog.pg_proc
  WHERE oid = command_oid AND prosecdef
    AND encode(sha256(convert_to(prosrc, 'UTF8')), 'hex') = 'c825f433e9a1499377f4f85859fdd35853620b61fae7152148cf4e8f64e3c177';
  SELECT pg_get_functiondef(oid) INTO STRICT guard_sql FROM pg_catalog.pg_proc
  WHERE oid = guard_oid AND NOT prosecdef
    AND encode(sha256(convert_to(prosrc, 'UTF8')), 'hex') = 'afe1820e3424a55902a6ba54901f5c958050974ae2f3aa89381231151973f876';

  command_sql := replace(command_sql, 'coalesce(v_contract.actual_start_date, v_contract.starts_at)',
    $expr$coalesce(v_contract.actual_start_date, case
      when pg_typeof(v_contract.starts_at) = 'date'::regtype then v_contract.starts_at::date
      else (v_contract.starts_at::timestamptz at time zone 'Europe/Stockholm')::date end)$expr$);
  -- Keep the underlying instant intact. Compare and audit only its Stockholm day.
  command_sql := replace(command_sql, 'v_contract.termination_notice_date is distinct from',
    contract_day || ' is distinct from');
  command_sql := replace(command_sql, 'v_contract.termination_notice_date <> v_notice_date',
    contract_day || ' <> v_notice_date');
  command_sql := replace(command_sql, 'v_previous_notice_date := v_contract.termination_notice_date;',
    'v_previous_notice_date := ' || contract_day || ';');
  command_sql := replace(command_sql,
    $expr$'new_termination_notice_date', v_contract.termination_notice_date,$expr$,
    $expr$'new_termination_notice_date', $expr$ || contract_day || ',');

  -- A direct write may precede the first event. Preserve its original instant on replay.
  command_sql := replace(command_sql, 'set termination_notice_date = v_notice_date,',
    $expr$set termination_notice_date = case
          when v_notice_override then v_notice_date
          else coalesce(termination_notice_date, v_notice_date) end,$expr$);

  -- Never replace the raw old/new comparison protecting an existing value.
  guard_sql := replace(guard_sql, 'new.termination_notice_date < coalesce(',
    direct_day || ' < coalesce(');
  guard_sql := replace(guard_sql, 'or new.termination_notice_date' || chr(10),
    'or ' || direct_day || chr(10));
  guard_sql := replace(guard_sql, 'coalesce(new.actual_start_date, new.starts_at)',
    $expr$coalesce(new.actual_start_date, case
      when pg_typeof(new.starts_at) = 'date'::regtype then new.starts_at::date
      else (new.starts_at::timestamptz at time zone 'Europe/Stockholm')::date end)$expr$);
  EXECUTE command_sql;
  -- Match production UTC for implicit date-to-instant writes, scoped to this call only.
  EXECUTE format('ALTER FUNCTION %s SET timezone TO %L', command_oid, 'UTC');
  EXECUTE guard_sql;

  IF NOT EXISTS (
    SELECT FROM pg_catalog.pg_proc WHERE oid = command_oid AND prosecdef
      AND encode(sha256(convert_to(prosrc, 'UTF8')), 'hex') = 'e7b09b1162ba4ba1b979548d28852c8bf9007ffc38e02c1ef0994cd5741e081f'
  ) OR NOT EXISTS (
    SELECT FROM pg_catalog.pg_proc WHERE oid = guard_oid AND NOT prosecdef
      AND encode(sha256(convert_to(prosrc, 'UTF8')), 'hex') = '01be2a203a33b786deecbb0d109d6583f8adf051fe22ec3a470f913a98cbc262'
  ) THEN
    RAISE EXCEPTION 'contract_notice_calendar_result_mismatch';
  END IF;
END
$calendar$;
COMMIT;
