-- 6A (samlad åtgärdsplan 2026-12-19, 4.2): one revocation command for a
-- fullmakt, used by staff and by the customer. Forward only; replaces no
-- applied migration.
--
-- gridex_revoke_power_of_attorney_v1 (service_role only; the server verifies
-- the staff permission or the portal customer binding before calling):
--   * locks the fullmakt of exactly this company and customer;
--   * an already revoked fullmakt is a replay: nothing changes and the first
--     revocation time is returned;
--   * a fullmakt that has ended in another way (annulled, replaced,
--     superseded, rejected, expired by status or by its validity end) is
--     refused (power_of_attorney_ended):
--     there is nothing left to revoke and its ending stays as it is;
--   * otherwise status becomes revoked and revoked_at the revocation time. The
--     existing triggers stamp the time, revoke the scopes materialized from the
--     fullmakt (20261211000100) and keep the row final;
--   * staff give a reason (10-1000 characters) and their user id; a customer
--     revocation is recorded as the customer's own (system actor
--     customer_portal) with an optional reason;
--   * one audit_logs row per revocation, in the fullmakt's company.
-- Withdrawal revoking the fullmakt (ånger) calls this command from the
-- withdrawal flow; that flow is outside this migration.
begin;
set local lock_timeout = '3s';

create function public.gridex_revoke_power_of_attorney_v1(
  p_company_id uuid,
  p_customer_id uuid,
  p_power_of_attorney_id uuid,
  p_actor_kind text,
  p_actor_user_id uuid,
  p_reason text,
  p_request_id text)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_kind text := lower(btrim(coalesce(p_actor_kind, '')));
  v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
  v_request text := coalesce(nullif(btrim(coalesce(p_request_id, '')), ''), gen_random_uuid()::text);
  v_poa public.powers_of_attorney%rowtype;
  v_status text;
  v_now timestamptz := clock_timestamp();
begin
  if auth.role() is distinct from 'service_role' then
    raise exception using errcode = '42501', message = 'poa_revocation_service_role_required';
  end if;
  if p_company_id is null or p_customer_id is null or p_power_of_attorney_id is null then
    raise exception using errcode = '22023', message = 'poa_revocation_scope_required';
  end if;
  if v_kind not in ('staff', 'customer') then
    raise exception using errcode = '22023', message = 'poa_revocation_actor_invalid';
  end if;
  if v_kind = 'staff' and (p_actor_user_id is null or v_reason is null or char_length(v_reason) < 10) then
    raise exception using errcode = '22023', message = 'poa_revocation_reason_required';
  end if;
  if v_reason is not null and char_length(v_reason) > 1000 then
    raise exception using errcode = '22023', message = 'poa_revocation_reason_too_long';
  end if;

  select * into v_poa
    from public.powers_of_attorney p
   where p.company_id = p_company_id and p.customer_id = p_customer_id and p.id = p_power_of_attorney_id
   for update;
  if not found then
    raise exception using errcode = 'P0002', message = 'poa_not_found';
  end if;

  v_status := lower(btrim(coalesce(v_poa.status, '')));
  if v_status = 'revoked' or v_poa.revoked_at is not null then
    return jsonb_build_object('power_of_attorney_id', v_poa.id, 'status', 'revoked', 'revoked_at', v_poa.revoked_at, 'replayed', true);
  end if;
  if v_status in ('annulled', 'replaced', 'superseded', 'expired', 'rejected')
     or (v_poa.expires_at is not null and v_poa.expires_at <= v_now)
     or public.gridex_poa_validity_end_v1(v_poa.valid_to, v_poa.valid_until) <= v_now then
    raise exception using errcode = '23514', message = 'power_of_attorney_ended';
  end if;

  update public.powers_of_attorney
     set status = 'revoked', revoked_at = v_now, updated_at = v_now
   where id = v_poa.id and company_id = p_company_id and customer_id = p_customer_id
  returning * into v_poa;

  insert into public.audit_logs (company_id, actor_user_id, actor_type, system_actor, entity_type, entity_id, action,
    old_values, new_values, metadata, request_id, correlation_id, resource_type, resource_id, previous_status, new_status)
  values (p_company_id, case when v_kind = 'staff' then p_actor_user_id end,
    case when v_kind = 'staff' then 'user' else 'system' end,
    case when v_kind = 'customer' then 'customer_portal' end,
    'power_of_attorney', v_poa.id::text, 'power_of_attorney.revoked',
    jsonb_build_object('status', v_status), jsonb_build_object('status', 'revoked', 'revoked_at', v_poa.revoked_at),
    jsonb_build_object('actor_kind', v_kind, 'customer_id', p_customer_id, 'reason', v_reason,
      'portal_user_id', case when v_kind = 'customer' then p_actor_user_id end),
    v_request, v_request, 'power_of_attorney', v_poa.id::text, v_status, 'revoked');

  return jsonb_build_object('power_of_attorney_id', v_poa.id, 'status', 'revoked', 'revoked_at', v_poa.revoked_at, 'replayed', false);
end
$$;

comment on function public.gridex_revoke_power_of_attorney_v1(uuid, uuid, uuid, text, uuid, text, text) is
  'Revokes one fullmakt of the company and customer for staff (reason required) or the customer; replay-safe, refuses an otherwise ended fullmakt, audited (20261219421000).';
revoke all on function public.gridex_revoke_power_of_attorney_v1(uuid, uuid, uuid, text, uuid, text, text) from public, anon, authenticated;
grant execute on function public.gridex_revoke_power_of_attorney_v1(uuid, uuid, uuid, text, uuid, text, text) to service_role;

commit;
