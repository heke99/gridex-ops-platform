-- Narrow, immediate wake-up only. The original signed-edge trigger owns creation,
-- the worker owns validation and the outbox still owns transport and recovery.
create function public.gridex_claim_signed_switch_job_v1(
  p_company_id uuid, p_customer_id uuid, p_contract_id uuid,
  p_request_id uuid, p_application_id uuid, p_worker_id text
) returns setof public.customer_operation_jobs
language sql security definer set search_path = pg_catalog
as $$
  with candidate as (
    select j.id
    from public.customer_operation_jobs j
    join public.companies tenant on tenant.id = j.company_id
    join public.customers u on u.company_id = j.company_id and u.id = j.customer_id
    join public.customer_contracts c on c.company_id = j.company_id and c.customer_id = j.customer_id
      and c.id = p_contract_id and coalesce(c.customer_site_id,c.site_id) = j.customer_site_id
      and (c.site_id is null or c.site_id = j.customer_site_id)
    where j.company_id = p_company_id and j.customer_id = p_customer_id
      and tenant.status in ('active','onboarding') and tenant.is_active is true
      and (tenant.operating_environment='test' or (tenant.operating_environment='production' and u.is_test_data is false
        and public.gridex_z03_automation_contract_v1(j.company_id,c.id)))
      and j.job_type = 'start_supplier_switch' and j.idempotency_key = 'contract-signed:' || c.id::text
      and j.payload->>'trigger' = 'contract_signed' and j.payload->>'contract_id' = c.id::text
      and j.status = 'queued' and j.run_after <= now() and j.attempts = 0 and j.attempts < j.max_attempts
      and j.lock_token is null and j.locked_at is null and j.locked_by is null
      and not coalesce(j.lifecycle_blocked_by_tenant,false) and j.review_reason_code is null
      and j.last_error is null and j.last_error_code is null and j.last_error_message is null
      and j.completed_at is null and j.stale_reason is null
      and p_worker_id ~ '^signed-switch-[0-9a-f-]{36}$'
      and c.status = 'signed' and c.signed_at is not null and c.locked_at is not null
      and coalesce(c.energy_direction,'consumption') = 'consumption'
      and c.signature_snapshot_sha256 ~ '^[0-9a-f]{64}$' and c.document_sha256 ~ '^[0-9a-f]{64}$'
      and c.signature_snapshot @> jsonb_build_object('company_id',p_company_id,'customer_id',p_customer_id,'contract_id',p_contract_id)
      and (
        (p_request_id is not null and p_application_id is null
          and c.signature_snapshot->>'schema' = 'gridex_online_contract_signature_v2'
          and c.signature_snapshot->>'signature_request_id' = p_request_id::text
          and j.payload->>'signature_request_id' = p_request_id::text
          and exists (select 1 from public.customer_contract_signature_requests r
            where r.id = p_request_id and r.company_id = j.company_id and r.customer_id = j.customer_id
              and r.customer_contract_id = c.id and r.used_at = c.signed_at and r.revoked_at is null))
        or
        (p_application_id is not null and p_request_id is null
          and c.signature_snapshot->>'schema' = 'gridex_website_contract_signature_v2'
          and c.signature_snapshot->>'application_id' = p_application_id::text
          and j.payload->>'signature_request_id' is null)
      )
    for update of j skip locked
  )
  update public.customer_operation_jobs j
     set status = 'running', attempts = j.attempts + 1, locked_at = now(), locked_by = p_worker_id,
         lock_token = gen_random_uuid(), heartbeat_at = now(), updated_at = now()
    from candidate where j.id = candidate.id
  returning j.*
$$;

revoke all on function public.gridex_claim_signed_switch_job_v1(uuid,uuid,uuid,uuid,uuid,text) from public, anon, authenticated;
grant execute on function public.gridex_claim_signed_switch_job_v1(uuid,uuid,uuid,uuid,uuid,text) to service_role;

