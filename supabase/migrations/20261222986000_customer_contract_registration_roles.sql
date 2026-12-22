-- Ägarbeslut 2026-12-22: ägare, bolagsadministratör, sälj och kundtjänst registrerar kunder, laddar upp signerade
-- avtal och fullmakter, skickar signeringslänkar och startar leverantörsbyten.
--
-- contracts.create öppnar även prisversioner, avtalsmallar och kopiering av erbjudanden. Därför får sälj och kundtjänst
-- en egen smal behörighet, customer_contracts.register, som bara gäller avtal med publicerat pris. Ett avtal med eget
-- pris kräver fortfarande contracts.create. Ägare och bolagsadministratör, som redan får ändra priser, får båda. Rollen admin ändras inte.
-- Ingen roll får communication.write här: byten utförs av automationskontot på beställarens uppdrag.
begin;
set local search_path = public, pg_catalog;

insert into public.permissions(key, name, description, category)
values ('customer_contracts.register', 'Registrera kundavtal',
  'Kan registrera signerade avtal och skicka signeringslänkar för avtal med publicerat pris. Ger inte rätt att ändra priser eller avtalsmallar.', 'Avtal')
on conflict do nothing;

insert into public.role_permissions(role_id, permission_id)
select r.id, p.id
from (values
  ('super_admin', 'customer_contracts.register'),
  ('owner', 'customer_contracts.register'), ('owner', 'contracts.create'),
  ('company_admin', 'customer_contracts.register'), ('company_admin', 'contracts.create'),
  ('sales_manager', 'customer_contracts.register'),
  ('customer_service_manager', 'customer_contracts.register'),
  ('customer_service_agent', 'customer_contracts.register'),
  ('customer_service_agent', 'poa.write'),
  ('customer_service_agent', 'switching.write')
) wanted(role_key, permission_key)
join public.roles r on r.key = wanted.role_key
join public.permissions p on p.key = wanted.permission_key
where not exists (select 1 from public.role_permissions existing where existing.role_id = r.id and existing.permission_id = p.id);

-- Har avtalet andra villkor än det publicerade erbjudandet? Jämför med erbjudandets rad och dess prisval. Ett tomt värde på
-- avtalet följer erbjudandet och är ingen ändring; noll och inget angivet i erbjudandet är samma sak. Avtal från webben,
-- kundportalen och partner har villkor som servern själv hämtat från publiceringen och jämförs inte.
-- Fakturaavgiften är borttagen (ägarbeslut 2026-12-19) och räknas inte.
create or replace function public.gridex_customer_contract_has_own_terms_v1(p_company_id uuid, p_contract_id uuid)
returns boolean language plpgsql stable security definer set search_path to 'public', 'pg_temp' as $$
declare
  c public.customer_contracts%rowtype;
  o public.contract_offers%rowtype;
  v_offer_days integer;
