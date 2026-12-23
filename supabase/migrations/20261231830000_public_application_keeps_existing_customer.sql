-- A public application never changes an existing customer's stored data.
--
-- gridex_onboard_customer_graph_core linked a website application whose
-- personnummer or organisationsnummer matched exactly one customer, and then
-- overwrote that customer's name, e-mail, phone, billing address and status with
-- what the applicant had typed (null values too), updated an existing site and
-- metering point, and added a new primary contact and an active billing address,
-- which redirected the customer's other mail. The applicant's identity is not
-- proven; whoever knows a personnummer could do this.
--
-- For the channels website and external_contract (decided by the channel, so a
-- stored command with update_existing is covered as well) a linked customer now
-- keeps all stored data: no update of the customer, an existing site or an
-- existing metering point, and no contact or address is added. A new site, the
-- contract and the application are added as before. Differences become a task for
-- staff that names the fields but holds no values. A new customer, and all other
-- channels, work exactly as before.
--
-- Fail closed: the core body must be exactly 75bbd130 (20261231451000), each
-- anchor must occur exactly once and the result must be exactly 153bfdde. Owner,
-- SECURITY DEFINER, search_path and grants are kept. The audit19 source contract
-- pins older hashes of this core and must be requalified with the next batch.
BEGIN;

-- Lower case, single spaces; empty is null.
CREATE FUNCTION public.gridex_application_text_key_v1(p_value text) RETURNS text
    LANGUAGE sql IMMUTABLE
    SET search_path TO 'pg_catalog', 'pg_temp'
    AS $$
  select nullif(lower(btrim(regexp_replace(coalesce(p_value, ''), '\s+', ' ', 'g'))), '')
$$;

-- True only when a submitted part is present and differs from the stored one.
CREATE FUNCTION public.gridex_application_address_differs_v1(
  p_stored_street text, p_stored_postal_code text, p_stored_city text,
  p_submitted_street text, p_submitted_postal_code text, p_submitted_city text
) RETURNS boolean
    LANGUAGE sql IMMUTABLE
    SET search_path TO 'pg_catalog', 'pg_temp'
    AS $$
  select (public.gridex_application_text_key_v1(p_submitted_street) is not null
          and public.gridex_application_text_key_v1(p_submitted_street)
              is distinct from public.gridex_application_text_key_v1(p_stored_street))
      or (public.gridex_application_text_key_v1(p_submitted_city) is not null
          and public.gridex_application_text_key_v1(p_submitted_city)
              is distinct from public.gridex_application_text_key_v1(p_stored_city))
      or (nullif(regexp_replace(coalesce(p_submitted_postal_code, ''), '\s', '', 'g'), '') is not null
          and regexp_replace(p_submitted_postal_code, '\s', '', 'g')
              is distinct from regexp_replace(coalesce(p_stored_postal_code, ''), '\s', '', 'g'))
$$;

