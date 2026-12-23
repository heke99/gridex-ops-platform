-- Operator decision on a customer match review case opened by a website application.
--
-- gridex_decide_customer_match_review_case_v1 only decides cases from the public
-- contract intake (channel external_contract). This is the same decision for the
-- channel website: the case is found and locked inside p_company_id, the chosen
-- customer must be one of the case's candidates, a separate customer may not
-- repeat a registered personnummer or organisationsnummer, and the stored
-- onboarding command is run again in the same transaction. If that fails (for
-- example because the offer has been withdrawn) everything is rolled back and
-- the case stays open. A repeated identical decision returns the stored outcome;
-- another decision on a decided case is refused.
--
-- A linked customer's stored data is never changed (20261231830000). Contract
-- signature, portal identity and the continuation job are not SQL: the
-- application code finishes them after this commit and can be run again.
BEGIN;

CREATE FUNCTION public.gridex_decide_website_customer_match_review_case_v1(
  p_company_id uuid,
  p_case_id uuid,
  p_decision text,
  p_selected_customer_id uuid,
  p_actor_user_id uuid,
  p_reason text,
  p_identity_verified boolean
) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
declare
  v_decision text := lower(nullif(btrim(p_decision), ''));
  v_reason text := nullif(btrim(p_reason), '');
  v_case public.customer_match_review_cases%rowtype;
  v_operation public.customer_onboarding_operations%rowtype;
  v_application public.website_customer_applications%rowtype;
  v_source_record_id text;
  v_command jsonb;
  v_customer_payload jsonb;
  v_result jsonb;
  v_customer_id uuid;
  v_replayed boolean := false;
  v_today date := (statement_timestamp() AT TIME ZONE 'Europe/Stockholm')::date;
  v_identity_key text;
