-- Only accelerate the first attempt. Retries and expired leases belong to cron.
create function public.canonical_claim_initial_admin_invite(p_company_id uuid, p_key text)
returns table(id uuid, company_id uuid, job_key text, idempotency_key text,
  attempt_count integer, max_attempts integer, lease_token uuid)
language sql security definer set search_path = '' as $$
  with candidate as (
    select j.id
    from public.company_provisioning_jobs j
    join public.companies c on c.id = j.company_id
    join public.company_invitations i on i.company_id = j.company_id
      and i.idempotency_key = j.idempotency_key
    where j.company_id = p_company_id and j.idempotency_key = p_key
      and j.job_key = 'auth_invite' and j.status = 'pending'
      and j.attempt_count = 0 and j.max_attempts > 0 and j.available_at <= now()
      and c.status in ('onboarding','active')
      and (select decision.allowed
           from public.canonical_tenant_operation_decision(c.id, 'tenant.provisioning.execute') decision
           limit 1)
      and i.metadata->>'invite_source' = 'create_company_initial_admin'
      and i.membership_role = 'company_admin' and i.role_key = 'company_admin'
      and i.status = 'pending' and i.expires_at > now()
      and i.invited_user_id is null
    limit 1 for update of j skip locked
  )
  update public.company_provisioning_jobs j
  set status = 'processing', attempt_count = 1, started_at = now(),
      claimed_at = now(), locked_at = now(), locked_by = 'initial-admin:' || j.id,
      lease_token = gen_random_uuid(), updated_at = now(),
      claim_turn = nextval('public.gridex_provisioning_claim_turn_seq'::regclass)
  from candidate where j.id = candidate.id
  returning j.id, j.company_id, j.job_key, j.idempotency_key,
            j.attempt_count, j.max_attempts, j.lease_token
$$;
revoke all on function public.canonical_claim_initial_admin_invite(uuid,text) from public, anon, authenticated;
grant execute on function public.canonical_claim_initial_admin_invite(uuid,text) to service_role;