-- Which submitted customer details differ from the stored customer: codes only.
CREATE FUNCTION public.gridex_application_customer_differences_v1(p_stored jsonb, p_submitted jsonb) RETURNS text[]
    LANGUAGE sql IMMUTABLE
    SET search_path TO 'pg_catalog', 'pg_temp'
    AS $$
  with compared as (
    select
      public.gridex_application_text_key_v1(case
        when p_submitted->>'customer_type' = 'private' then coalesce(
          nullif(btrim(concat_ws(' ', p_submitted->>'first_name', p_submitted->>'last_name')), ''),
          nullif(nullif(p_submitted->>'full_name', 'Extern ansökan'), p_submitted->>'email'))
        else coalesce(p_submitted->>'company_name', p_submitted->>'full_name') end) as submitted_name,
      array[
        public.gridex_application_text_key_v1(p_stored->>'full_name'),
        public.gridex_application_text_key_v1(concat_ws(' ', p_stored->>'first_name', p_stored->>'last_name')),
        public.gridex_application_text_key_v1(p_stored->>'company_name')
      ] as stored_names,
      public.gridex_application_text_key_v1(p_submitted->>'email') as submitted_email,
      public.gridex_application_text_key_v1(p_stored->>'email') as stored_email,
      public.gridex_application_text_key_v1(p_submitted->>'invoice_email') as submitted_invoice_email,
      public.gridex_application_text_key_v1(coalesce(nullif(btrim(p_stored->>'invoice_email'), ''), p_stored->>'email')) as stored_invoice_email,
      -- 070-123 45 67, +46701234567 and 0046701234567 are the same number.
      nullif(regexp_replace(regexp_replace(coalesce(p_submitted->>'phone', ''), '[^0-9+]', '', 'g'), '^(\+|00)46', '0'), '') as submitted_phone,
      nullif(regexp_replace(regexp_replace(coalesce(p_stored->>'phone', ''), '[^0-9+]', '', 'g'), '^(\+|00)46', '0'), '') as stored_phone
  )
  select array_remove(array[
    case when submitted_name is not null and not coalesce(submitted_name = any(array_remove(stored_names, null)), false) then 'name' end,
    case when submitted_email is not null and submitted_email is distinct from stored_email then 'email' end,
    case when submitted_phone is not null and submitted_phone is distinct from stored_phone then 'phone' end,
    case when submitted_invoice_email is not null and submitted_invoice_email is distinct from submitted_email
              and submitted_invoice_email is distinct from stored_invoice_email then 'invoice_email' end,
    case when public.gridex_application_address_differs_v1(
      p_stored->>'billing_street', p_stored->>'billing_postal_code', p_stored->>'billing_city',
      p_submitted->>'billing_street', p_submitted->>'billing_postal_code', p_submitted->>'billing_city') then 'billing_address' end,
    case when p_stored->>'status' in ('inactive', 'moved', 'terminated', 'blocked', 'archived') then 'customer_status' end
  ]::text[], null)
  from compared
$$;

