-- Isolated model only. The session, immutable review proof and explicit choice
-- must be passed by the owner path. No new public caller is granted.
begin;
create function gridex_first_z03.confirm_reviewed_v1(
 p_company uuid, p_binding uuid, p_customer uuid, p_contract uuid, p_review text, p_confirm boolean)
 returns boolean language plpgsql security definer set search_path=pg_catalog as $$
declare current_proof text;
begin
 if p_confirm is not true or p_review is null or p_review !~ '^[0-9a-f]{64}$' then
  raise exception 'first_z03_review_required' using errcode='42501';
 end if;
 current_proof:=gridex_first_z03.review_subject_v1(p_company,p_binding,p_customer,p_contract);
 if current_proof is distinct from p_review then
  raise exception 'first_z03_review_changed' using errcode='42501';
 end if;
 -- Do not wait on another confirmation that already shares the same binding.
 perform 1 from gridex_first_z03.owner_bindings b
  where b.id=p_binding and b.company_id=p_company and b.owner_user_id=auth.uid() and b.revoked_at is null
  for update nowait;
 if not found then raise exception 'first_z03_review_unavailable' using errcode='42501'; end if;
 return public.gridex_confirm_first_z03_v1(p_company,p_binding,p_customer,p_contract,true);
end $$;
revoke all on function gridex_first_z03.confirm_reviewed_v1(uuid,uuid,uuid,uuid,text,boolean)
 from public,anon,authenticated,service_role;
commit;