begin
  select * into c from public.customer_contracts where id = p_contract_id and company_id = p_company_id;
  if not found then return false; end if;
  if coalesce(c.source_type, '') in ('manual', 'manual_override') or (c.contract_offer_id is null and c.public_contract_offer_id is null) then
    return true;
  end if;
  if c.contract_offer_id is null or coalesce(c.source_type, 'catalog') in ('api', 'external_website', 'website_application', 'website_application_review', 'customer_portal') then
    return false;
  end if;
  select * into o from public.contract_offers where id = c.contract_offer_id and company_id = p_company_id;
  if not found then return true; end if;
  select case when jsonb_typeof(v.snapshot_json -> 'notice_days') = 'number' then (v.snapshot_json ->> 'notice_days')::numeric::integer end into v_offer_days
    from public.price_plan_versions v where v.id = coalesce(c.price_plan_version_id, o.price_plan_version_id) and v.company_id = p_company_id;

  if c.contract_type is distinct from o.contract_type
    or c.spot_markup_ore_per_kwh <> coalesce(o.spot_markup_ore_per_kwh, 0)
    or c.variable_fee_ore_per_kwh <> coalesce(o.variable_fee_ore_per_kwh, 0)
    or c.monthly_fee_sek <> coalesce(o.monthly_fee_sek, 0)
    or c.start_fee_sek <> coalesce(o.start_fee_sek, 0)
    or c.admin_fee_sek <> coalesce(o.admin_fee_sek, 0)
    or c.break_fee_sek <> coalesce(o.break_fee_sek, 0)
    or c.green_fee_value <> coalesce(o.green_fee_value, 0)
    or (coalesce(c.green_fee_value, 0) <> 0 and coalesce(c.green_fee_mode, 'none') <> coalesce(o.green_fee_mode, 'none'))
    or c.discount_value <> coalesce(o.discount_value, 0)
    or (coalesce(c.discount_value, 0) <> 0 and coalesce(c.discount_unit, 'sek_month') <> coalesce(o.discount_unit, 'sek_month'))
    or c.discount_months <> coalesce(o.discount_months, 0) then
    return true;
  end if;
  -- Ett fast pris får vara erbjudandets eller priset för ett elområde i något av dess prisval.
  if c.fixed_price_ore_per_kwh <> coalesce(o.fixed_price_ore_per_kwh, 0) and not exists (
    select 1 from public.contract_price_option_area_prices a join public.contract_price_options x on x.id = a.contract_price_option_id and x.company_id = a.company_id
    where a.company_id = p_company_id and x.contract_product_version_id = o.contract_product_version_id and x.price_plan_version_id = o.price_plan_version_id
      and abs(c.fixed_price_ore_per_kwh - case when a.unit = 'sek_per_kwh' then a.amount * 100 else a.amount end) < 0.000001) then
    return true;
  end if;
  -- Bindningstid, uppsägningstid och automatisk förlängning: erbjudandets egna, eller ett av dess prisval i sin helhet.
  if not exists (
    select 1 from (
      select o.default_binding_months as binding, o.default_notice_months as notice, o.automatic_renewal as renews,
             coalesce(o.automatic_renewal_term_months, o.default_binding_months) as term
      union all
      select x.binding_months, x.notice_months, x.auto_renew_enabled, coalesce(x.renewal_term_months, x.binding_months)
        from public.contract_price_options x
       where x.company_id = p_company_id and x.contract_product_version_id = o.contract_product_version_id and x.price_plan_version_id = o.price_plan_version_id
    ) allowed
    where (c.binding_months is null or c.binding_months = coalesce(allowed.binding, 0))
      and case when c.notice_days is not null then c.notice_days = coalesce(v_offer_days, 0) and (v_offer_days is not null or coalesce(allowed.notice, 0) = 0)
               else c.notice_months is null or c.notice_months = o.default_notice_months or (v_offer_days is null and c.notice_months = coalesce(allowed.notice, 0)) end
      and coalesce(c.auto_renew_enabled, false) = coalesce(allowed.renews, false)
      and (not coalesce(c.auto_renew_enabled, false) or c.auto_renew_term_months is null or c.auto_renew_term_months = coalesce(allowed.term, 0))
  ) then
    return true;
  end if;
  -- Ett slutdatum som inte följer av bindningstiden.
  if c.signed_at is null and c.termination_notice_date is null and c.ends_at is not null
    and c.ends_at is distinct from public.gridex_contract_binding_ends_on_v1(c) then
    return true;
  end if;
  -- Tillägg: varje rad ska finnas i erbjudandet med samma belopp och enhet. Prisval har egna, kontrollerade komponenter.
  return coalesce(c.metadata ->> 'source_of_truth', '') <> 'contract_price_options' and exists (
    select 1 from jsonb_array_elements(case when jsonb_typeof(c.optional_fee_lines) = 'array' then c.optional_fee_lines else '[]'::jsonb end) line
    where not exists (
      select 1 from jsonb_array_elements(case when jsonb_typeof(o.optional_fee_lines) = 'array' then o.optional_fee_lines else '[]'::jsonb end) offered
      where lower(btrim(coalesce(offered ->> 'name', offered ->> 'label', ''))) = lower(btrim(coalesce(line ->> 'name', line ->> 'label', '')))
        and replace(coalesce(offered ->> 'amount', offered ->> 'value', ''), ',', '.')::text is not distinct from replace(coalesce(line ->> 'amount', line ->> 'value', ''), ',', '.')
        and coalesce(offered ->> 'unit', 'sek_month') = coalesce(line ->> 'unit', 'sek_month')));
