-- Avtalsmallen avsnitt 1.3: "Vid utövad ångerrätt upphör bolagets rätt att använda fullmakten för fortsatt
-- genomförande av bytet." Ångern registrerades, men fullmakten låg kvar som giltig.
--
-- En ånger som gäller återkallar nu avtalets fullmakt i samma transaktion, oavsett om den kom via portalen, länken i
-- mejlet eller personalen. Alla vägar skapar ett ärende (customer_cases, case_type withdrawal) eller avslutar avtalet
-- med skälet customer_withdrawal; reglerna sitter därför på de två tabellerna och inget flöde behöver ändras.
--   * Ångern gäller när ärendet säger att fristen är öppen och ångerinformationen inte ska prövas, eller när avtalet
--     har avslutats på grund av ångern. En ånger som ska prövas återkallar inget förrän den är avgjord: en återkallad
--     fullmakt går aldrig att använda igen, och byten hålls redan av uppföljningsuppgiften.
--   * Bara fullmakter som är knutna till just det ångrade avtalet, i samma bolag och hos samma kund. Kundens andra
--     avtal, fullmakter utan avtal och rena flyttfullmakter berörs inte. Redan avslutade fullmakter lämnas som de är.
--   * De befintliga utlösarna på powers_of_attorney återkallar behörigheterna som bygger på fullmakten.
--   * En rad i audit_logs per fullmakt, i avtalets bolag.
begin;
set local lock_timeout = '3s';

create function public.gridex_revoke_withdrawn_contract_poa_v1(p_company_id uuid, p_customer_id uuid, p_contract_id uuid, p_case_id uuid, p_actor_user_id uuid)
returns integer language plpgsql security definer set search_path = pg_catalog, pg_temp as $body$
declare
  v_now timestamptz := clock_timestamp();
  v_poa record;
  v_count integer := 0;
begin
  for v_poa in
    select p.id, p.status from public.powers_of_attorney p
     where p.company_id = p_company_id and p.customer_id = p_customer_id
       and (p.contract_id = p_contract_id or p.customer_contract_id = p_contract_id)
       and (p.contract_id is null or p.customer_contract_id is null or p.contract_id = p.customer_contract_id)
       and p.revoked_at is null
       and lower(btrim(coalesce(p.status, ''))) not in ('revoked', 'annulled', 'replaced', 'superseded', 'expired', 'rejected')
       and (p.expires_at is null or p.expires_at > v_now)
       and coalesce(public.gridex_poa_validity_end_v1(p.valid_to, p.valid_until) > v_now, true)
       and not (p.scope = 'move_out' or (p.signed_scope_snapshot ? 'move_out' and not p.signed_scope_snapshot ? 'supplier_switch'))
     order by p.id
       for update
  loop
    update public.powers_of_attorney set status = 'revoked', revoked_at = v_now, updated_at = v_now
     where id = v_poa.id and company_id = p_company_id;
    insert into public.audit_logs (company_id, actor_user_id, actor_type, system_actor, entity_type, entity_id, action,
      old_values, new_values, metadata, resource_type, resource_id, previous_status, new_status)
    values (p_company_id, p_actor_user_id, case when p_actor_user_id is null then 'system' else 'user' end,
      case when p_actor_user_id is null then 'contract_withdrawal' end,
      'power_of_attorney', v_poa.id::text, 'power_of_attorney.revoked',
      jsonb_build_object('status', v_poa.status), jsonb_build_object('status', 'revoked', 'revoked_at', v_now),
      jsonb_build_object('actor_kind', 'contract_withdrawal', 'customer_id', p_customer_id, 'customer_contract_id', p_contract_id,
        'customer_case_id', p_case_id, 'reason', 'Kunden har ångrat avtalet.'),
      'power_of_attorney', v_poa.id::text, v_poa.status, 'revoked');
    v_count := v_count + 1;
  end loop;
  return v_count;
end
$body$;

create function public.gridex_withdrawal_case_revokes_poa_v1()
returns trigger language plpgsql security definer set search_path = pg_catalog, pg_temp as $body$
begin
  if new.case_type is distinct from 'withdrawal' or new.company_id is null or new.customer_id is null or new.customer_contract_id is null then
    return new;
  end if;
  if (new.withdrawal_possible is true and new.metadata->>'informationReviewRequired' is distinct from 'true'
        and new.status is distinct from 'cancelled')
     or exists (select 1 from public.customer_contracts c
                 where c.company_id = new.company_id and c.customer_id = new.customer_id and c.id = new.customer_contract_id
                   and c.status = 'cancelled' and c.termination_reason = 'customer_withdrawal') then
    perform public.gridex_revoke_withdrawn_contract_poa_v1(new.company_id, new.customer_id, new.customer_contract_id, new.id,
      -- Kundens egen ånger (portalen, länken i mejlet) är inte en handläggares återkallelse.
      case when new.source in ('customer_portal_withdrawal_v1', 'customer_signing_page_withdrawal_v1') then null
        else coalesce(new.updated_by, new.created_by) end);
  end if;
  return new;
end
$body$;

create function public.gridex_withdrawn_contract_revokes_poa_v1()
returns trigger language plpgsql security definer set search_path = pg_catalog, pg_temp as $body$
begin
  if new.status = 'cancelled' and new.termination_reason = 'customer_withdrawal'
     and (old.status is distinct from new.status or old.termination_reason is distinct from new.termination_reason)
     and new.company_id is not null and new.customer_id is not null then
    perform public.gridex_revoke_withdrawn_contract_poa_v1(new.company_id, new.customer_id, new.id, null, new.updated_by);
  end if;
  return new;
end
$body$;

create trigger customer_cases_withdrawal_revokes_poa after insert or update of status, customer_contract_id, withdrawal_possible, metadata
  on public.customer_cases for each row when (new.case_type = 'withdrawal') execute function public.gridex_withdrawal_case_revokes_poa_v1();
create trigger customer_contracts_withdrawal_revokes_poa after update of status, termination_reason
  on public.customer_contracts for each row when (new.status = 'cancelled') execute function public.gridex_withdrawn_contract_revokes_poa_v1();

comment on function public.gridex_revoke_withdrawn_contract_poa_v1(uuid, uuid, uuid, uuid, uuid) is
  'Återkallar det ångrade avtalets fullmakt (avtalsmallen 1.3), bara i avtalets bolag och hos avtalets kund. Körs av utlösarna på ärendet och avtalet.';
revoke all on function public.gridex_revoke_withdrawn_contract_poa_v1(uuid, uuid, uuid, uuid, uuid) from public, anon, authenticated, service_role;
revoke all on function public.gridex_withdrawal_case_revokes_poa_v1() from public, anon, authenticated, service_role;
revoke all on function public.gridex_withdrawn_contract_revokes_poa_v1() from public, anon, authenticated, service_role;

commit;
