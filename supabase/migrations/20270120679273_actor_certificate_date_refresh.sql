-- Only a fresh certificate check can remove a hold. This date sweep does
-- not establish identity, trust, revocation clearance or permission to send.
begin;
set local lock_timeout = '5s';
set local check_function_bodies = on;

create or replace function public.gridex_refresh_actor_certificate_statuses(p_run_type text default 'certificate_refresh')
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog
as $$
declare
  v_run_id uuid;
  -- Same elapsed time as inventoryStatus, including across a DST change.
  v_at constant timestamptz := statement_timestamp();
  v_warning constant timestamptz := v_at + interval '1080 hours';
  v_checked int := 0;
  v_changed int := 0;
  v_missing int := 0;
begin
  insert into public.platform_actor_readiness_runs(run_type, status, metadata)
  values (coalesce(p_run_type, 'certificate_refresh'), 'running', jsonb_build_object('source', 'gridex_refresh_actor_certificate_statuses'))
  returning id into v_run_id;

  -- Check even the not-yet-due positive rows for an earlier boundary.
  -- Lock before computing the transition so a concurrent restriction wins.
  with evaluated as (
    select c.id, case
      when c.status not in ('valid','expires_soon') then c.status
      when (isfinite(c.valid_from) and isfinite(c.valid_to)
            and c.valid_from < c.valid_to and c.valid_from <= v_at) is not true
        or coalesce(c.fingerprint_sha256, '') !~ '^([0-9A-Fa-f]{64}|([0-9A-Fa-f]{2}:){31}[0-9A-Fa-f]{2})$'
        or jsonb_typeof(c.metadata) is distinct from 'object'
        or exists (select from unnest(array[c.metadata->>'crlStatus', c.metadata->>'crl_status']) state
                   where lower(btrim(state)) in ('revoked','invalid','suspended','inactive','validation_failed',
                                                 'archived','deleted','mismatch','not_yet_valid'))
        then 'invalid'
      when c.valid_to <= v_at then 'expired'
      when c.valid_to <= v_warning then 'expires_soon'
      else c.status
    end as new_status
    from public.platform_actor_certificates c
    where c.status in ('valid','expires_soon') or c.next_check_at is null
       or c.next_check_at <= v_at or c.last_checked_at is null
    order by c.id for no key update
  ), changed as (
    -- Count every inspected row but write only a transition. A date sweep
    -- must not book a directory lookup or delay a pending one.
    update public.platform_actor_certificates c
    set status = e.new_status,
        updated_at = v_at,
        metadata = case when jsonb_typeof(c.metadata) = 'object'
          then c.metadata || jsonb_build_object('status_refreshed_at', v_at, 'status_refreshed_by', 'system')
          else c.metadata end
    from evaluated e
    where c.id = e.id and c.status is distinct from e.new_status
    returning c.id
  )
  select (select count(*) from evaluated), (select count(*) from changed) into v_checked, v_changed;

  insert into public.platform_actor_certificates(actor_id, ediel_id, environment, certificate_type, purpose, status, source, metadata, last_checked_at, next_check_at)
  select distinct v.actor_id, v.ediel_id, v.environment, 'unknown', 'encryption', 'missing', 'auto_readiness_missing_certificate',
         jsonb_build_object('reason', 'PRODAT production route requires receiver certificate before auto-send', 'created_by', 'gridex_refresh_actor_certificate_statuses'),
         now(), now() + interval '30 days'
  from public.platform_actor_send_readiness_v v
  where v.requires_certificate = true
    and v.certificate_id is null
    and not exists (
      select 1
      from public.platform_actor_certificates existing
      where existing.actor_id = v.actor_id
        and existing.environment = v.environment
        and existing.purpose = 'encryption'
        and existing.status in ('missing','unknown')
    );

  get diagnostics v_missing = row_count;

  update public.platform_actor_readiness_runs
  set status = 'completed', finished_at = now(), checked_certificate_count = v_checked + v_missing,
      metadata = metadata || jsonb_build_object('certificates_refreshed', v_checked,
        'certificate_status_changes', v_changed, 'missing_certificate_placeholders_created', v_missing)
  where id = v_run_id;

  return jsonb_build_object('ok', true, 'run_id', v_run_id, 'certificates_refreshed', v_checked, 'missing_certificate_placeholders_created', v_missing);
exception when others then
  if v_run_id is not null then
    update public.platform_actor_readiness_runs
    set status = 'failed', finished_at = now(), failed_count = 1, metadata = metadata || jsonb_build_object('error', sqlerrm)
    where id = v_run_id;
  end if;
  raise;
end;
$$;

revoke all on function public.gridex_refresh_actor_certificate_statuses(text) from public, anon, authenticated;
grant execute on function public.gridex_refresh_actor_certificate_statuses(text) to service_role;
commit;
