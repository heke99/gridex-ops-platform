-- PROD-111: ett pausat bolag ska kunna slås på igen. Kontrollen räknade själva pausen och de
-- API-nycklar som pausen stängt som hinder. För ett pausat bolag körs den nu efter statusbytet.
-- Saknas något på riktigt rullas hela bytet tillbaka och bolaget är fortsatt pausat.
-- PROD-201: stängning avslutar även det som en tidigare paus redan har stoppat.
-- PROD-34, PROD-06: raden för uppstarten följer bolagets status.
BEGIN;

DO $migration$
DECLARE
  target constant regprocedure := 'public.canonical_transition_tenant_lifecycle_v4_pre_replay_guard(uuid,text,bigint,text,uuid,text)'::regprocedure;
  definition text := pg_get_functiondef(target);
  change record;
BEGIN
  FOR change IN SELECT * FROM (VALUES
    ($a$  v_result jsonb;
begin
$a$, $b$  v_result jsonb;
  v_resuming boolean := false;
begin
$b$),
    ($a$  if p_target_status = 'active'
     and to_regprocedure($a$, $b$  select p_target_status = 'active' and company.status in ('paused','suspended')
  into v_resuming
  from public.companies company
  where company.id = p_company_id;
  v_resuming := coalesce(v_resuming, false);

  if p_target_status = 'active'
     and not v_resuming
     and to_regprocedure($b$),
    ($a$  v_result := public.canonical_transition_tenant_lifecycle_v3_pre_offboarding($a$,
     $b$  begin
  v_result := public.canonical_transition_tenant_lifecycle_v3_pre_offboarding($b$),
    ($a$    if p_target_status = 'closed' then
      delete from auth.sessions session$a$, $b$    if p_target_status = 'closed' then
      update public.webhook_subscriptions subscription
      set status = 'disabled', updated_at = now()
      where subscription.company_id = p_company_id
        and subscription.status = 'paused'
        and subscription.lifecycle_paused_by_tenant;

      update public.tenant_contract_channels channel
      set status = 'ended', valid_to = coalesce(channel.valid_to, now()),
          updated_by = p_actor_user_id, updated_at = now()
      from public.tenant_contract_assignments assignment
      where channel.assignment_id = assignment.id
        and assignment.company_id = p_company_id
        and channel.status = 'paused'
        and channel.lifecycle_paused_by_tenant;

      update public.customer_operation_jobs job
      set status = 'cancelled', updated_at = now()
      where job.company_id = p_company_id
        and job.status = 'blocked'
        and job.lifecycle_blocked_by_tenant;

      delete from auth.sessions session$b$),
    ($a$  return v_result || jsonb_build_object(
    'offboarding_policy'$a$, $b$  if coalesce((v_result->>'changed')::boolean, false) then
    insert into public.company_onboarding_lifecycle as progress(
      company_id, current_step, status, completed_steps, completed_at, activated_at, updated_at
    ) values (
      p_company_id,
      case p_target_status when 'active' then 'activated' when 'onboarding' then 'created' else 'blocked' end,
      case p_target_status when 'active' then 'activated' when 'onboarding' then 'in_progress' else 'blocked' end,
      case when p_target_status = 'active' then array[
        'created','legal_setup','admin_setup','energy_setup','integration_setup',
        'branding_setup','contracts_setup','review','ready','activated'
      ]::text[] else '{}'::text[] end,
      case when p_target_status = 'active' then now() end,
      case when p_target_status = 'active' then now() end,
      now()
    )
    on conflict (company_id) do update set
      current_step = excluded.current_step,
      status = excluded.status,
      completed_steps = case when p_target_status = 'active' then excluded.completed_steps else progress.completed_steps end,
      completed_at = coalesce(progress.completed_at, excluded.completed_at),
      activated_at = coalesce(progress.activated_at, excluded.activated_at),
      blocking_reasons = case when p_target_status = 'active' then '[]'::jsonb else progress.blocking_reasons end,
      last_error_code = null,
      updated_at = now();

    if v_resuming then
      v_readiness := public.gridex_tenant_activation_readiness(p_company_id);
      if not coalesce((v_readiness->>'ready')::boolean, false) then
        raise exception using errcode = 'GX111', message = 'tenant_not_operationally_ready';
      end if;
    end if;
  end if;
  exception when sqlstate 'GX111' then
    return jsonb_build_object(
      'changed', false,
      'code', 'tenant_not_operationally_ready',
      'blocking_reasons', coalesce(v_readiness->'blocking_reasons', '[]'::jsonb),
      'readiness', v_readiness
    );
  end;

  return v_result || jsonb_build_object(
    'offboarding_policy'$b$)
  ) AS changes(anchor, replacement)
  LOOP
    IF cardinality(string_to_array(definition, change.anchor)) <> 2 THEN
      RAISE EXCEPTION 'tenant_lifecycle_reactivation_prerequisite_changed: %', left(change.anchor, 80);
    END IF;
    definition := replace(definition, change.anchor, change.replacement);
  END LOOP;
  EXECUTE definition;
END
$migration$;

-- Bolag som redan är i drift visades fortfarande som pågående uppstart.
UPDATE public.company_onboarding_lifecycle progress
SET current_step = 'activated', status = 'activated', updated_at = now(),
    blocking_reasons = '[]'::jsonb, last_error_code = null,
    completed_steps = array['created','legal_setup','admin_setup','energy_setup','integration_setup',
      'branding_setup','contracts_setup','review','ready','activated']::text[]
FROM public.companies company
WHERE company.id = progress.company_id AND company.status = 'active' AND progress.status <> 'activated';

COMMIT;