end $$;
revoke all on function public.gridex_customer_contract_has_own_terms_v1(uuid, uuid) from public, anon, authenticated;
grant execute on function public.gridex_customer_contract_has_own_terms_v1(uuid, uuid) to service_role;

-- Får personen registrera eller skicka just det här avtalet i just det här bolaget?
create or replace function public.gridex_assert_customer_contract_registration_v1(p_actor_user_id uuid, p_company_id uuid, p_contract_id uuid)
returns void language plpgsql stable security definer set search_path to 'public', 'auth', 'pg_temp' as $$
begin
  if public.gridex_contract_actor_has_permission(p_actor_user_id, p_company_id, 'contracts.create') then
    return;
  end if;
  if not public.gridex_contract_actor_has_permission(p_actor_user_id, p_company_id, 'customer_contracts.register') then
    raise exception using errcode = '42501', message = 'contract_permission_denied:customer_contracts.register';
  end if;
  if public.gridex_customer_contract_has_own_terms_v1(p_company_id, p_contract_id) then
    raise exception using errcode = '42501', message = 'contract_own_price_permission_denied';
  end if;
end $$;
-- Samma fråga som ja eller nej. Länkfunktionerna behåller sin ursprungliga kontroll innanför den, eftersom 20261222990000
-- letar efter just den raden när länkar utan handläggare från webben och partnergränssnittet släpps fram.
create or replace function public.gridex_customer_contract_registration_allowed_v1(p_actor_user_id uuid, p_company_id uuid, p_contract_id uuid)
returns boolean language plpgsql stable security definer set search_path to 'public', 'auth', 'pg_temp' as $$
begin
  if p_actor_user_id is null
    or not public.gridex_contract_actor_has_permission(p_actor_user_id, p_company_id, 'customer_contracts.register') then
    return false;
  end if;
  perform public.gridex_assert_customer_contract_registration_v1(p_actor_user_id, p_company_id, p_contract_id);
  return true;
end $$;
revoke all on function public.gridex_customer_contract_registration_allowed_v1(uuid, uuid, uuid) from public, anon, authenticated;
grant execute on function public.gridex_customer_contract_registration_allowed_v1(uuid, uuid, uuid) to service_role;
revoke all on function public.gridex_assert_customer_contract_registration_v1(uuid, uuid, uuid) from public, anon, authenticated;
grant execute on function public.gridex_assert_customer_contract_registration_v1(uuid, uuid, uuid) to service_role;

-- Fullmakter: skrivs med personalens egen inloggning. poa.write i bolaget räcker, inte bara en administrativ medlemskapsroll.
create or replace function public.gridex_can_register_poa_v1(p_company_id uuid)
returns boolean language sql stable security definer set search_path to 'public', 'auth', 'pg_temp' as $$
  select p_company_id is not null
    and public.gridex_is_current_session_allowed()
    and exists (select 1 from public.companies c where c.id = p_company_id and c.status in ('active', 'onboarding'))
    and coalesce(public.gridex_actor_has_company_permission(auth.uid(), p_company_id, 'poa.write'), false)
$$;
revoke all on function public.gridex_can_register_poa_v1(uuid) from public, anon;
grant execute on function public.gridex_can_register_poa_v1(uuid) to authenticated, service_role;

create policy powers_of_attorney_poa_writer_insert_v1 on public.powers_of_attorney for insert to authenticated
  with check (public.gridex_can_register_poa_v1(company_id));
create policy powers_of_attorney_poa_writer_update_v1 on public.powers_of_attorney for update to authenticated
  using (public.gridex_can_register_poa_v1(company_id)) with check (public.gridex_can_register_poa_v1(company_id));
alter policy tenant_lifecycle_insert_guard on public.powers_of_attorney
  with check (public.gridex_can_write_company(company_id) or public.gridex_can_register_poa_v1(company_id));
alter policy tenant_lifecycle_update_guard on public.powers_of_attorney
  using (public.gridex_can_write_company(company_id) or public.gridex_can_register_poa_v1(company_id))
  with check (public.gridex_can_write_company(company_id) or public.gridex_can_register_poa_v1(company_id));

