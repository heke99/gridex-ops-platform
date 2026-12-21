-- A website application never gives a login access to a customer that already existed.
--
-- An applicant with their own website login who wrote another person's
-- personnummer got an active portal account on that customer: the application
-- trigger (20260730120000) and the application code linked the login to whatever
-- customer the application was linked to. Without a login the website account
-- was linked in the same way.
--
-- gridex_website_portal_access_v1 decides, for the trigger and the code alike:
--   new_customer  the application created the customer: access as before.
--   linked        the login, or the website account when it has no other login,
--                 is already actively linked to this customer: access as before.
--   pending       anything else: one pending customer_portal_claims row per
--                 application. No account and no identity is written.
--   rejected      staff (or a closed portal access) said no.
-- Matching details are stored on the claim for staff and are never treated as
-- proof: the applicant wrote them.
--
-- gridex_decide_website_portal_claim_v1 is the staff decision on that claim.
BEGIN;

CREATE UNIQUE INDEX customer_portal_claims_website_application_uidx
  ON public.customer_portal_claims USING btree (company_id, (metadata ->> 'application_id'))
  WHERE claim_type = 'website_application';

CREATE FUNCTION public.gridex_website_portal_access_v1(p_company_id uuid, p_application_id uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_catalog', 'pg_temp'
    AS $$
declare
  v_application public.website_customer_applications%rowtype;
  v_customer public.customers%rowtype;
  v_claim public.customer_portal_claims%rowtype;
  v_user_id uuid;
  v_result jsonb;
  v_created boolean;
  v_account_id uuid;
  v_identity_id uuid;
  v_input jsonb;
  v_email text;
  v_name text;
  v_number text;
begin
  select * into v_application
    from public.website_customer_applications
   where id = p_application_id and company_id = p_company_id;
  select * into v_customer
    from public.customers
   where id = v_application.customer_id and company_id = p_company_id;
  if v_customer.id is null then
    raise exception 'website_portal_access_customer_missing' using errcode = 'P0002';
  end if;

  v_input := coalesce(v_application.payload -> 'customer', '{}'::jsonb);
  v_user_id := coalesce(
    nullif(btrim(v_application.payload ->> 'customer_portal_user_id'), ''),
    nullif(btrim(v_application.payload ->> 'auth_user_id'), '')
  )::uuid;

  if v_user_id is not null then
    select a.id into v_account_id
      from public.customer_portal_accounts a
     where a.company_id = p_company_id and a.customer_id = v_customer.id
       and (a.portal_user_id = v_user_id or a.user_id = v_user_id)
       and a.is_active and lower(coalesce(a.status, 'active')) in ('active', 'confirmed', 'enabled')
     order by a.created_at, a.id
     limit 1;
  end if;
  select i.id into v_identity_id
    from public.customer_portal_identities i
   where i.company_id = p_company_id and i.customer_id = v_customer.id
     and i.provider = 'gridex_website' and i.status = 'active'
     and (
       coalesce(i.customer_portal_user_id, i.auth_user_id) = v_user_id
       or (i.external_customer_id = v_application.external_customer_id
           and (v_user_id is null or coalesce(i.customer_portal_user_id, i.auth_user_id) is null))
     )
   order by (coalesce(i.customer_portal_user_id, i.auth_user_id) = v_user_id) desc nulls last, i.created_at, i.id
   limit 1;

  -- The onboarding result tells whether this application created the customer.
  -- A customer staff created from the application afterwards has no such result.
  select o.result_snapshot into v_result
    from public.customer_onboarding_operations o
   where o.company_id = p_company_id and o.channel = 'website'
     and o.idempotency_key = 'website:' || v_application.id::text
     and o.status = 'completed';
  v_created := coalesce(
    (v_result ->> 'created_new_customer')::boolean,
    v_customer.created_at >= v_application.created_at
  );

  if v_created or v_account_id is not null or v_identity_id is not null then
    return jsonb_build_object(
      'state', case when v_created then 'new_customer' else 'linked' end,
      'account_id', v_account_id, 'identity_id', v_identity_id, 'claim_id', null
    );
  end if;

  v_email := lower(nullif(btrim(v_input ->> 'email'), ''));
  v_name := nullif(btrim(coalesce(
    nullif(btrim(v_input ->> 'full_name'), ''),
    nullif(btrim(concat_ws(' ', v_input ->> 'first_name', v_input ->> 'last_name')), ''),
    v_input ->> 'company_name'
  )), '');
  v_number := nullif(right(regexp_replace(coalesce(v_input ->> 'personal_number', v_input ->> 'org_number', ''), '[^0-9]', '', 'g'), 10), '');

  insert into public.customer_portal_claims(
    company_id, customer_id, user_id, claim_type, status, user_email, match_method,
    personal_number_last4, email_matched, name_matched, personal_number_matched, installation_matched,
    matched_site_id, matched_metering_point_id, input_snapshot, metadata
  ) values (
    p_company_id, v_customer.id, v_user_id, 'website_application', 'pending', v_email, 'website_application',
    case when nullif(btrim(v_input ->> 'personal_number'), '') is not null then right(v_number, 4) end,
    v_email is not null and v_email = lower(btrim(coalesce(v_customer.email, ''))),
    v_name is not null and lower(v_name) = lower(btrim(coalesce(v_customer.full_name, v_customer.company_name, ''))),
    v_number is not null and length(v_number) = 10 and v_number in (
      right(regexp_replace(coalesce(v_customer.personal_number, ''), '[^0-9]', '', 'g'), 10),
      right(regexp_replace(coalesce(v_customer.org_number, ''), '[^0-9]', '', 'g'), 10)
    ),
    -- False when the application itself put the site on the customer.
    coalesce((v_result ->> 'existing_site_kept')::boolean, false),
    v_application.customer_site_id, v_application.metering_point_id,
    jsonb_build_object('name', v_name, 'email', v_email),
    jsonb_build_object(
      'application_id', v_application.id,
      'application_number', v_application.application_number,
      'external_customer_id', v_application.external_customer_id
    )
  )
  on conflict (company_id, (metadata ->> 'application_id')) where claim_type = 'website_application'
  do nothing
  returning * into v_claim;
  if v_claim.id is null then
    select * into v_claim
      from public.customer_portal_claims
     where company_id = p_company_id and claim_type = 'website_application'
       and metadata ->> 'application_id' = v_application.id::text;
  end if;

  return jsonb_build_object(
    'state', case when v_claim.status = 'pending' then 'pending' else 'rejected' end,
    'account_id', null, 'identity_id', null, 'claim_id', v_claim.id
  );
end;
$$;

REVOKE ALL ON FUNCTION public.gridex_website_portal_access_v1(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_website_portal_access_v1(uuid, uuid) TO service_role;
COMMENT ON FUNCTION public.gridex_website_portal_access_v1(uuid, uuid) IS
  'Company-bound decision on whether a website application may give its login portal access. An existing customer without an active link gets one pending claim per application instead.';

CREATE FUNCTION public.gridex_decide_website_portal_claim_v1(
  p_company_id uuid,
  p_claim_id uuid,
  p_decision text,
  p_actor_user_id uuid,
  p_reason text
) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_catalog', 'pg_temp'
    AS $$
declare
  v_claim public.customer_portal_claims%rowtype;
  v_customer public.customers%rowtype;
  v_decision text := lower(nullif(btrim(p_decision), ''));
  v_status text;
  v_reason text := nullif(btrim(p_reason), '');
  v_external text;
  v_account_id uuid;
  v_identity_id uuid;
begin
  if p_actor_user_id is null then
    raise exception 'actor_user_id_required' using errcode = '22023';
  end if;
  if v_decision is null or v_decision not in ('approve', 'reject') then
    raise exception 'unsupported_portal_claim_decision' using errcode = '22023';
  end if;
  if v_reason is null then
    raise exception 'portal_claim_reason_required' using errcode = '22023';
  end if;
  v_status := case v_decision when 'approve' then 'approved' else 'rejected' end;

  select * into v_claim
    from public.customer_portal_claims
   where id = p_claim_id and company_id = p_company_id and claim_type = 'website_application'
   for update;
  if v_claim.id is null then
    raise exception 'portal_claim_not_found' using errcode = 'P0002';
  end if;
  if v_claim.status = v_status then
    return jsonb_build_object('ok', true, 'claim_id', v_claim.id, 'customer_id', v_claim.customer_id, 'status', v_status, 'replayed', true);
  end if;
  if v_claim.status <> 'pending' then
    raise exception 'portal_claim_already_decided' using errcode = '55000';
  end if;

  if v_decision = 'approve' then
    select * into v_customer
      from public.customers
     where id = v_claim.customer_id and company_id = p_company_id
     for share;
    if v_customer.id is null or v_customer.merged_into_customer_id is not null then
      raise exception 'portal_claim_customer_unavailable' using errcode = '55000';
    end if;
    v_external := nullif(btrim(v_claim.metadata ->> 'external_customer_id'), '');

    if v_claim.user_id is not null then
      -- An access that has been closed is opened again where it was closed, not here.
      if exists (
        select 1 from public.customer_portal_accounts a
         where a.company_id = p_company_id and a.customer_id = v_customer.id
           and (a.portal_user_id = v_claim.user_id or a.user_id = v_claim.user_id)
           and (not a.is_active or lower(coalesce(a.status, 'active')) not in ('active', 'confirmed', 'enabled'))
      ) then
        raise exception 'portal_claim_access_closed' using errcode = '55000';
      end if;
      insert into public.customer_portal_accounts(
        company_id, customer_id, portal_user_id, external_account_id, customer_number, external_customer_id,
        role, email, user_email, status, is_active, activated_at, verified_at, match_method,
        verified_identity_snapshot, metadata
      ) values (
        p_company_id, v_customer.id, v_claim.user_id, v_claim.user_id::text, v_customer.customer_number, v_external,
        'owner', v_claim.user_email, v_claim.user_email, 'active', true, now(), now(), 'staff_approved_website_claim',
        jsonb_build_object('claim_id', v_claim.id, 'approved_by', p_actor_user_id),
        jsonb_build_object('source', 'customer_portal_claims', 'claim_id', v_claim.id)
      )
      on conflict do nothing;
      select a.id into v_account_id
        from public.customer_portal_accounts a
       where a.company_id = p_company_id and a.customer_id = v_customer.id
         and (a.portal_user_id = v_claim.user_id or a.user_id = v_claim.user_id)
       order by a.created_at, a.id
       limit 1;
      if v_account_id is null then
        raise exception 'portal_claim_login_linked_elsewhere' using errcode = '23505';
      end if;
      select i.id into v_identity_id
        from public.customer_portal_identities i
       where i.company_id = p_company_id and i.customer_id = v_customer.id and i.provider = 'gridex_website'
         and i.status = 'active' and coalesce(i.customer_portal_user_id, i.auth_user_id) = v_claim.user_id
       limit 1;
    end if;

    if v_identity_id is null and v_external is not null then
      begin
        insert into public.customer_portal_identities as target(
          company_id, customer_id, provider, external_customer_id, external_account_id, customer_number,
          auth_user_id, customer_portal_user_id, email, status, match_strength, match_method,
          linked_at, last_resolved_at, reviewed_by, reviewed_at, metadata
        ) values (
          p_company_id, v_customer.id, 'gridex_website', v_external, v_claim.user_id::text, v_customer.customer_number,
          v_claim.user_id, v_claim.user_id, v_claim.user_email, 'active', 'manual', 'staff_approved_website_claim',
          now(), now(), p_actor_user_id, now(),
          jsonb_build_object('source', 'customer_portal_claims', 'claim_id', v_claim.id)
        )
        on conflict (company_id, provider, external_customer_id) do update set
          customer_id = excluded.customer_id,
          external_account_id = coalesce(excluded.external_account_id, target.external_account_id),
          customer_number = excluded.customer_number,
          auth_user_id = coalesce(excluded.auth_user_id, target.auth_user_id),
          customer_portal_user_id = coalesce(excluded.customer_portal_user_id, target.customer_portal_user_id),
          email = excluded.email,
          status = 'active',
          match_strength = 'manual',
          match_method = excluded.match_method,
          linked_at = now(),
          last_resolved_at = now(),
          reviewed_by = excluded.reviewed_by,
          reviewed_at = now(),
          metadata = coalesce(target.metadata, '{}'::jsonb) || excluded.metadata,
          updated_at = now()
        where (target.customer_id is null or target.customer_id = excluded.customer_id)
          and target.status <> 'disabled'
          and (coalesce(target.customer_portal_user_id, target.auth_user_id) is null
               or coalesce(target.customer_portal_user_id, target.auth_user_id) = excluded.customer_portal_user_id)
        returning id into v_identity_id;
      exception when unique_violation then
        v_identity_id := null;
      end;
    end if;
    if v_identity_id is null then
      raise exception 'portal_claim_login_linked_elsewhere' using errcode = '23505';
    end if;
  end if;

  update public.customer_portal_claims
     set status = v_status,
         claimed_at = case when v_decision = 'approve' then now() end,
         failure_reason = case when v_decision = 'reject' then v_reason end,
         reviewed_by = p_actor_user_id,
         reviewed_at = now(),
         metadata = metadata || jsonb_build_object('decision_reason', v_reason),
         updated_at = now()
   where id = v_claim.id and company_id = p_company_id;

  -- The application's stored answer follows the decision (status and retries).
  update public.website_customer_applications
     set response_payload = coalesce(response_payload, '{}'::jsonb) || jsonb_build_object(
           'customer_portal_access', v_status,
           'customer_portal_linked', v_decision = 'approve' and v_claim.user_id is not null,
           'customer_portal_link_pending', false,
           'portal_identity_id', v_identity_id
         ),
         updated_at = now()
   where company_id = p_company_id and id = (v_claim.metadata ->> 'application_id')::uuid
     and customer_id = v_claim.customer_id;

  insert into public.customer_portal_events(company_id, customer_id, user_id, actor_user_id, event_type, event_status, message, metadata)
  values (
    p_company_id, v_claim.customer_id, v_claim.user_id, p_actor_user_id,
    case v_decision when 'approve' then 'website_portal_claim_approved' else 'website_portal_claim_rejected' end,
    case v_decision when 'approve' then 'success' else 'info' end,
    case v_decision when 'approve' then 'Inloggningen från webbansökan godkändes.' else 'Inloggningen från webbansökan nekades.' end,
    jsonb_build_object('claim_id', v_claim.id, 'application_id', v_claim.metadata ->> 'application_id', 'reason', v_reason)
  );

  return jsonb_build_object('ok', true, 'claim_id', v_claim.id, 'customer_id', v_claim.customer_id, 'status', v_status, 'replayed', false);
end;
$$;

REVOKE ALL ON FUNCTION public.gridex_decide_website_portal_claim_v1(uuid, uuid, text, uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_decide_website_portal_claim_v1(uuid, uuid, text, uuid, text) TO service_role;
COMMENT ON FUNCTION public.gridex_decide_website_portal_claim_v1(uuid, uuid, text, uuid, text) IS
  'Company-bound staff decision on a pending portal claim from a website application. Approval links exactly the login and website account of the claim; idempotent.';

DO $guard$
BEGIN
  IF (SELECT encode(sha256(convert_to(p.prosrc, 'UTF8')), 'hex')
        FROM pg_proc p WHERE p.oid = 'public.gridex_commit_website_portal_identity()'::regprocedure)
     <> '0862dea4b008f706e1b8bf41ba97002616cdbea3f991522666a4c388ff56c4fd' THEN
    RAISE EXCEPTION 'gridex_commit_website_portal_identity has an unexpected body';
  END IF;
END
$guard$;

CREATE OR REPLACE FUNCTION public.gridex_commit_website_portal_identity() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_catalog', 'pg_temp'
    AS $_$
declare
  v_auth_user_id_text text :=
    nullif(btrim(coalesce(new.payload->>'auth_user_id', '')), '');
  v_portal_user_id_text text :=
    nullif(btrim(coalesce(new.payload->>'customer_portal_user_id', '')), '');
  v_auth_user_id uuid;
  v_identity_id uuid;
  v_access jsonb;
  v_email text :=
    nullif(lower(btrim(coalesce(new.payload#>>'{customer,email}', ''))), '');
begin
  if new.customer_id is null then
    return new;
  end if;

  if (v_auth_user_id_text is null) <> (v_portal_user_id_text is null) then
    raise exception using
      errcode = '23514',
      message = 'website_portal_identity_pair_required';
  end if;
  if v_auth_user_id_text is null then
    return new;
  end if;
  if v_auth_user_id_text is distinct from v_portal_user_id_text
     or v_auth_user_id_text !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$' then
    raise exception using
      errcode = '23514',
      message = 'website_portal_identity_mismatch';
  end if;

  v_auth_user_id := v_auth_user_id_text::uuid;

  -- A personnummer written in the application does not prove whose login this is.
  -- Only a customer the application created, or a login already linked to the
  -- customer, continues; otherwise a claim waits for staff and nothing is linked.
  v_access := public.gridex_website_portal_access_v1(new.company_id, new.id);
  if v_access->>'state' not in ('new_customer', 'linked')
     or (v_access->>'account_id' is not null and v_access->>'identity_id' is not null) then
    return new;
  end if;

  insert into public.customer_portal_identities(
    company_id,
    customer_id,
    api_client_id,
    provider,
    external_customer_id,
    external_account_id,
    customer_number,
    auth_user_id,
    customer_portal_user_id,
    email,
    status,
    match_strength,
    match_method,
    linked_at,
    last_resolved_at,
    metadata,
    updated_at
  ) values (
    new.company_id,
    new.customer_id,
    new.api_client_id,
    'gridex_website',
    new.external_customer_id,
    v_auth_user_id_text,
    new.customer_number,
    v_auth_user_id,
    v_auth_user_id,
    v_email,
    'active',
    'strong',
    'atomic_website_application_auth',
    now(),
    now(),
    jsonb_build_object(
      'source', 'website_customer_application',
      'application_id', new.id,
      'atomic_commit', true
    ),
    now()
  )
  on conflict (company_id, provider, external_customer_id)
  do update set
    customer_id = excluded.customer_id,
    api_client_id = excluded.api_client_id,
    external_account_id = excluded.external_account_id,
    customer_number = excluded.customer_number,
    auth_user_id = excluded.auth_user_id,
    customer_portal_user_id = excluded.customer_portal_user_id,
    email = excluded.email,
    status = 'active',
    match_strength = 'strong',
    match_method = 'atomic_website_application_auth',
    linked_at = coalesce(customer_portal_identities.linked_at, now()),
    last_resolved_at = now(),
    metadata = coalesce(customer_portal_identities.metadata, '{}'::jsonb) ||
      excluded.metadata,
    updated_at = now()
  where customer_portal_identities.customer_id is null
     or customer_portal_identities.customer_id = excluded.customer_id
  returning id into v_identity_id;

  if v_identity_id is null then
    raise exception using
      errcode = '23505',
      message = 'website_portal_identity_customer_conflict';
  end if;

  insert into public.customer_portal_accounts(
    company_id,
    customer_id,
    portal_user_id,
    external_account_id,
    customer_number,
    external_customer_id,
    role,
    email,
    user_email,
    status,
    is_active,
    activated_at,
    verified_at,
    match_method,
    verified_identity_snapshot,
    metadata
  ) values (
    new.company_id,
    new.customer_id,
    v_auth_user_id,
    v_auth_user_id_text,
    new.customer_number,
    new.external_customer_id,
    'owner',
    v_email,
    v_email,
    'active',
    true,
    now(),
    now(),
    'atomic_website_application_auth',
    jsonb_build_object(
      'auth_user_id', v_auth_user_id,
      'customer_portal_user_id', v_auth_user_id,
      'portal_identity_id', v_identity_id
    ),
    jsonb_build_object(
      'source', 'website_customer_application',
      'application_id', new.id,
      'atomic_commit', true
    )
  )
  on conflict do nothing;

  if not exists (
    select 1
    from public.customer_portal_accounts account
    where account.company_id = new.company_id
      and account.portal_user_id = v_auth_user_id
      and account.customer_id = new.customer_id
      and account.is_active = true
  ) then
    raise exception using
      errcode = '23505',
      message = 'website_portal_account_customer_conflict';
  end if;

  return new;
end
$_$;
COMMENT ON FUNCTION public.gridex_commit_website_portal_identity() IS
  'Fails the canonical website onboarding transaction unless the paired auth subject, portal identity and owner portal account commit for the same tenant/customer. A login that is not linked to a customer that already existed gets a pending claim instead (gridex_website_portal_access_v1).';

COMMIT;
