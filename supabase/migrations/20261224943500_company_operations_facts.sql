-- What each company still lacks before it can be run: one read-only collection for the platform page
-- "Juridik per bolag". It returns stored facts only; the application decides what is missing, with the
-- same rules as the pages where the facts are filled in. No customer data and no secrets.
--
-- Callable by service_role only. The page is guarded by platform.legal_readiness (platform administrators).
begin;
set local lock_timeout = '3s';

create function public.gridex_company_operations_facts_v1()
returns table (
  company_id uuid, company_name text, company_status text, phone text, website text, support_email text,
  has_owner boolean, email_settings jsonb, payment_method_count integer, templates jsonb, offers jsonb)
language sql stable security definer
set search_path = pg_catalog, public, pg_temp as $$
  select c.id, c.name, c.status, nullif(btrim(c.phone), ''), nullif(btrim(c.website), ''), nullif(btrim(c.support_email), ''),
    -- The same condition as gridex_contract_document_template_require_owner_v1.
    exists (
      select 1 from public.company_memberships m
      where m.company_id = c.id and m.membership_role = 'owner' and m.status = 'active' and coalesce(m.is_active, false)
        and m.disabled_at is null and m.removed_at is null and m.suspended_at is null),
    (select jsonb_build_object('is_active', s.is_active, 'sender_mode', s.sender_mode, 'fallback_allowed', s.fallback_allowed,
        'verification_status', s.verification_status, 'sender_email', s.sender_email, 'sender_name', s.sender_name, 'domain', s.domain)
      from public.company_email_settings s where s.company_id = c.id order by s.is_active desc, s.updated_at desc limit 1),
    coalesce((select cardinality(p.methods) from public.company_payment_method_settings p where p.company_id = c.id), 0),
    coalesce((
      select jsonb_agg(jsonb_build_object('product_key', t.product_key, 'customer_kind', t.customer_kind, 'version_id', v.id)
        order by t.product_key, t.customer_kind)
      from public.contract_document_templates t
      join public.contract_document_template_versions v
        on v.template_id = t.id and v.company_id = t.company_id and v.status = 'published'
      where t.company_id = c.id), '[]'::jsonb),
    coalesce((
      select jsonb_agg(jsonb_build_object('id', o.id, 'name', o.name, 'contract_type', o.contract_type,
          'customer_type', o.customer_type, 'snapshot', o.snapshot) order by o.name, o.id)
      from (
        select co.id, co.name, co.contract_type, co.customer_type,
          -- Only what the mix and the markup rule are read from.
          (select coalesce(jsonb_object_agg(entry.key, entry.value), '{}'::jsonb)
            from jsonb_each(case when jsonb_typeof(co.commercial_snapshot) = 'object' then co.commercial_snapshot else '{}'::jsonb end) entry
            where entry.key in ('spot_weight_percent', 'portfolio_weight_percent', 'fixed_weight_percent', 'mix', 'portfolio_method',
              'base_components', 'base_price_components_snapshot', 'price_components', 'price_components_snapshot')) as snapshot
        from public.contract_offers co
        where co.company_id = c.id and co.lifecycle_status = 'published' and co.superseded_at is null
          and co.energy_direction is distinct from 'production'
          and (co.valid_to is null or co.valid_to >= (now() at time zone 'Europe/Stockholm')::date)
        union all
        -- Website offers from before the shared catalogue have no source offer.
        select w.id, w.public_name, w.contract_type, w.customer_type,
          jsonb_strip_nulls(jsonb_build_object('spot_weight_percent', w.spot_weight_percent,
            'portfolio_weight_percent', w.portfolio_weight_percent, 'fixed_weight_percent', w.fixed_weight_percent))
        from public.public_contract_offers w
        where w.company_id = c.id and w.publication_status = 'published' and not w.is_archived and w.source_contract_offer_id is null
          and w.energy_direction is distinct from 'production'
          and (w.valid_to is null or w.valid_to >= (now() at time zone 'Europe/Stockholm')::date)
      ) o), '[]'::jsonb)
  from public.companies c
  where c.status in ('active', 'onboarding')
  order by c.name, c.id
$$;
comment on function public.gridex_company_operations_facts_v1() is
  'Stored facts per active or onboarding company for the platform overview of what is missing. Service role only.';
revoke all on function public.gridex_company_operations_facts_v1() from public, anon, authenticated;
grant execute on function public.gridex_company_operations_facts_v1() to service_role;

commit;