-- Fullmakter och kundens elnätsfaktura (underlag vid registreringen). Signerade avtal går genom funktionen nedan.
create policy customer_authorization_documents_poa_writer_insert_v1 on public.customer_authorization_documents for insert to authenticated
  with check (document_type in ('power_of_attorney', 'grid_invoice_suggested') and public.gridex_can_register_poa_v1(company_id));
create policy customer_authorization_documents_poa_writer_update_v1 on public.customer_authorization_documents for update to authenticated
  using (document_type in ('power_of_attorney', 'grid_invoice_suggested') and public.gridex_can_register_poa_v1(company_id))
  with check (document_type in ('power_of_attorney', 'grid_invoice_suggested') and public.gridex_can_register_poa_v1(company_id));
alter policy tenant_lifecycle_insert_guard on public.customer_authorization_documents
  with check (public.gridex_can_write_company(company_id) or (document_type in ('power_of_attorney', 'grid_invoice_suggested') and public.gridex_can_register_poa_v1(company_id)));
alter policy tenant_lifecycle_update_guard on public.customer_authorization_documents
  using (public.gridex_can_write_company(company_id) or (document_type in ('power_of_attorney', 'grid_invoice_suggested') and public.gridex_can_register_poa_v1(company_id)))
  with check (public.gridex_can_write_company(company_id) or (document_type in ('power_of_attorney', 'grid_invoice_suggested') and public.gridex_can_register_poa_v1(company_id)));

-- Spårningen av fullmakten skrivs i eget namn (audit_logs_authenticated_actor_insert gäller fortfarande).
create policy audit_logs_poa_writer_insert_v1 on public.audit_logs for insert to authenticated
  with check (entity_type in ('power_of_attorney', 'customer_authorization_document') and public.gridex_can_register_poa_v1(company_id));
alter policy tenant_lifecycle_insert_guard on public.audit_logs
  with check (public.gridex_can_write_company(company_id)
    or (entity_type in ('power_of_attorney', 'customer_authorization_document') and public.gridex_can_register_poa_v1(company_id)));

-- Originalet till ett signerat avtal registreras av servern för en namngiven handläggare. Samma kopplingskontroller som
-- saveCustomerAuthorizationDocument; importutlösaren prövar behörighet, underlag och signering en gång till.
create or replace function public.gridex_register_signed_agreement_document_v1(p_company_id uuid, p_actor_user_id uuid, p_document jsonb)
returns jsonb language plpgsql security definer set search_path to 'public', 'auth', 'pg_temp' as $$
declare
  v_customer uuid := nullif(p_document->>'customer_id', '')::uuid;
  v_contract uuid := nullif(p_document->>'customer_contract_id', '')::uuid;
  v_site uuid := nullif(p_document->>'site_id', '')::uuid;
  v_point uuid := nullif(p_document->>'metering_point_id', '')::uuid;
  v_row public.customer_authorization_documents%rowtype;
