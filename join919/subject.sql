-- Private test only. No public grants. No state transition, no delivery.
begin;
create function gridex_first_z03.review_subject_v1(
 p_company uuid, p_binding uuid, p_customer uuid, p_contract uuid)
 returns text language plpgsql security definer set search_path=pg_catalog set timezone='UTC' as $$
declare actor uuid:=auth.uid(); proof text;
begin
 if actor is null or auth.role() is distinct from 'authenticated'
    or public.gridex_is_current_session_allowed() is not true then
  raise exception 'first_z03_review_unavailable' using errcode='42501';
 end if;
 perform 1 from gridex_first_z03.owner_bindings b
   join public.company_memberships m on m.id=b.membership_id and m.company_id=b.company_id and m.user_id=b.owner_user_id
   join public.ediel_production_state s on s.company_id=b.company_id
   join public.companies c on c.id=b.company_id
   where b.company_id=p_company and b.owner_user_id=actor and b.id=p_binding and b.require_platform_owner and b.revoked_at is null
   for share of m,s,c;
 if not found then raise exception 'first_z03_review_unavailable' using errcode='42501'; end if;
 perform 1 from gridex_first_z03.owner_bindings b
   where b.id=p_binding and b.company_id=p_company and b.owner_user_id=actor and b.require_platform_owner and b.revoked_at is null
   for share;
 if not found or not exists(select from gridex_first_z03.current_owner_v1(p_company)
   where binding_id=p_binding and actor_id=actor and not approved) then
  raise exception 'first_z03_review_unavailable' using errcode='42501';
 end if;
 -- All rows are read again under locks, including the meter and the selected customer site.
 select encode(sha256(convert_to(jsonb_build_array('first-z03-review/1',actor,p_binding,
   encode(gridex_first_z03.source_v1(r,p_binding),'hex'),to_jsonb(r),to_jsonb(p),to_jsonb(s))::text,'UTF8')),'hex')
 into proof
 from public.customer_contracts r
 join public.customers u on u.company_id=r.company_id and u.id=r.customer_id
 join public.customer_sites s on s.company_id=r.company_id and s.customer_id=r.customer_id
   and s.id=coalesce(r.customer_site_id,r.site_id)
 join public.metering_points p on p.company_id=r.company_id and p.customer_id=r.customer_id
   and p.id=r.metering_point_id and p.site_id=s.id and (p.customer_site_id is null or p.customer_site_id=s.id)
 where r.company_id=p_company and r.customer_id=p_customer and r.id=p_contract
   and (r.site_id is null or r.site_id=s.id) and r.status in ('draft','pending_signature','signature_failed')
   and r.signed_at is null and r.energy_direction='consumption' and u.merged_into_customer_id is null
   and gridex_first_z03.source_v1(r,p_binding) is not null
   and p.grid_owner_id is not null and p.normalized_metering_point_id is not null
   and p.normalized_metering_point_id ~ '^[0-9]{18}$' and not p.is_test_data
   and s.normalized_facility_id=p.normalized_metering_point_id and p.product_direction='consumption'
   and s.protected_identity is false
   and (s.selected_grid_owner_id is null or s.selected_grid_owner_id=p.grid_owner_id)
   and (s.grid_owner_id is null or s.grid_owner_id=p.grid_owner_id)
 for share of r,u,s,p;
 if not found or proof is null or public.gridex_is_current_session_allowed() is not true
  or not exists(select from gridex_first_z03.current_owner_v1(p_company)
   where binding_id=p_binding and actor_id=actor and not approved) then
  raise exception 'first_z03_review_unavailable' using errcode='42501';
 end if;
 return proof;
end $$;
revoke all on function gridex_first_z03.review_subject_v1(uuid,uuid,uuid,uuid) from public,anon,authenticated,service_role;
commit;
