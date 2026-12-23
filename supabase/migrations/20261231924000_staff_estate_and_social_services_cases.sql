-- J6: dödsbo/konkursbo (estate_case) och underrättelse till socialnämnden (social_services_notice) lästes av spärrar och
-- framställan om avbrott, men ingen kunde registrera dem. Registreringen går via gridex_record_customer_legal_event_v1.
-- Här tillkommer det som saknades: att uppdatera ett öppet ärende när företrädaren är verifierad eller beslutet är
-- fattat, att avsluta det och att öppna ett ärende som avslutats av misstag.
--   * Bara dessa två slag, i kundens eget bolag. Datum, kund, avtal och mätpunkt kan aldrig ändras.
--   * Samma tillåtna uppgifter som vid registreringen. Värdena prövas mot de listor som spärrarna läser.
--   * En kund har högst ett öppet dödsbo eller konkursbo: spärren läser ett ärende.
--   * Revisionsraden säger vem som gjorde vad och vilka uppgifter som ändrades, aldrig innehållet.
begin;
set local lock_timeout = '3s';

create unique index customer_legal_records_open_estate_uidx on public.customer_legal_records (company_id, customer_id)
  where kind = 'estate_case' and closed_at is null;

create function public.gridex_manage_customer_legal_case_v1(p_company_id uuid, p_record_id uuid, p_action text, p_details jsonb, p_actor_user_id uuid)
returns boolean language plpgsql security definer set search_path = pg_catalog, pg_temp as $body$
declare
  v_row public.customer_legal_records%rowtype;
  v_details jsonb;
  v_changed jsonb := '[]'::jsonb;
begin
  if p_company_id is null or p_record_id is null or p_actor_user_id is null or p_action is null or p_action not in ('update', 'close', 'reopen') then
    raise exception 'customer_legal_invalid_input' using errcode = '22023';
  end if;
  select * into v_row from public.customer_legal_records r
   where r.id = p_record_id and r.company_id = p_company_id and r.kind in ('estate_case', 'social_services_notice') for update;
  if not found then raise exception 'customer_legal_record_not_found' using errcode = 'P0002'; end if;
  -- A repeated press changes nothing.
  if (p_action = 'close' and v_row.closed_at is not null) or (p_action = 'reopen' and v_row.closed_at is null) then return false; end if;

  if p_action = 'update' then
    if v_row.closed_at is not null then raise exception 'customer_legal_record_closed' using errcode = '55000'; end if;
    if jsonb_typeof(p_details) is distinct from 'object'
       or exists (select 1 from jsonb_object_keys(p_details) k where not (k = any (public.gridex_customer_legal_allowed_keys_v1(v_row.kind)))) then
      raise exception 'customer_legal_details_not_minimal' using errcode = '22023';
    end if;
    v_details := v_row.details || p_details;
    if v_row.kind = 'estate_case' then
      if coalesce(v_details->>'estateKind', '') not in ('dodsbo', 'konkursbo')
         or coalesce(v_details->>'representativeRole', 'annan') not in ('dodsbodelagare', 'forvaltare', 'konkursforvaltare', 'annan')
         or coalesce(v_details->>'contractDecision', 'fortsatter') not in ('fortsatter', 'sags_upp', 'overtas')
         or (v_details->>'contractDecision' is not null and v_details->'representativeVerified' is distinct from 'true'::jsonb)
         or (v_details->'representativeVerified' = 'true'::jsonb and v_details->>'representativeRole' is null) then
        raise exception 'customer_legal_invalid_input' using errcode = '22023';
      end if;
    elsif coalesce(v_details->>'municipalityCode', '') !~ '^[0-9]{4}$'
       or coalesce(v_details->>'chosenMeasure', '') not in ('avbrott', 'avvaktan', 'betalningsplan', 'annan')
       or jsonb_typeof(v_details->'protectedCustomer') is distinct from 'boolean'
       or (v_details->>'chosenMeasure' = 'avbrott' and v_details->'protectedCustomer' = 'true'::jsonb) then
      raise exception 'customer_legal_invalid_input' using errcode = '22023';
    end if;
    if v_details = v_row.details then return false; end if;
    select coalesce(jsonb_agg(e.key order by e.key), '[]'::jsonb) into v_changed
      from jsonb_each(v_details) e where v_row.details->e.key is distinct from e.value;
    update public.customer_legal_records set details = v_details where id = v_row.id and company_id = p_company_id;
  else
    update public.customer_legal_records set closed_at = case when p_action = 'close' then statement_timestamp() end
     where id = v_row.id and company_id = p_company_id;
  end if;

  insert into public.audit_logs (company_id, actor_user_id, entity_type, entity_id, action, new_values, metadata)
  values (p_company_id, p_actor_user_id, 'customer_legal_record', v_row.id::text, 'customer_legal_case.' || p_action,
    jsonb_build_object('kind', v_row.kind, 'customerId', v_row.customer_id, 'changedFields', v_changed),
    jsonb_build_object('legalBasis', v_row.legal_basis));
  return true;
end
$body$;

comment on function public.gridex_manage_customer_legal_case_v1(uuid, uuid, text, jsonb, uuid) is
  'J6: personalens ändring, avslut och återöppning av dödsbo/konkursbo och underrättelse till socialnämnden. Servern har prövat behörigheten i bolaget.';
revoke all on function public.gridex_manage_customer_legal_case_v1(uuid, uuid, text, jsonb, uuid) from public, anon, authenticated;
grant execute on function public.gridex_manage_customer_legal_case_v1(uuid, uuid, text, jsonb, uuid) to service_role;

commit;
