-- r443, ägarbeslut 2026-12-21: ett avtal som arkiveras (status cancelled) efter att
-- kunden sagt upp det räknas bara som uppsägning i statistiken, inte som avvisat eller
-- avbrutet. Inget befintligt fält bevisade att kundens uppsägning fanns före arkiveringen:
-- termination_notice_date skrivs också av arkivering, flytt, leveransslut och beslut.
-- Framåtmigrering:
-- - ny kolumn termination_notice_received_at, första tidpunkten då kundens uppsägning
--   (händelsen termination_notice_received) registrerades. Bara den grenen sätter den;
--   första vinner, även vid en granskad korrigering (override) av uppsägningsdagen;
-- - gridex_record_customer_contract_event_v1 är identisk med supabase/schema.sql utöver
--   den raden. search_path, grants, RLS och kommentar är oförändrade (CREATE OR REPLACE
--   behåller ACL och kommentar; grants upprepas exakt);
-- - backfill: tidigaste happened_at för avtalets termination_notice_received-händelser i
--   samma bolag och för samma kund, bara där kolumnen är NULL. Gallrade (tombstoned)
--   avtal hoppas över; deras rader får inte ändras.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

ALTER TABLE public.customer_contracts ADD COLUMN IF NOT EXISTS termination_notice_received_at timestamptz;

COMMENT ON COLUMN public.customer_contracts.termination_notice_received_at IS 'First instant a customer termination notice (termination_notice_received) was recorded. Set only by gridex_record_customer_contract_event_v1; archiving or other closes never set it.';

-- Ersätt bara den fångade kroppen (schema.sql, prosrc e7b09b11…) eller kör om på
-- denna migrerings resultat (1a42e021…); annars har kommandot drivit och stoppas här.
DO $pin$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_proc
    WHERE oid = 'public.gridex_record_customer_contract_event_v1(uuid,uuid,uuid,text,timestamptz,text,jsonb,uuid,timestamptz,text)'::regprocedure
      AND prosecdef
      AND encode(sha256(convert_to(prosrc, 'UTF8')), 'hex') IN (
        'e7b09b1162ba4ba1b979548d28852c8bf9007ffc38e02c1ef0994cd5741e081f',
        '1a42e0215371a262867e75f08134712a97e9e0f9f8f9e1f2d998194fbe35cadb')
  ) THEN
    RAISE EXCEPTION 'termination_notice_received_at_prerequisite_changed' USING ERRCODE = '55000';
  END IF;
END
$pin$;