REVOKE ALL ON FUNCTION public.gridex_application_text_key_v1(text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.gridex_application_address_differs_v1(text, text, text, text, text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.gridex_application_customer_differences_v1(jsonb, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_application_text_key_v1(text) TO service_role;
GRANT EXECUTE ON FUNCTION public.gridex_application_address_differs_v1(text, text, text, text, text, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.gridex_application_customer_differences_v1(jsonb, jsonb) TO service_role;

DO $qb25_onboard_core$
DECLARE
  v_oid oid := to_regprocedure('public.gridex_onboard_customer_graph_core(jsonb)');
  v_before_profile jsonb;
  v_body text;
  c_before_0 constant text := $needle$  v_expected_graph_row jsonb;
begin
$needle$;
  c_after_0 constant text := $needle$  v_expected_graph_row jsonb;
  v_public_application boolean;
  v_kept_customer boolean := false;
  v_kept_site boolean := false;
  v_kept_metering_point boolean := false;
  v_differing_fields text[] := '{}'::text[];
begin
$needle$;
  c_before_1 constant text := $needle$  v_fail_after := nullif(btrim(p_command->>'test_fail_after'), '');
$needle$;
  c_after_1 constant text := $needle$  v_fail_after := nullif(btrim(p_command->>'test_fail_after'), '');
  -- The website and the public contract form are filled in by an applicant whose
  -- identity is not proven. They may add an application, a new site and a
  -- contract to an existing customer, never change what is already stored.
  v_public_application := v_channel in ('website','external_contract');
  if v_public_application then
    v_update_existing := false;
  end if;
$needle$;
  c_before_2 constant text := $needle$      select to_jsonb(c) into v_row from public.customers c where c.id = v_customer_id and c.company_id = v_company_id;
    end if;
$needle$;
  c_after_2 constant text := $needle$      select to_jsonb(c) into v_row from public.customers c where c.id = v_customer_id and c.company_id = v_company_id;
    end if;
    if v_public_application then
      v_kept_customer := true;
      v_differing_fields := public.gridex_application_customer_differences_v1(v_row, v_customer_payload);
      -- A primary contact or an active billing address would redirect the
      -- existing customer's other mail and invoices.
      v_contact_payload := '{}'::jsonb;
      v_address_payload := '{}'::jsonb;
    end if;
$needle$;
  c_before_3 constant text := $needle$    elsif v_update_existing or v_existing_site_id is not null then
      perform public.gridex_update_jsonb_row('public.customer_sites'$needle$;
  c_after_3 constant text := $needle$    elsif v_public_application then
      v_kept_site := true;
      if exists (
        select 1 from public.customer_sites s
         where s.id = v_site_id and s.company_id = v_company_id
           and public.gridex_application_address_differs_v1(
             s.street, s.postal_code, s.city,
             v_site_payload->>'street', v_site_payload->>'postal_code', v_site_payload->>'city')
      ) then
        v_differing_fields := v_differing_fields || 'site_address'::text;
      end if;
    elsif v_update_existing or v_existing_site_id is not null then
      perform public.gridex_update_jsonb_row('public.customer_sites'$needle$;
  c_before_4 constant text := $needle$    elsif v_update_existing or v_existing_metering_point_id is not null then
$needle$;
  c_after_4 constant text := $needle$    elsif v_public_application then
      v_kept_metering_point := true;
    elsif v_update_existing or v_existing_metering_point_id is not null then
$needle$;
  c_before_5 constant text := $needle$    v_task_id := (v_row->>'id')::uuid;
  end if;

  insert into public.domain_events(
$needle$;
  c_after_5 constant text := $needle$    v_task_id := (v_row->>'id')::uuid;
  end if;

  if cardinality(v_differing_fields) > 0 then
    -- Field names only; the values are compared on the application page.
    insert into public.customer_operation_tasks(
      company_id, customer_id, site_id, metering_point_id, task_type, status, priority, title, description, metadata
    ) values (
      v_company_id, v_customer_id, v_site_id, v_metering_point_id, 'application_data_difference', 'open', 'normal',
      'Uppgifter i ansökan skiljer sig från kundkortet',
      'Ansökan är kopplad till en befintlig kund. Inga sparade uppgifter har ändrats. Det här skiljer sig: '
        || (select string_agg(case field
              when 'name' then 'namn'
              when 'email' then 'e-post'
              when 'phone' then 'telefon'
              when 'invoice_email' then 'faktura-e-post'
              when 'billing_address' then 'fakturaadress'
              when 'site_address' then 'anläggningens adress'
              when 'customer_status' then 'kunden är inte aktiv'
              else field end, ', ' order by position)
              from unnest(v_differing_fields) with ordinality as listed(field, position))
        || '. Jämför med ansökan och kontrollera med kunden innan något ändras på kundkortet.',
      jsonb_build_object(
        'differing_fields', to_jsonb(v_differing_fields),
        'source_record_type', v_source_record_type,
        'source_record_id', v_source_record_id,
        'onboarding_operation_id', v_operation.id,
        'correlation_id', v_correlation_id,
        'application_id', v_application_id
      )
    );
  end if;

  insert into public.domain_events(
$needle$;
  c_before_6 constant text := $needle$    'outbox_event_id', v_domain_event_id
  );

  update public.customer_onboarding_operations
     set status = 'completed'$needle$;
  c_after_6 constant text := $needle$    'outbox_event_id', v_domain_event_id
  );
  if v_public_application then
    v_result := v_result || jsonb_build_object(
      'existing_customer_kept', v_kept_customer,
      'existing_site_kept', v_kept_site,
      'existing_metering_point_kept', v_kept_metering_point,
      'differing_fields', to_jsonb(v_differing_fields)
    );
  end if;

  update public.customer_onboarding_operations
     set status = 'completed'$needle$;
BEGIN
  IF v_oid IS NULL THEN
    RAISE EXCEPTION 'onboarding_core_missing' USING ERRCODE = '42883';
  END IF;
  SELECT prosrc, to_jsonb(p) - 'prosrc' INTO STRICT v_body, v_before_profile FROM pg_proc p WHERE p.oid = v_oid;
  IF encode(sha256(convert_to(v_body, 'UTF8')), 'hex') <> '75bbd130fb6e165fa1abbfcaafec7d05de24ceb7cd05a35934fa70ca0c693c8b'
     OR NOT (SELECT prosecdef FROM pg_proc WHERE oid = v_oid)
     OR (SELECT proconfig FROM pg_proc WHERE oid = v_oid) IS DISTINCT FROM ARRAY['search_path=public, extensions, pg_catalog, pg_temp'] THEN
    RAISE EXCEPTION 'onboarding_core_exact_predecessor_required' USING ERRCODE = '42501';
  END IF;
  IF (length(v_body) - length(replace(v_body, c_before_0, ''))) <> length(c_before_0) THEN
    RAISE EXCEPTION 'onboarding_core_public_application_anchor_0_required' USING ERRCODE = '42501';
  END IF;
  v_body := replace(v_body, c_before_0, c_after_0);
  IF (length(v_body) - length(replace(v_body, c_before_1, ''))) <> length(c_before_1) THEN
    RAISE EXCEPTION 'onboarding_core_public_application_anchor_1_required' USING ERRCODE = '42501';
  END IF;
  v_body := replace(v_body, c_before_1, c_after_1);
  IF (length(v_body) - length(replace(v_body, c_before_2, ''))) <> length(c_before_2) THEN
    RAISE EXCEPTION 'onboarding_core_public_application_anchor_2_required' USING ERRCODE = '42501';
  END IF;
  v_body := replace(v_body, c_before_2, c_after_2);
  IF (length(v_body) - length(replace(v_body, c_before_3, ''))) <> length(c_before_3) THEN
    RAISE EXCEPTION 'onboarding_core_public_application_anchor_3_required' USING ERRCODE = '42501';
  END IF;
  v_body := replace(v_body, c_before_3, c_after_3);
  IF (length(v_body) - length(replace(v_body, c_before_4, ''))) <> length(c_before_4) THEN
    RAISE EXCEPTION 'onboarding_core_public_application_anchor_4_required' USING ERRCODE = '42501';
  END IF;
  v_body := replace(v_body, c_before_4, c_after_4);
  IF (length(v_body) - length(replace(v_body, c_before_5, ''))) <> length(c_before_5) THEN
    RAISE EXCEPTION 'onboarding_core_public_application_anchor_5_required' USING ERRCODE = '42501';
  END IF;
  v_body := replace(v_body, c_before_5, c_after_5);
  IF (length(v_body) - length(replace(v_body, c_before_6, ''))) <> length(c_before_6) THEN
    RAISE EXCEPTION 'onboarding_core_public_application_anchor_6_required' USING ERRCODE = '42501';
  END IF;
  v_body := replace(v_body, c_before_6, c_after_6);
  IF encode(sha256(convert_to(v_body, 'UTF8')), 'hex') <> '153bfdde052ae718017a1a6abbbfe5045018a4089dc4a9cd83ca164962c0d0ac' THEN
    RAISE EXCEPTION 'onboarding_core_unexpected_result' USING ERRCODE = '42501';
  END IF;
  EXECUTE format(
    'CREATE OR REPLACE FUNCTION public.gridex_onboard_customer_graph_core(p_command jsonb) RETURNS jsonb '
    'LANGUAGE plpgsql SECURITY DEFINER SET search_path TO ''public'', ''extensions'', ''pg_catalog'', ''pg_temp'' AS %L',
    v_body);
  IF (SELECT to_jsonb(p) - 'prosrc' FROM pg_proc p WHERE p.oid = v_oid) IS DISTINCT FROM v_before_profile
     OR (SELECT encode(sha256(convert_to(prosrc, 'UTF8')), 'hex') FROM pg_proc WHERE oid = v_oid)
        <> '153bfdde052ae718017a1a6abbbfe5045018a4089dc4a9cd83ca164962c0d0ac' THEN
    RAISE EXCEPTION 'onboarding_core_metadata_must_be_preserved' USING ERRCODE = '42501';
  END IF;
END
$qb25_onboard_core$;

COMMIT;