begin
  if p_company_id is null or p_case_id is null then
    raise exception 'customer_match_review_case_not_found' using errcode = 'P0002';
  end if;
  if p_actor_user_id is null then
    raise exception 'actor_user_id_required' using errcode = '22023';
  end if;
  if v_decision is null or v_decision not in ('link_customer', 'create_separate', 'reject') then
    raise exception 'unsupported_match_review_decision' using errcode = '22023';
  end if;
  if v_reason is null then
    raise exception 'match_review_reason_required' using errcode = '22023';
  end if;
  if v_decision = 'link_customer' then
    if p_identity_verified is not true then
      raise exception 'match_review_identity_verification_required' using errcode = '22023';
    end if;
    if p_selected_customer_id is null then
      raise exception 'selected_customer_not_in_tenant_candidate_set' using errcode = '22023';
    end if;
  elsif p_selected_customer_id is not null then
    raise exception 'selected_customer_only_for_link' using errcode = '22023';
  end if;

  -- Channel and idempotency key of an operation never change, so they can be read
  -- before locking to take the core's advisory lock first.
  select o.* into v_operation
    from public.customer_match_review_cases c
    join public.customer_onboarding_operations o
      on o.id = c.onboarding_operation_id and o.company_id = c.company_id
   where c.id = p_case_id and c.company_id = p_company_id;
  if v_operation.id is null then
    raise exception 'customer_match_review_case_not_found' using errcode = 'P0002';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(
    v_operation.company_id::text || ':' || v_operation.channel || ':' || v_operation.idempotency_key, 0));

  select * into v_case
    from public.customer_match_review_cases
   where id = p_case_id and company_id = p_company_id
   for update;
  select * into v_operation
    from public.customer_onboarding_operations
   where id = v_case.onboarding_operation_id and company_id = p_company_id
   for update;
  if v_case.id is null or v_operation.id is null then
    raise exception 'customer_match_review_case_not_found' using errcode = 'P0002';
  end if;

  v_source_record_id := v_operation.command_snapshot #>> '{application,source_record_id}';
  if v_operation.channel <> 'website'
     or (v_operation.command_snapshot #>> '{application,source_record_type}') is distinct from 'website_customer_application'
     or v_source_record_id is null
     or v_source_record_id !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
     or v_operation.idempotency_key is distinct from 'website:' || lower(v_source_record_id) then
    raise exception 'customer_match_review_source_not_supported' using errcode = '22023';
  end if;

  select * into v_application
    from public.website_customer_applications
   where id = v_source_record_id::uuid and company_id = p_company_id
   for update;
  if v_application.id is null then
    raise exception 'customer_match_review_intake_not_found' using errcode = 'P0002';
  end if;

  if v_case.status <> 'open' then
    if (v_case.status = 'rejected' and v_decision = 'reject')
       or (v_case.status = 'resolved'
           and v_case.resolution_type = v_decision
           and (v_decision <> 'link_customer' or v_case.resolved_customer_id = p_selected_customer_id)) then
      v_replayed := true;
    else
      raise exception 'customer_match_review_case_already_decided' using errcode = '55000';
    end if;
  end if;

  if v_decision = 'reject' then
    if not v_replayed then
      -- An application staff have already closed can still have its case closed.
      if v_application.customer_id is not null or v_application.status = 'processing' then
        raise exception 'customer_match_review_intake_not_waiting' using errcode = '55000';
      end if;
      update public.customer_match_review_cases
         set status = 'rejected',
             resolution_note = v_reason,
             resolved_by = p_actor_user_id,
             resolved_at = now(),
             updated_at = now()
       where id = v_case.id and company_id = p_company_id;
      update public.website_customer_applications
         set status = case when status = 'cancelled' then status else 'rejected' end,
             next_step = 'Ansökan avvisades vid kontroll av kunduppgifterna.',
             blocking_reasons = '[]'::jsonb,
             reviewed_by = p_actor_user_id,
             reviewed_at = now(),
             updated_at = now()
       where id = v_application.id and company_id = p_company_id
       returning * into v_application;
    end if;
    return jsonb_build_object(
      'ok', true,
      'case_id', v_case.id,
      'decision', v_decision,
      'case_status', 'rejected',
      'replayed', v_replayed,
      'website_application_id', v_application.id,
      'website_application_status', v_application.status,
      'operation_id', v_operation.id,
      'customer_id', null,
      'customer_number', null,
      'created_new_customer', false,
      'application_id', null,
      'task_id', null
    );
  end if;

  if v_operation.status = 'completed' then
    if not v_replayed then
      raise exception 'customer_match_review_operation_not_waiting' using errcode = '55000';
    end if;
    v_result := v_operation.result_snapshot;
  else
    if v_operation.status <> 'ambiguous_customer_match' then
      raise exception 'customer_match_review_operation_not_waiting' using errcode = '55000';
    end if;
    if v_application.customer_id is not null
       or v_application.status in ('processing', 'rejected', 'cancelled') then
      raise exception 'customer_match_review_intake_not_waiting' using errcode = '55000';
    end if;

    v_command := v_operation.command_snapshot;
    v_customer_payload := coalesce(v_command -> 'customer', '{}'::jsonb);
    if not v_replayed then
      if v_decision = 'link_customer' then
        if not (p_selected_customer_id = any(v_case.candidate_customer_ids))
           or not exists (
             select 1 from public.customers c
              where c.id = p_selected_customer_id and c.company_id = p_company_id
           ) then
          raise exception 'selected_customer_not_in_tenant_candidate_set' using errcode = '22023';
        end if;
        if exists (
          select 1 from public.customers c
           where c.id = p_selected_customer_id and c.company_id = p_company_id
             and c.merged_into_customer_id is not null
        ) then
          raise exception 'selected_customer_merged' using errcode = '22023';
        end if;
      else
        v_identity_key := public.gridex_swedish_legal_identity_v1(
          v_customer_payload ->> 'org_number', v_customer_payload ->> 'personal_number',
          v_today);
        if exists (
          select 1 from public.customers c
           where c.company_id = p_company_id
             and (
               (v_identity_key is not null and c.legal_identity_key = v_identity_key)
               or (nullif(btrim(v_customer_payload ->> 'personal_number'), '') is not null
                and c.normalized_personal_number = public.gridex_normalize_personal_number(v_customer_payload ->> 'personal_number'))
               or (nullif(btrim(v_customer_payload ->> 'org_number'), '') is not null
                and c.normalized_org_number = public.gridex_normalize_org_number(v_customer_payload ->> 'org_number'))
             )
        ) then
          raise exception 'customer_legal_identity_already_registered' using errcode = '23505';
        end if;
      end if;

      perform public.gridex_resolve_customer_match_review_case_v2(
        p_company_id,
        v_case.id,
        v_decision,
        case when v_decision = 'link_customer' then p_selected_customer_id end,
        p_actor_user_id,
        v_reason
      );
    end if;

    -- Several customers match when the application holds both a personnummer and an
    -- organisationsnummer that belong to different customers. The chosen customer
    -- must have one of them; the other is left out only when nothing is stored for
    -- it on that customer. A stored number that differs is still refused by the
    -- core (selected_customer_legal_identity_mismatch).
    if v_decision = 'link_customer' then
      if exists (
        select 1 from public.customers c
         where c.id = p_selected_customer_id and c.company_id = p_company_id
           and c.normalized_org_number is null
           and c.legal_identity_key = public.gridex_swedish_legal_identity_v1(null, v_customer_payload ->> 'personal_number', v_today)
      ) then
        v_customer_payload := v_customer_payload - 'org_number';
      elsif exists (
        select 1 from public.customers c
         where c.id = p_selected_customer_id and c.company_id = p_company_id
           and c.normalized_personal_number is null
           and c.legal_identity_key = public.gridex_swedish_legal_identity_v1(v_customer_payload ->> 'org_number', null, v_today)
      ) then
        v_customer_payload := v_customer_payload - 'personal_number';
      end if;
      v_command := v_command || jsonb_build_object('customer', v_customer_payload);
    end if;

    -- The website commit only accepts an application that is being processed.
    update public.website_customer_applications
       set status = 'processing',
           error_stage = null,
           error_code = null,
           error_message = null,
           blocking_reasons = '[]'::jsonb,
           next_step = null,
           reviewed_by = p_actor_user_id,
           reviewed_at = now(),
           updated_at = now()
     where id = v_application.id and company_id = p_company_id;

    begin
      v_result := public.canonical_onboard_customer_graph(v_command);
    exception when unique_violation then
      if sqlerrm ~ '(ux_customers_company_personal_number|ux_customers_company_org_number|customers_company_legal_identity_uidx)' then
        raise exception 'customer_legal_identity_already_registered' using errcode = '23505';
      end if;
      raise;
    end;
  end if;

  v_customer_id := nullif(v_result ->> 'customer_id', '')::uuid;
  if coalesce(v_result ->> 'ok', '') <> 'true'
     or v_result ->> 'code' is distinct from 'customer_onboarding_committed'
     or v_customer_id is null
     or (v_decision = 'link_customer' and v_customer_id is distinct from p_selected_customer_id)
     or (v_decision = 'create_separate' and v_customer_id = any(v_case.candidate_customer_ids)) then
    raise exception 'customer_match_review_rerun_not_committed' using errcode = '55000';
  end if;

  select * into v_application
    from public.website_customer_applications
   where id = v_application.id and company_id = p_company_id;

  return jsonb_build_object(
    'ok', true,
    'case_id', v_case.id,
    'decision', v_decision,
    'case_status', 'resolved',
    'replayed', v_replayed,
    'website_application_id', v_application.id,
    'website_application_status', v_application.status,
    'operation_id', v_operation.id,
    'customer_id', v_customer_id,
    'customer_number', v_result -> 'customer_number',
    'created_new_customer', coalesce((v_result ->> 'created_new_customer')::boolean, false),
    'application_id', v_result -> 'application_id',
    'task_id', v_result -> 'task_id'
  );
end;
$$;

REVOKE ALL ON FUNCTION public.gridex_decide_website_customer_match_review_case_v1(uuid, uuid, text, uuid, uuid, text, boolean)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_decide_website_customer_match_review_case_v1(uuid, uuid, text, uuid, uuid, text, boolean)
  TO service_role;
COMMENT ON FUNCTION public.gridex_decide_website_customer_match_review_case_v1(uuid, uuid, text, uuid, uuid, text, boolean) IS
  'Company-bound operator decision on a customer match review case from a website application: resolves the case and re-runs the stored onboarding command in one transaction. Idempotent.';

COMMIT;