CREATE OR REPLACE FUNCTION public.gridex_record_customer_contract_event_v1(p_company_id uuid, p_customer_contract_id uuid, p_customer_id uuid, p_event_type text, p_happened_at timestamp with time zone DEFAULT now(), p_note text DEFAULT NULL::text, p_metadata jsonb DEFAULT '{}'::jsonb, p_actor_user_id uuid DEFAULT NULL::uuid, p_derived_ends_at timestamp with time zone DEFAULT NULL::timestamp with time zone, p_idempotency_key text DEFAULT NULL::text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'extensions', 'pg_catalog', 'pg_temp'
    SET "TimeZone" TO 'UTC'
    AS $$
declare
  v_contract public.customer_contracts%rowtype;
  v_event public.customer_contract_events%rowtype;
  v_previous_status text;
  v_new_status text;
  v_domain_event_id uuid;
  v_notice_receipt jsonb;
  v_notice_date date := (p_happened_at at time zone 'Europe/Stockholm')::date;
  v_notice_override boolean := false;
  v_notice_override_reason text;
  v_notice_audit jsonb;
  v_previous_notice_date date;
  v_previous_ended_at timestamptz;
  v_idempotency_key text := coalesce(
    nullif(btrim(p_idempotency_key), ''),
    encode(digest(
      concat_ws(
        ':',
        p_company_id,
        p_customer_contract_id,
        p_event_type,
        p_happened_at,
        coalesce(p_note, '')
      ),
      'sha256'
    ), 'hex')
  );
begin
  if auth.role() <> 'service_role' then
    raise exception using
      errcode = '42501',
      message = 'customer_contract_event_service_role_required';
  end if;
  if p_company_id is null
     or p_customer_contract_id is null
     or p_customer_id is null
     or p_event_type not in (
       'created', 'signature_requested', 'signature_failed',
       'signature_retry_requested', 'signed', 'activated', 'updated',
       'termination_notice_received', 'terminated', 'cancelled', 'note'
     ) then
    raise exception using
      errcode = '22023',
      message = 'customer_contract_event_payload_invalid';
  end if;

  perform pg_advisory_xact_lock(
    hashtextextended(p_company_id::text || ':' || p_customer_contract_id::text, 0)
  );
  select *
  into v_contract
  from public.customer_contracts contract
  where contract.id = p_customer_contract_id
    and contract.company_id = p_company_id
    and contract.customer_id = p_customer_id
  for update;
  if not found then
    raise exception using
      errcode = 'P0002',
      message = 'customer_contract_not_found_for_tenant';
  end if;

  select *
  into v_event
  from public.customer_contract_events event
  where event.company_id = p_company_id
    and event.customer_contract_id = p_customer_contract_id
    and event.metadata->>'idempotency_key' = v_idempotency_key
  order by event.created_at
  limit 1;
  if found then
    select jsonb_build_object('noticeReceivedOn', receipt.notice_received_on, 'plannedContractEndOn', receipt.planned_contract_end_on)
      into v_notice_receipt
    from gridex_contract_notice_receipts.receipts receipt
    where receipt.event_id=v_event.id and receipt.company_id=p_company_id
      and receipt.customer_id=p_customer_id and receipt.contract_id=p_customer_contract_id;
    return jsonb_build_object(
      'event', to_jsonb(v_event),
      'contract_status', v_contract.status,
      'existing', true
    ) || case when v_notice_receipt is null then '{}'::jsonb
      else jsonb_build_object('terminationNotice',v_notice_receipt) end;
  end if;

  if p_event_type in ('termination_notice_received', 'terminated', 'cancelled') then
    v_notice_override := coalesce(p_metadata->>'override', '') = 'true';
    v_notice_override_reason := nullif(btrim(coalesce(p_metadata->>'override_reason', '')), '');
    if v_notice_override and v_notice_override_reason is null then
      raise exception using
        errcode = '22023',
        message = 'termination_notice_override_reason_required';
    end if;
  end if;
  if p_event_type = 'termination_notice_received' then
    if v_notice_date < coalesce(v_contract.actual_start_date, case
      when pg_typeof(v_contract.starts_at) = 'date'::regtype then v_contract.starts_at::date
      else (v_contract.starts_at::timestamptz at time zone 'Europe/Stockholm')::date end)
       or v_notice_date < (v_contract.signed_at at time zone 'Europe/Stockholm')::date then
      raise exception using
        errcode = '23514',
        message = 'termination_notice_before_contract_start';
    end if;
    if v_notice_override
       and (case
      when pg_typeof(v_contract.termination_notice_date) = 'date'::regtype then v_contract.termination_notice_date::date
      else (v_contract.termination_notice_date::timestamptz at time zone 'Europe/Stockholm')::date end) is distinct from v_notice_date
       and v_contract.ended_at is not null
       and v_contract.status not in ('terminated', 'cancelled', 'expired')
       and p_derived_ends_at is null then
      -- Never keep an end derived from the replaced notice date. A final
      -- contract keeps its actual end (20261124030200) and needs none.
      raise exception using
        errcode = '22023',
        message = 'termination_notice_override_ends_at_required';
    end if;
    if v_contract.termination_notice_date is not null and not v_notice_override then
      if (case
      when pg_typeof(v_contract.termination_notice_date) = 'date'::regtype then v_contract.termination_notice_date::date
      else (v_contract.termination_notice_date::timestamptz at time zone 'Europe/Stockholm')::date end) <> v_notice_date then
        raise exception using
          errcode = '23514',
          message = 'termination_notice_already_recorded';
      end if;
      select *
      into v_event
      from public.customer_contract_events event
      where event.company_id = p_company_id
        and event.customer_contract_id = p_customer_contract_id
        and event.customer_id = p_customer_id
        and event.event_type = 'termination_notice_received'
        and (event.happened_at at time zone 'Europe/Stockholm')::date = v_notice_date
      order by event.created_at
      limit 1;
      if found then
        select jsonb_build_object('noticeReceivedOn', receipt.notice_received_on, 'plannedContractEndOn', receipt.planned_contract_end_on)
          into v_notice_receipt
        from gridex_contract_notice_receipts.receipts receipt
        where receipt.event_id=v_event.id and receipt.company_id=p_company_id
          and receipt.customer_id=p_customer_id and receipt.contract_id=p_customer_contract_id;
        return jsonb_build_object(
          'event', to_jsonb(v_event),
          'contract_status', v_contract.status,
          'existing', true
        ) || case when v_notice_receipt is null then '{}'::jsonb
          else jsonb_build_object('terminationNotice',v_notice_receipt) end;
      end if;
    end if;
  end if;

  v_previous_status := v_contract.status;
  v_new_status := v_contract.status;

  if p_event_type = 'signature_failed' then
    if v_contract.status <> 'pending_signature' then
      raise exception using
        errcode = '23514',
        message = 'signature_failure_requires_pending_signature';
    end if;
    v_new_status := 'signature_failed';
    update public.customer_contracts contract
    set status = v_new_status,
        lifecycle_stage = 'agreement_ready',
        metadata = coalesce(contract.metadata, '{}'::jsonb)
          || coalesce(p_metadata, '{}'::jsonb)
          || jsonb_build_object(
            'signature_status', 'failed',
            'signature_failed_at', p_happened_at,
            'recoverable_by_new_signature_attempt', true
          ),
        updated_by = p_actor_user_id,
        updated_at = now()
    where contract.id = p_customer_contract_id
      and contract.company_id = p_company_id;
  elsif p_event_type = 'signature_retry_requested' then
    if v_contract.status <> 'signature_failed' then
      raise exception using
        errcode = '23514',
        message = 'signature_retry_requires_signature_failed';
    end if;
    v_new_status := 'pending_signature';
    update public.customer_contracts contract
    set status = v_new_status,
        metadata = coalesce(contract.metadata, '{}'::jsonb)
          || coalesce(p_metadata, '{}'::jsonb)
          || jsonb_build_object(
            'signature_status', 'pending',
            'signature_retry_requested_at', p_happened_at,
            'recoverable_by_new_signature_attempt', false
          ),
        updated_by = p_actor_user_id,
        updated_at = now()
    where contract.id = p_customer_contract_id
      and contract.company_id = p_company_id;
  elsif p_event_type = 'signed' then
    -- Only the canonical signature finalizer may transition a contract to
    -- signed. This event merely records that already-committed evidence.
    if v_contract.status <> 'signed'
       or v_contract.signed_at is null
       or v_contract.locked_at is null
       or nullif(v_contract.signature_snapshot_sha256, '') is null
       or v_contract.contract_publication_version_id is null
       or v_contract.contract_product_version_id is null
       or v_contract.legal_bundle_version_id is null
       or v_contract.contract_price_snapshot_id is null then
      raise exception using
        errcode = '23514',
        message = 'signed_event_requires_canonical_signature_evidence';
    end if;
  elsif p_event_type = 'activated' then
    -- Supply activation is a larger atomic graph and must use its dedicated
    -- command, which also writes the supply period and switch confirmation.
    raise exception using
      errcode = '23514',
      message = 'use_gridex_activate_customer_supply_v1';
  elsif p_event_type in ('terminated', 'cancelled') then
    v_new_status := case
      when p_event_type = 'terminated' then 'terminated'
      else 'cancelled'
    end;
    v_previous_notice_date := (case
      when pg_typeof(v_contract.termination_notice_date) = 'date'::regtype then v_contract.termination_notice_date::date
      else (v_contract.termination_notice_date::timestamptz at time zone 'Europe/Stockholm')::date end);
    v_previous_ended_at := v_contract.ended_at;
    perform set_config('gridex.contract_event_writer', 'on', true);
    update public.customer_contracts
    set status = v_new_status,
        ended_at = coalesce(
          nullif(p_metadata->>'ended_at', '')::timestamptz,
          nullif(p_metadata->>'ends_at', '')::timestamptz,
          p_happened_at,
          ended_at
        ),
        -- Lifecycle close, supply end and archive pass today's date; a
        -- recorded notice is kept silently unless explicitly overridden.
        termination_notice_date = case
          when v_notice_override then coalesce(
            (nullif(p_metadata->>'termination_notice_date', '')::timestamptz
              at time zone 'Europe/Stockholm')::date,
            termination_notice_date
          )
          else coalesce(
            termination_notice_date,
            (nullif(p_metadata->>'termination_notice_date', '')::timestamptz
              at time zone 'Europe/Stockholm')::date
          )
        end,
        termination_reason = coalesce(
          nullif(p_metadata->>'termination_reason', ''),
          termination_reason
        ),
        withdrawal_requested_at = coalesce(
          nullif(p_metadata->>'withdrawal_requested_at', '')::timestamptz,
          withdrawal_requested_at
        ),
        rejected_reason = coalesce(
          nullif(p_metadata->>'rejected_reason', ''),
          rejected_reason
        ),
        status_reason_code = coalesce(
          nullif(p_metadata->>'reason_code', ''),
          status_reason_code,
          p_event_type
        ),
        metadata = coalesce(metadata, '{}'::jsonb)
          || jsonb_build_object(
            'status_reason_code',
            nullif(p_metadata->>'reason_code', '')
          ),
        updated_by = p_actor_user_id,
        updated_at = now()
    where id = p_customer_contract_id
      and company_id = p_company_id
    returning termination_notice_date, ended_at
    into v_contract.termination_notice_date, v_contract.ended_at;
    perform set_config('gridex.contract_event_writer', '', true);
    if v_notice_override
       and (case
      when pg_typeof(v_contract.termination_notice_date) = 'date'::regtype then v_contract.termination_notice_date::date
      else (v_contract.termination_notice_date::timestamptz at time zone 'Europe/Stockholm')::date end) is distinct from v_previous_notice_date then
      v_notice_audit := jsonb_build_object(
        'reason', v_notice_override_reason,
        'previous_termination_notice_date', v_previous_notice_date,
        'previous_ended_at', v_previous_ended_at,
        'new_termination_notice_date', (case
      when pg_typeof(v_contract.termination_notice_date) = 'date'::regtype then v_contract.termination_notice_date::date
      else (v_contract.termination_notice_date::timestamptz at time zone 'Europe/Stockholm')::date end),
        'new_ended_at', v_contract.ended_at
      );
    end if;
  elsif p_event_type = 'termination_notice_received' then
    v_previous_notice_date := (case
      when pg_typeof(v_contract.termination_notice_date) = 'date'::regtype then v_contract.termination_notice_date::date
      else (v_contract.termination_notice_date::timestamptz at time zone 'Europe/Stockholm')::date end);
    v_previous_ended_at := v_contract.ended_at;
    perform set_config('gridex.contract_event_writer', 'on', true);
    update public.customer_contracts
    set termination_notice_date = case
          when v_notice_override then v_notice_date
          else coalesce(termination_notice_date, v_notice_date) end,
        termination_notice_received_at = coalesce(termination_notice_received_at, p_happened_at),
        ended_at = case when v_contract.status in ('terminated', 'cancelled', 'expired')
          then ended_at else coalesce(p_derived_ends_at, ended_at) end,
        updated_by = p_actor_user_id,
        updated_at = now()
    where id = p_customer_contract_id
      and company_id = p_company_id
    returning termination_notice_date, ended_at
    into v_contract.termination_notice_date, v_contract.ended_at;
    perform set_config('gridex.contract_event_writer', '', true);
    if v_notice_override then
      v_notice_audit := jsonb_build_object(
        'reason', v_notice_override_reason,
        'previous_termination_notice_date', v_previous_notice_date,
        'previous_ended_at', v_previous_ended_at,
        'new_termination_notice_date', (case
      when pg_typeof(v_contract.termination_notice_date) = 'date'::regtype then v_contract.termination_notice_date::date
      else (v_contract.termination_notice_date::timestamptz at time zone 'Europe/Stockholm')::date end),
        'new_ended_at', v_contract.ended_at
      );
    end if;
  end if;

  insert into public.customer_contract_events(
    company_id,
    customer_contract_id,
    customer_id,
    event_type,
    happened_at,
    note,
    metadata,
    actor_user_id
  ) values (
    p_company_id,
    p_customer_contract_id,
    p_customer_id,
    p_event_type,
    p_happened_at,
    p_note,
    coalesce(p_metadata, '{}'::jsonb)
      || jsonb_build_object('idempotency_key', v_idempotency_key)
      || case
        when v_notice_audit is null then '{}'::jsonb
        else jsonb_build_object('termination_notice_override', v_notice_audit)
      end,
    p_actor_user_id
  )
  returning * into v_event;

  if p_event_type='termination_notice_received' and isfinite(p_happened_at) then
    insert into gridex_contract_notice_receipts.receipts(
      event_id,company_id,customer_id,contract_id,notice_received_on,planned_contract_end_on,stored_ended_at
    )
    values (
      v_event.id,p_company_id,p_customer_id,p_customer_contract_id,
      (p_happened_at at time zone 'Europe/Stockholm')::date,
      case when v_contract.status not in ('terminated', 'cancelled', 'expired')
        and v_contract.ends_at is null and isfinite(p_derived_ends_at)
        and (p_derived_ends_at at time zone 'Europe/Stockholm')::date >= (p_happened_at at time zone 'Europe/Stockholm')::date
        then (p_derived_ends_at at time zone 'Europe/Stockholm')::date end,
      p_derived_ends_at
    )
    returning jsonb_build_object('noticeReceivedOn',notice_received_on,'plannedContractEndOn',planned_contract_end_on)
      into v_notice_receipt;
  end if;

  insert into public.domain_events(
    company_id,
    event_type,
    aggregate_type,
    aggregate_id,
    actor_user_id,
    source,
    idempotency_key,
    payload
  ) values (
    p_company_id,
    'contract.event.recorded',
    'customer_contract',
    p_customer_contract_id,
    p_actor_user_id,
    'gridex_record_customer_contract_event_v1',
    'customer-contract-event:' || v_idempotency_key,
    jsonb_build_object(
      'customer_contract_event_id', v_event.id,
      'customer_id', p_customer_id,
      'event_type', p_event_type,
      'previous_status', v_previous_status,
      'new_status', v_new_status
    ) || case
      when v_notice_audit is null then '{}'::jsonb
      else jsonb_build_object('termination_notice_override', v_notice_audit)
    end
  )
  on conflict do nothing
  returning id into v_domain_event_id;

  if v_domain_event_id is not null then
    insert into public.event_outbox(
      company_id,
      domain_event_id,
      destination_type,
      destination_key,
      payload
    ) values (
      p_company_id,
      v_domain_event_id,
      'webhook',
      'contract.event.recorded',
      jsonb_build_object(
        'domain_event_id', v_domain_event_id,
        'customer_contract_id', p_customer_contract_id,
        'event_type', p_event_type
      )
    ) on conflict do nothing;
  end if;

  return jsonb_build_object(
    'event', to_jsonb(v_event),
    'contract_status', v_new_status,
    'existing', false
  ) || case when v_notice_receipt is null then '{}'::jsonb
    else jsonb_build_object('terminationNotice',v_notice_receipt) end;
end
$$;


REVOKE ALL ON FUNCTION public.gridex_record_customer_contract_event_v1(p_company_id uuid, p_customer_contract_id uuid, p_customer_id uuid, p_event_type text, p_happened_at timestamp with time zone, p_note text, p_metadata jsonb, p_actor_user_id uuid, p_derived_ends_at timestamp with time zone, p_idempotency_key text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.gridex_record_customer_contract_event_v1(p_company_id uuid, p_customer_contract_id uuid, p_customer_id uuid, p_event_type text, p_happened_at timestamp with time zone, p_note text, p_metadata jsonb, p_actor_user_id uuid, p_derived_ends_at timestamp with time zone, p_idempotency_key text) TO service_role;

-- Backfillen skriver som kommandot (lokal flagga), så att den även går att köra om
-- efter att spärren nedan finns.
SELECT set_config('gridex.contract_event_writer', 'on', true);

UPDATE public.customer_contracts contract
SET termination_notice_received_at = notice.first_received_at
FROM (
  SELECT event.company_id, event.customer_contract_id, event.customer_id, min(event.happened_at) AS first_received_at
  FROM public.customer_contract_events event
  WHERE event.event_type = 'termination_notice_received'
  GROUP BY event.company_id, event.customer_contract_id, event.customer_id
) notice
WHERE contract.termination_notice_received_at IS NULL
  AND contract.id = notice.customer_contract_id
  AND contract.company_id = notice.company_id
  AND contract.customer_id = notice.customer_id
  AND notice.first_received_at IS NOT NULL
  AND NOT EXISTS (
    SELECT 1
    FROM gridex_ediel_retention.record_tombstones tombstone
    JOIN gridex_ediel_retention.record_class_catalog catalog
      ON catalog.retention_class = tombstone.retention_class
    WHERE catalog.source_table = 'customer_contracts'
      AND tombstone.target_id = contract.id
  );

SELECT set_config('gridex.contract_event_writer', '', true);

-- Bara kommandot (gridex.contract_event_writer = on) får sätta eller ändra kolumnen;
-- en direkt UPDATE från en användare med skrivrätt stoppas, så att statistiken inte kan
-- flyttas mellan uppsägningar och avvisade/avbrutna. Skapas efter backfillen ovan.
CREATE OR REPLACE FUNCTION public.gridex_guard_customer_contract_notice_received_v1() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'public', 'pg_catalog', 'pg_temp'
    AS $$
begin
  if new.termination_notice_received_at is distinct from (case when tg_op = 'UPDATE' then old.termination_notice_received_at end)
     and coalesce(current_setting('gridex.contract_event_writer', true), '') <> 'on' then
    raise exception using
      errcode = '23514',
      message = 'termination_notice_received_at_command_only';
  end if;
  return new;
end
$$;

REVOKE ALL ON FUNCTION public.gridex_guard_customer_contract_notice_received_v1() FROM PUBLIC;

DROP TRIGGER IF EXISTS customer_contracts_notice_received_command_only ON public.customer_contracts;
CREATE TRIGGER customer_contracts_notice_received_command_only
  BEFORE INSERT OR UPDATE OF termination_notice_received_at ON public.customer_contracts
  FOR EACH ROW EXECUTE FUNCTION public.gridex_guard_customer_contract_notice_received_v1();
