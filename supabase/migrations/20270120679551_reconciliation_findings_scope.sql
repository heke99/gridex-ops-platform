-- PROD-05: kontrollen löser bara de fynd som den själv gör om. Övriga larm ligger kvar.
-- PROD-262: ett saknat elområde är också ett fel.
-- PROD-01: de sex stegen som en person gör för hand är inte fastnade jobb.
-- PROD-31: systemkonton är medlemmar utan roll och ska inte larma.
-- PROD-40: händelser som gav upp ger larm. Interna händelser läggs inte i kön till kundens webhook.
-- PROD-151: en saknad tabell redovisas som fel, inte som en utebliven kontroll.
BEGIN;

DO $migration$
DECLARE
  definition text := pg_get_functiondef('public.gridex_run_end_to_end_reconciliation(uuid)'::regprocedure);
  change record;
BEGIN
  FOR change IN SELECT * FROM (VALUES
    ($a$set status='resolved',resolved_at=v_now,updated_at=v_now
   where status='open' and (p_company_id is null or company_id=p_company_id);$a$, $b$set status='resolved',resolved_at=v_now,updated_at=v_now
   where status='open' and (p_company_id is null or company_id=p_company_id)
     and split_part(finding_key,':',1) in ('site-network','meter-supply','underlay-readiness',
       'provider-confirmation','manual-email-age','provider-event-age');$b$),
    ($a$or s.price_area_code not in ($a$, $b$or s.price_area_code is null or s.price_area_code not in ($b$)
  ) AS changes(anchor, replacement)
  LOOP
    IF cardinality(string_to_array(definition, change.anchor)) <> 2 THEN
      RAISE EXCEPTION 'end_to_end_reconciliation_prerequisite_changed: %', left(change.anchor, 80);
    END IF;
    definition := replace(definition, change.anchor, change.replacement);
  END LOOP;
  EXECUTE definition;
END
$migration$;

DO $migration$
DECLARE
  definition text := pg_get_functiondef('public.canonical_run_architecture_reconciliation(uuid)'::regprocedure);
  change record;
BEGIN
  FOR change IN SELECT * FROM (VALUES
    ($a$      and membership.status = 'active' and coalesce(membership.is_active, true)
      and not exists (
        select 1 from public.user_roles role$a$, $b$      and membership.status = 'active' and coalesce(membership.is_active, true)
      and not exists (
        select 1 from auth.users identity
        where identity.id = membership.user_id
          and identity.raw_app_meta_data @> '{"system_account":true}'::jsonb
      )
      and not exists (
        select 1 from public.user_roles role$b$),
    ($a$in ('queued', 'pending', 'running', 'processing', 'retry')
          and coalesce($a$, $b$in ('queued', 'pending', 'running', 'processing', 'retry')
          and not (
            job.job_key in ('legal_profile','email_configuration','capability_review','onboarding_tasks','admin_access','ediel_configuration')
            and exists (
              select 1 from public.canonical_provisioning_requests origin
              where origin.company_id = job.company_id
                and origin.idempotency_key = job.idempotency_key
                and origin.created_at = job.created_at
            )
          )
          and coalesce($b$),
    ($a$  -- Provisioning: dead letters and jobs stuck in an in-flight state.
$a$, $b$  -- PROD-40: händelser som har gett upp efter alla försök.
  begin
    select count(*) into v_count
    from public.event_outbox outbox
    left join public.canonical_domain_events event on event.id = outbox.domain_event_id
    where outbox.company_id = p_company_id
      and outbox.status = 'dead_letter'
      and not coalesce((event.event_type in ('TENANT_PROVISIONING_STARTED','TENANT_USER_ROLE_CHANGED')
    or event.event_type like 'TENANT\_INVITATION\_%' or event.event_type like 'EDIEL\_TEST\_%'), false);
    perform public.canonical_set_architecture_finding(
      p_company_id, 'event-outbox-dead-letter', 'events', 'critical',
      'Events were given up after all attempts', v_count, 'platform_operations',
      'Correct the cause and explicitly requeue the affected events', null);
    perform public.canonical_set_architecture_finding(
      p_company_id, 'check-error:event-outbox-dead-letter', 'reconciliation', 'critical',
      'Event dead-letter check failed', 0, 'platform_operations',
      'Repair the check before treating event delivery as healthy', null);
    v_results := v_results || jsonb_build_object('event_outbox_dead_letter', v_count);
  exception when others then
    perform public.canonical_set_architecture_finding(
      p_company_id, 'check-error:event-outbox-dead-letter', 'reconciliation', 'critical',
      'Event dead-letter check failed', 1, 'platform_operations',
      'Repair the check before treating event delivery as healthy', sqlstate || ':' || sqlerrm);
    v_results := v_results || jsonb_build_object('event_outbox_dead_letter_error', sqlstate);
  end;

  -- Provisioning: dead letters and jobs stuck in an in-flight state.
$b$)
  ) AS changes(anchor, replacement)
  LOOP
    IF cardinality(string_to_array(definition, change.anchor)) <> 2 THEN
      RAISE EXCEPTION 'architecture_reconciliation_prerequisite_changed: %', left(change.anchor, 80);
    END IF;
    definition := replace(definition, change.anchor, change.replacement);
  END LOOP;
  EXECUTE definition;
END
$migration$;

DO $migration$
DECLARE
  definition text := pg_get_functiondef('public.gridex_bridge_deprecated_canonical_event_bus()'::regprocedure);
  change record;
BEGIN
  FOR change IN SELECT * FROM (VALUES
    ($a$  insert into public.event_outbox(
$a$, $b$  if not (v_event.event_type in ('TENANT_PROVISIONING_STARTED','TENANT_USER_ROLE_CHANGED')
    or v_event.event_type like 'TENANT\_INVITATION\_%' or v_event.event_type like 'EDIEL\_TEST\_%') then
  insert into public.event_outbox(
$b$),
    ($a$  ) on conflict (id) do nothing;

  update public.canonical_event_outbox$a$, $b$  ) on conflict (id) do nothing;
  end if;

  update public.canonical_event_outbox$b$)
  ) AS changes(anchor, replacement)
  LOOP
    IF cardinality(string_to_array(definition, change.anchor)) <> 2 THEN
      RAISE EXCEPTION 'event_bridge_prerequisite_changed: %', left(change.anchor, 80);
    END IF;
    definition := replace(definition, change.anchor, change.replacement);
  END LOOP;
  EXECUTE definition;
END
$migration$;

DO $migration$
DECLARE
  definition text := pg_get_functiondef('public.gridex_ops_health_checks_v2()'::regprocedure);
  change record;
BEGIN
  FOR change IN SELECT * FROM (VALUES
    ($a$    return query select 'workflow:missing_atomic_commit_marker', case when count_value=0 then 'ok' else 'blocking' end, count_value, '{}'::jsonb;
  end if;$a$, $b$    return query select 'workflow:missing_atomic_commit_marker', case when count_value=0 then 'ok' else 'blocking' end, count_value, '{}'::jsonb;
  else
    return query select 'workflow:missing_atomic_commit_marker', 'blocking'::text, 1::bigint, jsonb_build_object('missing_relation','customer_application_provisioning_steps');
  end if;$b$)
  ) AS changes(anchor, replacement)
  LOOP
    IF cardinality(string_to_array(definition, change.anchor)) <> 2 THEN
      RAISE EXCEPTION 'ops_health_checks_v2_prerequisite_changed: %', left(change.anchor, 80);
    END IF;
    definition := replace(definition, change.anchor, change.replacement);
  END LOOP;
  EXECUTE definition;
END
$migration$;

COMMIT;
