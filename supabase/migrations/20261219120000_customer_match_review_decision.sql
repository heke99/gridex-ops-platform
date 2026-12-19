-- Operator decision on a customer match review case opened by the public
-- contract intake (/teckna-avtal).
--
-- The public form has no login, so lib/external-contracts/intake.ts onboards with
-- matching_policy create_only. Any personnummer/organisationsnummer match makes
-- gridex_onboard_customer_graph_core return ambiguous_customer_match, open a
-- customer_match_review_cases row and write nothing to the matched customer; the
-- intake waits in needs_review. This function is the operator's way out:
--
--   link_customer    the operator verified the identity; the application is
--                    attached to one of the case's candidates (link_selected).
--   create_separate  a separate customer is created (only while the legal
--                    identity is still free in the company).
--   reject           the case is rejected and the intake cancelled; nothing is
--                    created.
--
-- One transaction: the case decision (link/create through the existing,
-- registered gridex_resolve_customer_match_review_case, which also records the
-- resolution in the audit trail), the onboarding re-run on the operation's own
-- stored command through the canonical wrapper, and the intake update. Any
-- failure rolls everything back and the case stays open.
--
-- Concurrency: the onboarding core's advisory lock for this command is taken
-- first, then the case, operation and intake rows are locked. A second decision
-- waits, then sees the decided case: the same decision returns the stored outcome
-- (replayed), another decision is refused. The re-run itself is idempotent in the
-- core (a completed operation returns its stored receipt).
--
-- Tenant scope: every read and write is bound to p_company_id; a case of another
-- company is reported as not found. Only the service role may execute it; the
-- staff action checks the actor's permission and company before calling.
CREATE OR REPLACE FUNCTION public.gridex_decide_customer_match_review_case_v1(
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
  v_intake public.external_contract_intakes%rowtype;
  v_source_record_id text;
  v_intake_id uuid;
  v_customer_payload jsonb;
  v_result jsonb;
  v_customer_id uuid;
  v_replayed boolean := false;
  -- The two review texts lib/external-contracts/intake.ts adds when it opens a
  -- case (AMBIGUOUS_MATCH_ISSUE_*). They no longer apply once the case is decided.
  c_issue_single constant text := 'Uppgifterna matchar en befintlig kund. Ingenting kopplades automatiskt till kunden; ansökan granskas.';
  c_issue_multiple constant text := 'Flera möjliga kunder hittades. Ingen kund eller avtal länkades automatiskt.';
  c_issue_rejected constant text := 'Ansökan avvisades vid kontroll av kunduppgifterna.';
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

  -- Only the public contract intake is decided here. Its command carries no quote
  -- and no Ediel graph snapshot, so re-running it is the same call the intake made.
  v_source_record_id := v_operation.command_snapshot #>> '{application,source_record_id}';
  if v_operation.channel <> 'external_contract'
     or (v_operation.command_snapshot #>> '{application,source_record_type}') is distinct from 'external_contract_intake'
     or v_source_record_id is null
     or v_source_record_id !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    raise exception 'customer_match_review_source_not_supported' using errcode = '22023';
  end if;
  v_intake_id := v_source_record_id::uuid;
  if v_operation.idempotency_key is distinct from 'external_contract:' || v_intake_id::text then
    raise exception 'customer_match_review_source_not_supported' using errcode = '22023';
  end if;

  select * into v_intake
    from public.external_contract_intakes
   where id = v_intake_id and company_id = p_company_id
   for update;
  if v_intake.id is null then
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
      if v_intake.status <> 'needs_review' or v_intake.created_customer_id is not null then
        raise exception 'customer_match_review_intake_not_waiting' using errcode = '55000';
      end if;
      update public.customer_match_review_cases
         set status = 'rejected',
             resolution_note = v_reason,
             resolved_by = p_actor_user_id,
             resolved_at = now(),
             updated_at = now()
       where id = v_case.id and company_id = p_company_id;
      update public.external_contract_intakes
         set status = 'cancelled',
             issues = ((coalesce(issues, '[]'::jsonb) - c_issue_single - c_issue_multiple - c_issue_rejected)
                       || jsonb_build_array(c_issue_rejected)),
             updated_at = now()
       where id = v_intake.id and company_id = p_company_id
       returning * into v_intake;
    end if;
    return jsonb_build_object(
      'ok', true,
      'case_id', v_case.id,
      'decision', v_decision,
      'case_status', 'rejected',
      'replayed', v_replayed,
      'intake_id', v_intake.id,
      'intake_status', v_intake.status,
      'operation_id', v_operation.id,
      'customer_id', null,
      'customer_number', null,
      'created_new_customer', false,
      'application_id', null,
      'task_id', null
    );
  end if;

  if v_operation.status = 'completed' then
    -- Decided and re-run before (or completed by a later retry of the intake).
    if not v_replayed then
      raise exception 'customer_match_review_operation_not_waiting' using errcode = '55000';
    end if;
    v_result := v_operation.result_snapshot;
  else
    if v_operation.status <> 'ambiguous_customer_match' then
      raise exception 'customer_match_review_operation_not_waiting' using errcode = '55000';
    end if;
    if v_intake.status <> 'needs_review' or v_intake.created_customer_id is not null then
      raise exception 'customer_match_review_intake_not_waiting' using errcode = '55000';
    end if;

    if not v_replayed then
      v_customer_payload := coalesce(v_operation.command_snapshot -> 'customer', '{}'::jsonb);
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
      elsif exists (
        select 1 from public.customers c
         where c.company_id = p_company_id
           and (
             (nullif(btrim(v_customer_payload ->> 'personal_number'), '') is not null
              and c.normalized_personal_number = public.gridex_normalize_personal_number(v_customer_payload ->> 'personal_number'))
             or (nullif(btrim(v_customer_payload ->> 'org_number'), '') is not null
              and c.normalized_org_number = public.gridex_normalize_org_number(v_customer_payload ->> 'org_number'))
           )
      ) then
        -- A separate customer would break the one-customer-per-identity rule.
        raise exception 'customer_legal_identity_already_registered' using errcode = '23505';
      end if;

      perform public.gridex_resolve_customer_match_review_case(
        v_case.id,
        v_decision,
        case when v_decision = 'link_customer' then p_selected_customer_id end,
        p_actor_user_id,
        v_reason
      );
    end if;

    begin
      -- The core reads the resolved case and switches the stored command to
      -- link_selected (existing_customer_id = the chosen candidate) or create_separate.
      v_result := public.canonical_onboard_customer_graph(v_operation.command_snapshot);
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

  -- The same fields the intake sets after a direct, unmatched onboarding.
  if v_intake.created_customer_id is distinct from v_customer_id then
    update public.external_contract_intakes
       set status = 'needs_review',
           created_customer_id = v_customer_id,
           created_site_id = nullif(v_result ->> 'site_id', '')::uuid,
           created_metering_point_id = nullif(v_result ->> 'metering_point_id', '')::uuid,
           created_contract_id = nullif(v_result ->> 'contract_id', '')::uuid,
           created_case_id = nullif(v_result ->> 'task_id', '')::uuid,
           created_info_request_id = nullif(v_result ->> 'info_request_id', '')::uuid,
           issues = coalesce(issues, '[]'::jsonb) - c_issue_single - c_issue_multiple,
           updated_at = now()
     where id = v_intake.id and company_id = p_company_id
     returning * into v_intake;
  end if;

  return jsonb_build_object(
    'ok', true,
    'case_id', v_case.id,
    'decision', v_decision,
    'case_status', 'resolved',
    'replayed', v_replayed,
    'intake_id', v_intake.id,
    'intake_status', v_intake.status,
    'operation_id', v_operation.id,
    'customer_id', v_customer_id,
    'customer_number', v_result -> 'customer_number',
    'created_new_customer', coalesce((v_result ->> 'created_new_customer')::boolean, false),
    'application_id', v_result -> 'application_id',
    'task_id', v_result -> 'task_id'
  );
end;
$$;

REVOKE ALL ON FUNCTION public.gridex_decide_customer_match_review_case_v1(uuid, uuid, text, uuid, uuid, text, boolean)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_decide_customer_match_review_case_v1(uuid, uuid, text, uuid, uuid, text, boolean)
  TO service_role;

COMMENT ON FUNCTION public.gridex_decide_customer_match_review_case_v1(uuid, uuid, text, uuid, uuid, text, boolean) IS
  'Company-bound operator decision (link_customer, create_separate, reject) on a public contract intake match review case: resolves the case, re-runs the stored onboarding command and updates the intake in one transaction. Idempotent per decision; a different second decision is refused.';
