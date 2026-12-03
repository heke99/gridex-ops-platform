-- OPS-1711-45: the scheduled activation sweep selected the oldest due accepted
-- switches with a fixed limit. A definitive block (for example a closed site)
-- returned 'blocked' without leaving the selection, so a large older group could
-- fill every run and delay later due switches, also across companies.
--
-- * A blocked result is held for review until the request row changes or the
--   review window (24 h) expires; a failed attempt is retried after 15 minutes;
--   'waiting' is retried on the next Stockholm market date.
-- * Selection is round-robin per company, oldest due first within a company.
-- * The result also reports held work and the oldest due date.
-- Activation semantics (gridex_finalize_supplier_switch_activation) are unchanged.

CREATE SCHEMA IF NOT EXISTS gridex_switch_activation_sweep;
REVOKE ALL ON SCHEMA gridex_switch_activation_sweep FROM PUBLIC, anon, authenticated, service_role;

CREATE TABLE gridex_switch_activation_sweep.holds (
  request_id uuid PRIMARY KEY REFERENCES public.supplier_switch_requests(id) ON DELETE CASCADE,
  company_id uuid NOT NULL,
  kind text NOT NULL CHECK (kind IN ('review', 'retry')),
  reason_code text NOT NULL,
  request_fingerprint text NOT NULL CHECK (request_fingerprint ~ '^[0-9a-f]{32}$'),
  held_until timestamptz NOT NULL,
  attempts integer NOT NULL DEFAULT 1 CHECK (attempts >= 1),
  first_held_at timestamptz NOT NULL DEFAULT now(),
  last_held_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX holds_company_idx ON gridex_switch_activation_sweep.holds (company_id, held_until);
REVOKE ALL ON TABLE gridex_switch_activation_sweep.holds FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION gridex_switch_activation_sweep.hold_v1(
  p_request_id uuid, p_company_id uuid, p_kind text, p_reason text, p_fingerprint text, p_until timestamptz
) RETURNS void
LANGUAGE sql
SET search_path TO ''
AS $hold$
  INSERT INTO gridex_switch_activation_sweep.holds AS h
    (request_id, company_id, kind, reason_code, request_fingerprint, held_until)
  VALUES (p_request_id, p_company_id, p_kind, p_reason, p_fingerprint, p_until)
  ON CONFLICT (request_id) DO UPDATE
    SET company_id = excluded.company_id, kind = excluded.kind, reason_code = excluded.reason_code,
        request_fingerprint = excluded.request_fingerprint, held_until = excluded.held_until,
        attempts = h.attempts + 1, last_held_at = now();
$hold$;
REVOKE ALL ON FUNCTION gridex_switch_activation_sweep.hold_v1(uuid, uuid, text, text, text, timestamptz)
  FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.gridex_process_ready_supplier_switch_activations(p_actor_user_id uuid, p_limit integer DEFAULT 50) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_limit integer := least(greatest(coalesce(p_limit, 50), 1), 100);
  v_market_date date := (now() at time zone 'Europe/Stockholm')::date;
  v_next_market_start timestamptz := ((v_market_date + 1)::timestamp at time zone 'Europe/Stockholm');
  v_row record;
  v_activation jsonb;
  v_status text;
  v_error text;
  v_activated integer := 0;
  v_already_completed integer := 0;
  v_waiting integer := 0;
  v_blocked integer := 0;
  v_failed integer := 0;
  v_scanned integer := 0;
  v_held integer := 0;
  v_oldest_due date;
  v_failures jsonb := '[]'::jsonb;
  v_activated_customers jsonb := '[]'::jsonb;
begin
  if p_actor_user_id is null then
    raise exception 'supplier_switch_activation_actor_required';
  end if;

  select count(*) filter (where h.request_id is not null), min(d.due_date)
    into v_held, v_oldest_due
  from (
    select r.id, coalesce(r.confirmed_start_date, r.requested_start_date) as due_date,
           md5(to_jsonb(r)::text) as fingerprint
    from public.supplier_switch_requests r
    where r.status = 'accepted'
      and r.company_id is not null
      and r.inbound_z04_message_id is not null
      and coalesce(r.confirmed_start_date, r.requested_start_date) is not null
      and coalesce(r.confirmed_start_date, r.requested_start_date) <= v_market_date
  ) d
  left join gridex_switch_activation_sweep.holds h
    on h.request_id = d.id and h.held_until > now() and h.request_fingerprint = d.fingerprint;

  for v_row in
    with due as (
      select
        r.id,
        r.company_id,
        r.customer_id,
        coalesce(r.confirmed_start_date, r.requested_start_date) as due_date,
        r.created_at,
        md5(to_jsonb(r)::text) as fingerprint
      from public.supplier_switch_requests r
      where r.status = 'accepted'
        and r.company_id is not null
        and r.inbound_z04_message_id is not null
        and coalesce(r.confirmed_start_date, r.requested_start_date) is not null
        and coalesce(r.confirmed_start_date, r.requested_start_date) <= v_market_date
    ), runnable as (
      select due.*,
             row_number() over (partition by due.company_id order by due.due_date, due.created_at, due.id) as company_rank
      from due
      where not exists (
        select from gridex_switch_activation_sweep.holds h
        where h.request_id = due.id and h.held_until > now() and h.request_fingerprint = due.fingerprint
      )
    )
    select runnable.id, runnable.company_id, runnable.customer_id, runnable.fingerprint
    from runnable
    order by runnable.company_rank, runnable.due_date, runnable.created_at, runnable.id
    limit v_limit
  loop
    v_scanned := v_scanned + 1;
    v_status := null;
    v_error := null;

    begin
      v_activation := public.gridex_finalize_supplier_switch_activation(
        v_row.company_id,
        v_row.id,
        p_actor_user_id
      );
      v_status := coalesce(v_activation->>'status', 'unknown');
    exception when others then
      v_status := 'exception';
      v_error := sqlerrm;
    end;

    if v_status = 'activated' then
      v_activated := v_activated + 1;
      if not (v_activated_customers @> jsonb_build_array(v_row.customer_id::text)) then
        v_activated_customers := v_activated_customers || jsonb_build_array(v_row.customer_id::text);
      end if;
      delete from gridex_switch_activation_sweep.holds where request_id = v_row.id;
    elsif v_status = 'already_completed' then
      v_already_completed := v_already_completed + 1;
      delete from gridex_switch_activation_sweep.holds where request_id = v_row.id;
    elsif v_status = 'waiting' then
      v_waiting := v_waiting + 1;
      perform gridex_switch_activation_sweep.hold_v1(v_row.id, v_row.company_id, 'retry',
        coalesce(v_activation->>'reason_code', 'supplier_switch_activation_waiting'), v_row.fingerprint, v_next_market_start);
    elsif v_status = 'blocked' then
      v_blocked := v_blocked + 1;
      v_failures := v_failures || jsonb_build_array(jsonb_build_object(
        'requestId', v_row.id,
        'companyId', v_row.company_id,
        'code', coalesce(v_activation->>'reason_code', 'supplier_switch_activation_blocked')
      ));
      perform gridex_switch_activation_sweep.hold_v1(v_row.id, v_row.company_id, 'review',
        coalesce(v_activation->>'reason_code', 'supplier_switch_activation_blocked'), v_row.fingerprint, now() + interval '24 hours');
    elsif v_status = 'exception' then
      v_failed := v_failed + 1;
      v_failures := v_failures || jsonb_build_array(jsonb_build_object(
        'requestId', v_row.id,
        'companyId', v_row.company_id,
        'code', 'supplier_switch_activation_failed',
        'message', v_error
      ));
      perform gridex_switch_activation_sweep.hold_v1(v_row.id, v_row.company_id, 'retry',
        'supplier_switch_activation_failed', v_row.fingerprint, now() + interval '15 minutes');
    else
      v_failed := v_failed + 1;
      v_failures := v_failures || jsonb_build_array(jsonb_build_object(
        'requestId', v_row.id,
        'companyId', v_row.company_id,
        'code', coalesce(v_activation->>'reason_code', 'supplier_switch_activation_unexpected_result'),
        'status', v_status
      ));
      perform gridex_switch_activation_sweep.hold_v1(v_row.id, v_row.company_id, 'review',
        coalesce(v_activation->>'reason_code', 'supplier_switch_activation_unexpected_result'), v_row.fingerprint, now() + interval '24 hours');
    end if;
  end loop;

  return jsonb_build_object(
    'marketDate', v_market_date,
    'scanned', v_scanned,
    'ready', v_scanned,
    'activated', v_activated,
    'alreadyCompleted', v_already_completed,
    'waiting', v_waiting,
    'blocked', v_blocked,
    'failed', v_failed,
    'failures', v_failures,
    'activatedCustomerIds', v_activated_customers,
    'held', v_held,
    'oldestDueDate', v_oldest_due
  );
end;
$$;

REVOKE ALL ON FUNCTION public.gridex_process_ready_supplier_switch_activations(uuid, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_process_ready_supplier_switch_activations(uuid, integer) TO service_role;