begin
  if auth.role() is distinct from 'service_role' then
    raise exception using errcode = '42501', message = 'signed_agreement_document_service_role_required';
  end if;
  if p_company_id is null or p_actor_user_id is null or v_customer is null or v_contract is null
     or p_document->'metadata'->>'source' is distinct from 'customer_intake'
     or p_document->'metadata'->>'documentRole' is distinct from 'signed_agreement' then
    raise exception using errcode = '22023', message = 'signed_agreement_document_invalid';
  end if;
  perform public.gridex_assert_customer_contract_registration_v1(p_actor_user_id, p_company_id, v_contract);
  if not exists (
    select 1 from public.customer_contracts c join public.customers k on k.id = c.customer_id and k.company_id = c.company_id
    where c.id = v_contract and c.company_id = p_company_id and c.customer_id = v_customer
      and (v_site is null or coalesce(c.customer_site_id, c.site_id) is null or coalesce(c.customer_site_id, c.site_id) = v_site)
      and (v_point is null or c.metering_point_id is null or c.metering_point_id = v_point)
  ) or (v_site is not null and not exists (
    select 1 from public.customer_sites s where s.id = v_site and s.company_id = p_company_id and s.customer_id = v_customer
  )) or (v_point is not null and not exists (
    select 1 from public.metering_points m join public.customer_sites s on s.id = m.site_id and s.company_id = m.company_id
    where m.id = v_point and m.company_id = p_company_id and s.customer_id = v_customer and (v_site is null or m.site_id = v_site)
  )) then
    raise exception using errcode = '23514', message = 'signed_agreement_document_tenant_mismatch';
  end if;
  insert into public.customer_authorization_documents(
    company_id, customer_id, site_id, metering_point_id, customer_contract_id, document_type, status, title, file_name, mime_type,
    file_size_bytes, storage_bucket, file_path, file_checksum, reference, notes, metadata, uploaded_at, created_by, updated_by)
  values (
    p_company_id, v_customer, v_site, v_point, v_contract, 'complete_agreement', 'active', p_document->>'title', p_document->>'file_name',
    p_document->>'mime_type', (p_document->>'file_size_bytes')::bigint, p_document->>'storage_bucket', p_document->>'file_path',
    p_document->>'file_checksum', p_document->>'reference', p_document->>'notes', p_document->'metadata',
    coalesce((p_document->>'uploaded_at')::timestamptz, now()), p_actor_user_id, p_actor_user_id)
  returning * into v_row;
  return to_jsonb(v_row);
end $$;
revoke all on function public.gridex_register_signed_agreement_document_v1(uuid, uuid, jsonb) from public, anon, authenticated;
grant execute on function public.gridex_register_signed_agreement_document_v1(uuid, uuid, jsonb) to service_role;

do $link$
declare
  target text;
  definition text;
  found_check constant text := '\mperform\s+(public\.gridex_assert_contract_permission\(\s*p_actor_user_id\s*,\s*p_company_id\s*,\s*''contracts\.create''\s*\)\s*;)';
begin
  foreach target in array array[
    'public.gridex_queue_customer_contract_signature_command_v1(uuid,uuid,uuid,uuid,text,text,double precision,uuid,uuid,jsonb)',
    'public.gridex_prepare_signature_before_record_retention_v1(uuid,uuid,uuid,text,text,timestamp with time zone,uuid,text)'
  ] loop
    definition := pg_get_functiondef(target::regprocedure);
    if (select count(*) from regexp_matches(definition, found_check, 'gi')) <> 1 then
      raise exception 'customer_contract_registration_definition_unrecognized: %', target;
    end if;
    execute regexp_replace(definition, found_check,
      E'if public.gridex_customer_contract_registration_allowed_v1(p_actor_user_id,p_company_id,p_contract_id) is not true then\n    perform \\1\n  end if;', 'i');
  end loop;
end $link$;

-- Övriga kontroller i samma flöde byter bara själva behörighetsraden; resten av funktionen är oförändrad.
do $patch$
declare
  item record;
  definition text;