-- A targeted claim still waits for earlier receipts, a busy counterparty and
-- SMTP rate limits. Never take a different company's (or customer's) next row.
create function public.gridex_claim_signed_z03_v1(
  p_company_id uuid, p_job_id uuid, p_lock_token uuid, p_outbox_item_id uuid,
  p_worker_id text, p_actor_user_id uuid
) returns setof public.ediel_outbox
language plpgsql security definer set search_path = pg_catalog
as $$
declare env text;
begin
  if p_worker_id is distinct from 'signed-z03-' || p_job_id::text or p_actor_user_id is null then return; end if;
  perform pg_advisory_xact_lock(hashtextextended('gridex_ediel_outbox_claim',0));
  select o.environment into env
  from public.customer_operation_jobs j
  join public.supplier_switch_requests s on s.company_id=j.company_id and s.customer_id=j.customer_id
    and coalesce(s.site_id,s.customer_site_id)=j.customer_site_id
    and (s.customer_site_id is null or s.customer_site_id=j.customer_site_id)
    and (j.metering_point_id is null or j.metering_point_id=s.metering_point_id)
    and coalesce(s.contract_id,s.customer_contract_id)::text=j.payload->>'contract_id'
    and (s.customer_contract_id is null or s.customer_contract_id::text=j.payload->>'contract_id')
    and s.status='prepared' and s.lifecycle_blocked is false and s.lifecycle_block_id is null and s.paused_at is null
    and s.rejection_reason_code is null and s.rejection_reason_text is null
    and s.submitted_at is null and s.completed_at is null and s.inbound_z04_message_id is null
  join public.ediel_messages m on m.id=s.outbound_z03_message_id and m.switch_request_id=s.id
    and m.company_id=j.company_id and m.customer_id=j.customer_id and m.site_id=j.customer_site_id
    and m.metering_point_id=s.metering_point_id and m.direction='outbound' and m.status='queued'
    and m.message_family='PRODAT' and m.message_code='Z03' and m.message_sent_at is null
  join public.companies tenant on tenant.id=j.company_id and tenant.operating_environment=m.environment
    and tenant.is_active and tenant.status in ('active','onboarding')
  join public.ediel_outbox o on o.company_id=j.company_id and o.ediel_message_id=m.id
    and o.environment=m.environment and o.id=p_outbox_item_id and o.status='queued'
    and o.attempts=0 and o.send_attempt_count=0 and o.current_send_attempt_id is null
    and o.locked_by is null and o.locked_at is null and o.blocked_at is null and o.blocked_reason is null
    and o.message_family='PRODAT' and o.message_code='Z03' and o.sent_at is null
    and o.last_error is null and o.source_message_id is null
  where j.company_id=p_company_id and j.id=p_job_id and j.lock_token=p_lock_token
    and (m.environment='test' or (m.environment='production'
      and public.gridex_z03_automation_contract_v1(j.company_id,coalesce(s.contract_id,s.customer_contract_id))))
    and j.status='running' and j.locked_by like 'signed-switch-%' and j.attempts=1
    and j.job_type='start_supplier_switch' and j.payload->>'trigger'='contract_signed'
    and j.idempotency_key='contract-signed:' || (j.payload->>'contract_id')
    and not coalesce(j.lifecycle_blocked_by_tenant,false)
    and j.review_reason_code is null and j.last_error is null and j.last_error_code is null and j.last_error_message is null
    and j.completed_at is null and j.stale_reason is null
    and (j.created_by is null or j.created_by=p_actor_user_id)
    and greatest(j.locked_at,j.heartbeat_at)>now()-interval '15 minutes'
  for update of j skip locked;
  if not found then return; end if;
  if gridex_ediel_outbox_claim.next_v1(env,p_company_id,true,'{}',now()-interval '10 minutes') is not null
     or gridex_ediel_outbox_claim.next_v1(env,p_company_id,false,'{}',now()-interval '10 minutes')
        is distinct from p_outbox_item_id then return; end if;
  return query select * from public.claim_ediel_outbox_item(p_outbox_item_id,p_worker_id,p_actor_user_id);
end
$$;
revoke all on function public.gridex_claim_signed_z03_v1(uuid,uuid,uuid,uuid,text,uuid) from public,anon,authenticated;
grant execute on function public.gridex_claim_signed_z03_v1(uuid,uuid,uuid,uuid,text,uuid) to service_role;
