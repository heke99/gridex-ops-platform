-- Tenant isolation invariant gate.
--
-- Every check exists because a real finding got through without one. Run against a
-- database: npm run tenant:invariants
--
--   F-6   every table classified; every client-reachable tenant table guarded; RLS on
--   F-3   no unattributed tenant row except a protected technical original/diagnostic
--         and the platform case for a retained mail that could not be read
--   F-8/10/11  unique business keys on tenant tables include company_id
--   F-13  every view runs as the invoker
--   F-14  no policy targets roles that cannot reach the table
--   F-7   platform roles are global, company roles are not
--
-- The gate raises on any breach so the build fails rather than the invariant
-- quietly eroding, which is how the original findings accumulated.

\set ON_ERROR_STOP on

do $$
declare
  v_failures text[] := '{}';
  v_row record;
  v_count bigint;
  v_technical_originals uuid[] := '{}';
  v_unreadable_mails uuid[] := '{}';
  v_report_keys constant text[] := array['status', 'reason', 'inboundEmailMessageId', 'smimeMetadata',
    'internetMessageId', 'fromAddress', 'toAddress', 'subject', 'attachments'];
begin
  ------------------------------------------------------------------
  -- F-6: every public table is classified.
  ------------------------------------------------------------------
  for v_row in
    select c.relname
    from pg_class c
    join pg_namespace n on n.oid = c.relnamespace and n.nspname = 'public'
    left join public.platform_table_classification t on t.table_name = c.relname
    where c.relkind = 'r' and t.table_name is null
  loop
    v_failures := v_failures || format(
      'F-6: table %I is not classified in platform_table_classification', v_row.relname);
  end loop;

  ------------------------------------------------------------------
  -- F-6: a tenant table a client role can actually reach must carry a
  -- restrictive company guard for every command. Reachability is measured, not
  -- assumed: service-role-only tables are closed by grants and need no policy.
  -- A column grant reaches the table just as a table grant does.
  ------------------------------------------------------------------
  for v_row in
    select c.relname, cmd
    from public.platform_table_classification t
    join pg_class c on c.relname = t.table_name
    join pg_namespace n on n.oid = c.relnamespace and n.nspname = 'public'
    cross join unnest(array['r', 'a', 'w', 'd']) as cmd
    where t.kind in ('tenant', 'mixed')
      and c.relkind = 'r'
      and c.relrowsecurity
      and exists (
        select 1 from pg_attribute a
        where a.attrelid = c.oid and a.attname = 'company_id'
          and a.attnum > 0 and not a.attisdropped
      )
      and exists (
        select 1 from pg_roles r
        where r.rolname in ('anon', 'authenticated')
          and (has_table_privilege(r.rolname, c.oid, 'SELECT, INSERT, UPDATE, DELETE')
            or has_any_column_privilege(r.rolname, c.oid, 'SELECT, INSERT, UPDATE'))
      )
      and not exists (
        select 1 from pg_policy p
        where p.polrelid = c.oid
          and not p.polpermissive
          and p.polcmd in (cmd, '*')
          and coalesce(pg_get_expr(p.polqual, p.polrelid), '')
              || coalesce(pg_get_expr(p.polwithcheck, p.polrelid), '') like '%company_id%'
      )
  loop
    v_failures := v_failures || format(
      'F-6: %I is reachable by a client role but has no restrictive company guard for command %s',
      v_row.relname, v_row.cmd);
  end loop;

  ------------------------------------------------------------------
  -- F-6: row level security is enabled everywhere.
  ------------------------------------------------------------------
  for v_row in
    select c.relname
    from pg_class c
    join pg_namespace n on n.oid = c.relnamespace and n.nspname = 'public'
    where c.relkind = 'r' and not c.relrowsecurity
  loop
    v_failures := v_failures || format('F-6: table %I has row level security disabled', v_row.relname);
  end loop;

  ------------------------------------------------------------------
  -- F-3: no row in a tenant-classified table without a tenant. Tables that
  -- legitimately hold platform rows are classified "mixed" and must declare what
  -- NULL means (enforced by a check constraint on the classification table).
  -- Protected technical intake deliberately keeps legal attribution NULL. Only
  -- its existing private birth predicate proves that subtype; raw/legacy rows,
  -- public flags and unrelated children do not. Recognize retained provenance,
  -- not current actor/endpoint permission, without granting any business effect.
  ------------------------------------------------------------------
  if to_regprocedure('gridex_unattributed_intake.is_birth_v1(public.ediel_messages,boolean)') is not null then
    execute 'select coalesce(array_agg(m.id), ''{}''::uuid[])
      from public.ediel_messages m where m.company_id is null
        and gridex_unattributed_intake.is_birth_v1(m, false) is true'
      into v_technical_originals;
  end if;
  -- Before that authority exists, the empty set retains strict NULL rejection.

  -- A mail that could not be read has no Ediel address to derive a company from. Its diagnostic
  -- row is accepted only when it names one retained mail in every place and the mail itself still
  -- has no company (or the diagnostic is cancelled). A missing column reads as NULL and is rejected.
  -- Every column that is not listed here must be empty, so a party, a reference, a parsed message
  -- or a company anywhere else on the row is still a breach. Only columns that end in _status or
  -- _at are exempt: they hold states and clocks. Rows written before 2026-12 also carry the
  -- letter text and the mail's own headers.
  if to_regclass('public.ediel_messages') is not null and to_regclass('public.inbound_email_messages') is not null then
    execute $unreadable$
      select coalesce(array_agg(m.id), '{}'::uuid[])
      from public.ediel_messages m
      cross join lateral (select to_jsonb(m) as row) d
      join public.inbound_email_messages i on i.id::text = d.row ->> 'inbound_email_message_id'
      where m.company_id is null
        and d.row ->> 'direction' = 'inbound'
        and d.row ->> 'message_standard' = 'email'
        and d.row ->> 'message_family' = 'OTHER'
        and d.row ->> 'message_code' = 'OTHER'
        and d.row ->> 'transport_type' = 'email'
        and d.row ->> 'status' in ('failed', 'cancelled')
        and d.row ->> 'processing_status' in ('missing_payload', 'smime_decrypt_failed')
        and d.row ->> 'tenant_resolution_status' = 'tenant_unresolved'
        and d.row ->> 'business_match_status' = 'business_blocked'
        and d.row #>> '{validation_report,inboundEmailMessageId}' = i.id::text
        and d.row ->> 'environment' = i.environment::text
        and coalesce(d.row ->> 'raw_payload', '') !~ 'UN[ABH][^A-Za-z]'
        and (i.company_id is null or d.row ->> 'status' = 'cancelled')
        and case when jsonb_typeof(d.row -> 'validation_report') = 'object'
          then (d.row -> 'validation_report') - $1 = '{}'::jsonb end
        and not exists (
          select 1 from jsonb_each(d.row) f
          where f.value not in ('null'::jsonb, 'false'::jsonb, '{}'::jsonb, '[]'::jsonb) and f.key !~ '_(status|at)$'
            and f.key not in ('id', 'direction', 'message_standard', 'message_family', 'message_code', 'environment', 'test_flag', 'status',
              'transport_type', 'raw_payload', 'validation_report', 'failure_reason', 'inbound_email_message_id', 'requires_contrl', 'created_by', 'updated_by'))
    $unreadable$ into v_unreadable_mails using v_report_keys;
  end if;
  for v_row in
    select c.relname
    from public.platform_table_classification t
    join pg_class c on c.relname = t.table_name
    join pg_namespace n on n.oid = c.relnamespace and n.nspname = 'public'
    where t.kind = 'tenant' and c.relkind = 'r'
      and exists (
        select 1 from pg_attribute a
        where a.attrelid = c.oid and a.attname = 'company_id'
          and a.attnum > 0 and not a.attisdropped
      )
  loop
    if v_row.relname = 'ediel_messages' then
      execute 'select count(*) from public.ediel_messages
        where company_id is null and not (id = any($1))'
        into v_count using v_technical_originals || v_unreadable_mails;
    elsif v_row.relname = 'ediel_message_events' then
      execute 'select count(*) from public.ediel_message_events e
        where e.company_id is null and not exists (
          select 1 from public.ediel_messages m
          where m.id = e.ediel_message_id and m.company_id is null
            and m.id = any($1))
        -- The diagnostic of an unreadable mail gets no events. Until 2026-12 automation noted that it
        -- skipped the row. Any other event, such as an acknowledgement, is a breach.
        and not exists (
          select 1 from public.ediel_messages m
          cross join lateral (select to_jsonb(e) as row, ''{"direction":"inbound","standard":"email"}''::jsonb as note) d
          where m.id = e.ediel_message_id and m.id = any($2)
            and d.row ->> ''event_type'' = ''manual_note'' and d.row ->> ''event_status'' = ''warning''
            and d.row -> ''payload'' = d.note and coalesce(d.row -> ''event_payload'', d.note) in (d.note, ''null''::jsonb)
            and coalesce(d.row ->> ''message_id'', m.id::text) = m.id::text
            and coalesce(d.row -> ''metadata'', ''{}''::jsonb) in (''{}''::jsonb, ''null''::jsonb))'
        into v_count using v_technical_originals, v_unreadable_mails;
    elsif v_row.relname = 'ediel_unresolved_items' then
      execute 'select count(*) from public.ediel_unresolved_items u
        where u.company_id is null and not exists (
          select 1 from public.ediel_messages m
          where m.id = u.source_message_id and m.company_id is null
            and m.id = any($1)
            and u.environment is not distinct from m.environment)
        -- The platform-only notice about a retained original whose company is not decided
        -- (20261223310000). It names that original, and it keeps NULL when it is resolved
        -- because the original got its company. Any other NULL row is still a breach.
        and not exists (
          select 1 from public.inbound_email_messages i
          where i.id = u.inbound_email_message_id
            and u.extracted_identifiers #>> ''{responseRisk,eventKey}'' = i.id::text
            and u.environment is not distinct from i.environment
            and (i.company_id is null or u.status = ''resolved''))
        -- The platform case for a mail that could not be read: it points at the diagnostic row
        -- recognized above and names the same mail. When the environment of the mail cannot be
        -- verified there is no diagnostic row, and the case then states neither. As above, every
        -- column that is not listed must be empty: no party, no candidate company, no payload.
        and not exists (
          select 1 from public.inbound_email_messages i
          cross join lateral (select to_jsonb(u) as row) d
          left join public.ediel_messages m on m.id = u.source_message_id and m.id = any($2)
            and to_jsonb(m) ->> ''inbound_email_message_id'' = i.id::text
          where i.id::text = d.row #>> ''{extracted_identifiers,inboundEmailMessageId}''
            and coalesce(d.row ->> ''inbound_email_message_id'', i.id::text) = i.id::text
            and case when u.source_message_id is null then u.environment is null and d.row ->> ''inbound_email_message_id'' is not null
              else m.id is not null and u.environment is not distinct from i.environment end
            and (i.company_id is null or u.status = ''resolved'')
            and d.row ->> ''issue_type'' = ''inbound_mail_processing_blocked''
            and d.row ->> ''message_family'' = ''OTHER'' and d.row ->> ''message_code'' = ''OTHER''
            and case when jsonb_typeof(d.row -> ''extracted_identifiers'') = ''object''
              then (d.row -> ''extracted_identifiers'') - array[''inboundEmailMessageId'', ''validationReport'', ''responseRisk''] = ''{}''::jsonb end
            and case coalesce(jsonb_typeof(d.row #> ''{extracted_identifiers,validationReport}''), ''absent'') when ''absent'' then true
              when ''object'' then (d.row #> ''{extracted_identifiers,validationReport}'') - $3 = ''{}''::jsonb end
            and not exists (
              select 1 from jsonb_each(d.row) f
              where f.value not in (''null''::jsonb, ''false''::jsonb, ''{}''::jsonb, ''[]''::jsonb) and f.key !~ ''_(status|at)$''
                and f.key not in (''id'', ''source_message_id'', ''inbound_email_message_id'', ''environment'', ''issue_type'', ''severity'', ''status'', ''reason'',
                  ''message_family'', ''message_code'', ''raw_message_type'', ''extracted_identifiers'', ''assigned_to'', ''created_by'', ''resolved_by'')))'
        into v_count using v_technical_originals, v_unreadable_mails, v_report_keys;
    else
      execute format('select count(*) from public.%I where company_id is null', v_row.relname)
        into v_count;
    end if;
    if v_count > 0 then
      v_failures := v_failures || format(
        'F-3: tenant table %I holds %s row(s) with no company_id', v_row.relname, v_count);
    end if;
  end loop;

  ------------------------------------------------------------------
  -- F-8/F-10/F-11: unique business keys on tenant tables include company_id.
  --
  -- Exempt: primary and surrogate keys; keys scoped transitively through a parent
  -- id that is itself tenant-bound; credentials and tokens, where global
  -- uniqueness is the point; and market-level identifiers listed by name with a
  -- reason.
  ------------------------------------------------------------------
  for v_row in
    select c.relname as tbl, i.relname as idx
    from pg_index x
    join pg_class i on i.oid = x.indexrelid
    join pg_class c on c.oid = x.indrelid
    join pg_namespace n on n.oid = c.relnamespace and n.nspname = 'public'
    join public.platform_table_classification t
      on t.table_name = c.relname and t.kind in ('tenant', 'mixed')
    where x.indisunique
      and not x.indisprimary
      and pg_get_indexdef(x.indexrelid) not like '%company_id%'
      and pg_get_indexdef(x.indexrelid) !~ '\(id\)'
      and i.relname not in (
        -- an EDIEL ID identifies a market actor, not a tenant
        'ediel_actor_settings_unique_active_production_ediel_idx',
        'ux_ediel_actor_settings_active_actor',
        -- inbound de-duplication is a platform-level idempotency concern: the same
        -- physical message must be ingested once, and the key must keep working
        -- while the tenant is still unresolved
        'ediel_messages_inbound_interchange_uidx',
        'ediel_messages_inbound_mailbox_uidx',
        'ediel_messages_inbound_transaction_external_uidx',
        'ediel_messages_mailbox_message_unique',
        -- storage paths embed generated ids and are unique by construction
        'customer_contract_documents_storage_uidx',
        -- public event reference: database-generated random 128-bit opaque token
        -- (20261202060600, format-checked); global uniqueness is the point, like a token
        'domain_events_public_event_id_uidx',
        -- one notice per retained original while its company is undecided: the key is the
        -- id of that original and company_id is NULL, so it could not separate anything
        'ediel_unresolved_items_response_risk_uidx',
        -- one current decision per part of a centrally held mail. The key must span
        -- companies: with company_id in it the same part could go to two of them
        'manual_inbound_attachment_decisions_current_uidx'
      )
      and pg_get_indexdef(x.indexrelid) !~ '\((customer_id|contract_id|customer_contract_id|contract_offer_id|price_plan_id|price_plan_version_id|contract_product_version_id|contract_publication_version_id|invoice_id|series_id|session_id|test_run_id|run_id|campaign_id|billing_underlay_id|pricing_run_id|domain_event_id|ediel_message_id|source_message_id|message_id|inbound_email_message_id|mailbox_id|attempt_id|import_id|import_run_id|import_batch_id|webhook_subscription_id|api_client_id|onboarding_operation_id|portfolio_price_id|forecast_run_id|communication_route_id|route_profile_id|certificate_id|email_setting_id|contract_price_option_id|outbound_request_id|related_message_id|profile_id|rule_profile_id|user_id|source_type|source_id|source_table|legacy_legal_bundle_id|repair_key|remediation_type|conflict_fingerprint|source_hash|lock_key|idempotency_key|accept_token_hash|token|token_hash|key_prefix|quote_reference|reference|batch_key|profile_key|upload_idempotency_key|automation_key|case_reference|platform_grid_owner_id|provider|environment|message_family|test_suite|smtp_email)'
  loop
    v_failures := v_failures || format(
      'F-8/F-10: unique index %I on tenant table %I is not scoped by company_id', v_row.idx, v_row.tbl);
  end loop;

  ------------------------------------------------------------------
  -- F-13: every view runs as the invoker.
  ------------------------------------------------------------------
  for v_row in
    select c.relname
    from pg_class c
    join pg_namespace n on n.oid = c.relnamespace and n.nspname = 'public'
    where c.relkind = 'v'
      and coalesce(
        (select option_value from pg_options_to_table(c.reloptions) where option_name = 'security_invoker'),
        'unset'
      ) <> 'true'
  loop
    v_failures := v_failures || format('F-13: view %I does not set security_invoker', v_row.relname);
  end loop;

  ------------------------------------------------------------------
  -- F-14: no policy targets roles that cannot reach the table. Such a policy has
  -- no effect and only makes the policy set harder to reason about.
  ------------------------------------------------------------------
  select count(*) into v_count
  from pg_policy pol
  join pg_class c on c.oid = pol.polrelid
  join pg_namespace n on n.oid = c.relnamespace and n.nspname = 'public'
  where pol.polroles <> '{0}'::oid[]
    and not exists (
      select 1 from unnest(pol.polroles) as role_oid
      join pg_roles r on r.oid = role_oid
      where has_table_privilege(r.rolname, c.oid, 'SELECT, INSERT, UPDATE, DELETE')
        or has_any_column_privilege(r.rolname, c.oid, 'SELECT, INSERT, UPDATE')
    );

  if v_count > 0 then
    v_failures := v_failures || format(
      'F-14: %s policy/policies target roles with no privileges on their table and are inert', v_count);
  end if;

  ------------------------------------------------------------------
  -- F-16: the permission resolvers return another user's permission set and must
  -- stay off the client RPC surface. Policies reach them through the SECURITY
  -- DEFINER predicates, which do not require the caller to hold EXECUTE.
  ------------------------------------------------------------------
  for v_row in
    select p.oid::regprocedure::text as signature, r.rolname
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace and n.nspname = 'public'
    cross join (values ('anon'), ('authenticated')) as r(rolname)
    where p.proname in ('gridex_get_user_permissions', 'gridex_get_user_permissions_in_company')
      and has_function_privilege(r.rolname, p.oid, 'EXECUTE')
  loop
    v_failures := v_failures || format(
      'F-16: %s is executable by %s and is reachable as REST RPC', v_row.signature, v_row.rolname);
  end loop;

  -- No SECURITY DEFINER function in public may be executable by anon.
  for v_row in
    select p.oid::regprocedure::text as signature
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace and n.nspname = 'public'
    where p.prosecdef
      and has_function_privilege('anon', p.oid, 'EXECUTE')
  loop
    v_failures := v_failures || format(
      'F-16: SECURITY DEFINER function %s is executable by anon', v_row.signature);
  end loop;

  ------------------------------------------------------------------
  -- F-7: platform roles are global, company roles are not.
  ------------------------------------------------------------------
  select count(*) into v_count
  from public.user_roles ur
  join public.roles r on r.id = ur.role_id
  where (
    public.gridex_normalize_platform_role(coalesce(r.key, r.name)) in ('super_admin', 'platform_admin')
      and ur.company_id is not null
  ) or (
    public.gridex_normalize_platform_role(coalesce(r.key, r.name)) not in ('super_admin', 'platform_admin')
      and ur.company_id is null
  );

  if v_count > 0 then
    v_failures := v_failures || format(
      'F-7: %s user_role row(s) have an inconsistent platform/company scope', v_count);
  end if;

  ------------------------------------------------------------------
  if array_length(v_failures, 1) > 0 then
    raise exception E'Tenant isolation invariants failed (% breach(es)):\n  - %',
      array_length(v_failures, 1), array_to_string(v_failures, E'\n  - ');
  end if;

  raise notice 'Tenant isolation invariants: all checks passed.';
end
$$;
