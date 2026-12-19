-- Samlad åtgärdsplan 2026-12-19, row 3v: when a fullmakt accepted through a
-- signing link unblocks held work (lib/customers/poaSigningLinkUnblock.ts),
-- the matching customer_blockers rows were left open, because the only
-- resolver (resolveCustomerBlockersAfterSignedPowerOfAttorney) needs a staff
-- user. Forward only; replaces no applied migration.
--
-- gridex_resolve_poa_signing_link_blockers_v1 (service_role only):
--   * reads the fullmakt of exactly this company and customer and locks it;
--     the fullmakt must be the signing-link fullmakt (source
--     ops_poa_signing_link), signed, unrevoked, archived (document_id), bound
--     to the given facility and in force now (its first Stockholm day reached,
--     its validity end and expires_at not passed). Otherwise nothing changes
--     and the reason is returned;
--   * resolves only the blockers that fullmakt resolves: open or
--     pending_review rows of the types missing_power_of_attorney,
--     pending_power_of_attorney and missing_authorization, of this company and
--     customer, created no later than the fullmakt was accepted, for no
--     contract or this contract, and for this facility. A blocker without a
--     facility is resolved only when the customer has no other open facility
--     in the company (a fullmakt for one facility does not cover another);
--   * the system actor is recorded on the row (resolved_by stays null,
--     metadata names the fullmakt and the actor poa_signing_link) and in one
--     audit_logs row per resolved blocker, in the blocker's company;
--   * replay-safe: an already resolved blocker is not touched again.
begin;
set local lock_timeout = '3s';

create function public.gridex_resolve_poa_signing_link_blockers_v1(
  p_company_id uuid,
  p_customer_id uuid,
  p_site_id uuid,
  p_contract_id uuid,
  p_power_of_attorney_id uuid,
  p_request_id text)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_request text := coalesce(nullif(btrim(coalesce(p_request_id, '')), ''), gen_random_uuid()::text);
  v_poa public.powers_of_attorney%rowtype;
  v_now timestamptz := clock_timestamp();
  v_today date := (clock_timestamp() at time zone 'Europe/Stockholm')::date;
  v_accepted timestamptz;
  v_ids uuid[] := '{}';
  v_blocker record;
begin
  if auth.role() is distinct from 'service_role' then
    raise exception using errcode = '42501', message = 'poa_blocker_resolution_service_role_required';
  end if;
  if p_company_id is null or p_customer_id is null or p_site_id is null or p_contract_id is null
     or p_power_of_attorney_id is null then
    raise exception using errcode = '22023', message = 'poa_blocker_resolution_scope_required';
  end if;

  select * into v_poa
    from public.powers_of_attorney p
   where p.company_id = p_company_id and p.customer_id = p_customer_id and p.id = p_power_of_attorney_id
   for share;
  if not found then
    raise exception using errcode = 'P0002', message = 'poa_not_found';
  end if;

  v_accepted := coalesce(v_poa.accepted_at, v_poa.signed_at);
  if v_poa.source is distinct from 'ops_poa_signing_link' or lower(coalesce(v_poa.status, '')) <> 'signed'
     or v_poa.revoked_at is not null or v_poa.document_id is null or v_accepted is null
     or coalesce(v_poa.customer_site_id, v_poa.site_id) is distinct from p_site_id then
    return jsonb_build_object('resolved_blocker_ids', '[]'::jsonb, 'outcome', 'poa_not_usable');
  end if;
  if v_poa.valid_from is not null and v_poa.valid_from > v_today then
    return jsonb_build_object('resolved_blocker_ids', '[]'::jsonb, 'outcome', 'poa_not_yet_valid');
  end if;
  if (v_poa.expires_at is not null and v_poa.expires_at <= v_now)
     or public.gridex_poa_validity_end_v1(v_poa.valid_to, v_poa.valid_until) <= v_now then
    return jsonb_build_object('resolved_blocker_ids', '[]'::jsonb, 'outcome', 'poa_ended');
  end if;

  for v_blocker in
    update public.customer_blockers b
       set status = 'resolved',
           resolved_by = null,
           resolved_at = v_now,
           updated_at = v_now,
           metadata = coalesce(b.metadata, '{}'::jsonb) || jsonb_build_object(
             'resolvedBySignedPowerOfAttorney', true,
             'powerOfAttorneyId', v_poa.id,
             'authorizationDocumentId', v_poa.document_id,
             'resolvedBySystemActor', 'poa_signing_link')
      from (
        select c.id, c.status as previous_status
          from public.customer_blockers c
         where c.company_id = p_company_id
           and c.customer_id = p_customer_id
           and c.status in ('open', 'pending_review')
           and c.blocker_type in ('missing_power_of_attorney', 'pending_power_of_attorney', 'missing_authorization')
           and c.created_at <= v_accepted
           and (c.contract_id is null or c.contract_id = p_contract_id)
           and (c.customer_site_id = p_site_id
             or (c.customer_site_id is null and not exists (
               select 1 from public.customer_sites s
                where s.company_id = p_company_id and s.customer_id = p_customer_id
                  and s.id <> p_site_id and s.closed_at is null)))
         for update
      ) held
     where b.id = held.id and b.company_id = p_company_id and b.customer_id = p_customer_id
    returning b.id, b.blocker_type, b.customer_site_id, b.contract_id, held.previous_status
  loop
    v_ids := v_ids || v_blocker.id;
    insert into public.audit_logs (company_id, actor_user_id, actor_type, system_actor, entity_type, entity_id, action,
      old_values, new_values, metadata, request_id, correlation_id, resource_type, resource_id, previous_status, new_status)
    values (p_company_id, null, 'system', 'poa_signing_link', 'customer_blocker', v_blocker.id::text,
      'customer_blocker.resolved_by_power_of_attorney',
      jsonb_build_object('status', v_blocker.previous_status),
      jsonb_build_object('status', 'resolved', 'resolved_at', v_now),
      jsonb_build_object('customer_id', p_customer_id, 'customer_site_id', v_blocker.customer_site_id,
        'contract_id', v_blocker.contract_id, 'blocker_type', v_blocker.blocker_type,
        'power_of_attorney_id', v_poa.id, 'requested_site_id', p_site_id, 'requested_contract_id', p_contract_id),
      v_request, v_request, 'customer_blocker', v_blocker.id::text, v_blocker.previous_status, 'resolved');
  end loop;

  return jsonb_build_object('resolved_blocker_ids', to_jsonb(v_ids), 'outcome', 'resolved');
end
$$;

comment on function public.gridex_resolve_poa_signing_link_blockers_v1(uuid, uuid, uuid, uuid, uuid, text) is
  'Resolves the missing-fullmakt blockers of one company, customer, facility and contract that an archived, valid signing-link fullmakt resolves, as the system actor poa_signing_link; audited per blocker (20261219600000).';
revoke all on function public.gridex_resolve_poa_signing_link_blockers_v1(uuid, uuid, uuid, uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.gridex_resolve_poa_signing_link_blockers_v1(uuid, uuid, uuid, uuid, uuid, text) to service_role;

commit;