begin
  for item in select * from (values
    ('public.gridex_avtalslank_preparation_v1(uuid,uuid,uuid,uuid,timestamp with time zone,uuid,uuid,uuid,uuid,text,text,text,uuid,jsonb)',
      'PERFORM public.gridex_assert_contract_permission(p_actor_id,p_company_id, ''contracts.create'')',
      'PERFORM public.gridex_assert_customer_contract_registration_v1(p_actor_id,p_company_id,p_contract_id)'),
    ('public.gridex_finalize_admin_imported_signed_agreement_v1()',
      'perform public.gridex_assert_contract_permission(new.created_by, ''contracts.create'')',
      'perform public.gridex_assert_customer_contract_registration_v1(new.created_by, new.company_id, new.customer_contract_id)'),
    ('public.gridex_register_contract_sales_channel_v1(uuid,uuid,uuid,uuid,text,jsonb)',
      'and not public.gridex_contract_actor_has_permission(p_actor_user_id, p_company_id, ''contracts.create'')',
      'and not public.gridex_contract_actor_has_permission(p_actor_user_id, p_company_id, ''contracts.create'')
     and not public.gridex_contract_actor_has_permission(p_actor_user_id, p_company_id, ''customer_contracts.register'')'),
    -- Avtalet skapas bara från ett publicerat erbjudande; handläggaren måste ändå få ändra kundavtal.
    ('public.gridex_create_internal_customer_contract_v1(uuid,uuid,uuid,uuid,uuid,jsonb,jsonb,uuid)',
      'perform public.gridex_assert_contract_permission(p_actor_user_id,p_company_id,''contracts.create'')',
      'if not public.gridex_contract_actor_has_permission(p_actor_user_id,p_company_id,''customer_contracts.register'') then
    perform public.gridex_assert_contract_permission(p_actor_user_id,p_company_id,''contracts.create'');
  end if'),
    -- Den som får starta byten i bolaget får skapa bytesärendet, oavsett medlemskapsroll. Övriga steg i bytet är oförändrade.
    ('public.gridex_create_supplier_switch_v1(uuid,jsonb,jsonb)',
      'perform public.gridex_assert_switch_writer_v1(p_company_id)',
      'if not (public.gridex_is_current_session_allowed()
      and exists (select 1 from public.companies c where c.id = p_company_id and c.status in (''active'', ''onboarding''))
      and coalesce(public.gridex_actor_has_company_permission(auth.uid(), p_company_id, ''switching.write''), false)) then
    perform public.gridex_assert_switch_writer_v1(p_company_id);
  end if'),
    -- Granskningen av en webbfullmakt på kundkortet: samma rätt som knappen och sidan kräver.
    ('public.gridex_verify_power_of_attorney_v1(uuid,text)',
      'and public.gridex_can_write_company(company_id) is true',
      'and (public.gridex_can_write_company(company_id) is true or public.gridex_can_register_poa_v1(company_id) is true)')
  ) t(signature, before, after) loop
    definition := pg_get_functiondef(item.signature::regprocedure);
    if (length(definition) - length(replace(definition, item.before, ''))) <> length(item.before) then
      raise exception 'customer_contract_registration_definition_unrecognized: %', item.signature;
    end if;
    execute replace(definition, item.before, item.after);
  end loop;
end $patch$;

-- Rolltaket när en administratör ger bort en roll, samma tabell som lib/admin/accessModel.ts.
do $staff_profile$
declare
  definition text := pg_get_functiondef('public.gridex_staff_role_profile_v1(text)'::regprocedure);
  profiles jsonb;
  item record;
begin
  profiles := substring(definition, $re$\('(\{.*\})'::jsonb\)$re$)::jsonb;
  if profiles is null or jsonb_typeof(profiles) <> 'object' then
    raise exception 'staff_role_profile_definition_unrecognized';
  end if;
  for item in select * from (values
    ('super_admin', '["customer_contracts.register","contracts.create"]'::jsonb),
    ('company_admin', '["customer_contracts.register","contracts.create"]'),
    ('sales_manager', '["customer_contracts.register","contracts.write","poa.write","switching.write"]'),
    ('customer_service_manager', '["customer_contracts.register","contracts.write","poa.write","switching.write","customers.write"]'),
    ('customer_service_agent', '["customer_contracts.register","poa.write","switching.write"]')
  ) t(role_key, added) loop
    if jsonb_typeof(profiles -> item.role_key) is distinct from 'array' then
      raise exception 'staff_role_profile_role_missing: %', item.role_key;
    end if;
    profiles := jsonb_set(profiles, array[item.role_key], (
      select jsonb_agg(distinct permission order by permission)
      from jsonb_array_elements_text((profiles -> item.role_key) || item.added) permission));
  end loop;
  execute format($create$
create or replace function public.gridex_staff_role_profile_v1(p_role_key text) returns text[]
language sql immutable security invoker set search_path = pg_catalog as $profile$
select coalesce(array_agg(value order by value), array[]::text[])
from jsonb_array_elements_text(coalesce((%L::jsonb)->p_role_key, '[]'::jsonb)) as value;
$profile$$create$, profiles::text);
end
$staff_profile$;
revoke all on function public.gridex_staff_role_profile_v1(text) from public, anon, authenticated;
grant execute on function public.gridex_staff_role_profile_v1(text) to service_role;

commit;
