-- Only a private transaction model for first internal publication.
-- Caller must independently authorize the three rights and the company.
-- No grant, security definer or installation in a product schema.
create function pg_temp.first_internal(c uuid,o uuid,u uuid) returns uuid
 language plpgsql security invoker as $$
declare
 offer public.contract_offers; a public.tenant_contract_assignments; version uuid; outcome jsonb;
begin
 perform public.gridex_assert_contract_permission(u,'contracts.publish');
 perform public.gridex_assert_contract_permission(u,'pricing.publish');
 perform public.gridex_assert_contract_permission(u,'contracts.publish.internal');
 select * into strict offer from public.contract_offers where company_id=c and id=o
   and lifecycle_status in ('draft','ready') and energy_direction='consumption' for update nowait;
 select * into strict a from public.tenant_contract_assignments where company_id=c
   and contract_product_version_id=offer.contract_product_version_id for update nowait;
 if a.internal_sales_allowed is not true then raise exception 'internal_sales_denied' using errcode='ZX941'; end if;
 if a.website_publication_allowed is distinct from false or a.api_publication_allowed is distinct from false
   or exists(select from public.contract_publications p where p.assignment_id=a.id)
   or exists(select from public.tenant_contract_channels t where t.assignment_id=a.id and t.channel<>'internal')
 then raise exception 'not_initial_internal_only'; end if;
 outcome:=public.gridex_publish_internal_contract_version(c,o,u);
 if outcome->>'ok' is distinct from 'true' or outcome->>'changed' is distinct from 'true' then
   raise exception 'version_not_ready' using errcode='ZX942';
 end if;
 if not exists(select from public.contract_offers x join public.tenant_contract_assignments t
    on x.company_id=t.company_id and x.contract_product_version_id=t.contract_product_version_id
    where x.id=o and x.company_id=c and x.lifecycle_status='published' and t.id=a.id and t.status='active'
      and t.internal_sales_allowed and not t.website_publication_allowed and not t.api_publication_allowed
      and x.contract_product_version_id=offer.contract_product_version_id and x.price_plan_version_id=offer.price_plan_version_id
      and x.price_book_id=offer.price_book_id and x.legal_bundle_version_id is not null)
 then raise exception 'internal_assignment_changed'; end if;
 outcome:=public.gridex_publish_contract_channel(c,o,'internal',u);
 if outcome->>'ok' is distinct from 'true' or outcome->>'affected_public_offers' is distinct from '0'
   or outcome->>'channel' is distinct from 'internal' then raise exception 'internal_channel_not_ready';end if;
 select p.id into strict version from public.contract_publication_versions p
 join public.contract_publications h on p.contract_publication_id=h.id and h.assignment_id=a.id and h.channel='internal' and h.status='published'
 join public.canonical_internal_contract_offers_v v on v.id=o and v.company_id=c and v.contract_product_version_id=p.contract_product_version_id
 where p.channel='internal' and p.status='published' and p.locked_at is not null
   and p.price_plan_version_id=offer.price_plan_version_id and p.price_book_id=offer.price_book_id
   and p.legal_bundle_version_id=v.legal_bundle_version_id and p.contract_product_version_id=offer.contract_product_version_id
   and v.currently_sellable and v.internally_sellable_now and not v.website_available_now and not v.api_available_now
   and not v.website_publication_allowed and not v.api_publication_allowed
   and cardinality(public.gridex_validate_publication_graph_v1(p.id))=0;
 return version;
end $$;
