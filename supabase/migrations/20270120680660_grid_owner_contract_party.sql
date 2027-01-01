-- PROD-321. Part eller ombud är en uppgift om originalet, aldrig ett val av sändningsväg.
begin;
set local lock_timeout='5s';
set local check_function_bodies=on;

alter table public.grid_owner_access_agreements
 add column confirmed_party_kind text,
 add column confirmed_party_name text,
 add column party_confirmed_by uuid,
 add column party_confirmed_at timestamptz,
 add column party_revision bigint not null default 0,
 add constraint grid_owner_party_complete check (
   (confirmed_party_kind is null and confirmed_party_name is null and party_confirmed_at is null and party_confirmed_by is null)
   or (confirmed_party_kind is not null and confirmed_party_kind in ('party','agent')
     and confirmed_party_name is not null and length(btrim(confirmed_party_name)) between 1 and 200
     and party_confirmed_at is not null and party_confirmed_by is not null)
 );

-- Ett nytt original får aldrig ärva det gamla beslutet. Även en samtidig
-- ändring av andra uppgifter innebär att den öppna sidan måste läsas om.
create function public.gridex_grid_owner_party_revision_v1() returns trigger
language plpgsql set search_path=pg_catalog as $$
begin
 new.party_revision:=old.party_revision+1;
 if (new.company_id,new.grid_owner_id,new.agreement_scope,new.agreement_type,new.agreement_reference,
     new.external_agreement_number,new.signed_at,new.document_id,new.document_path,new.valid_from,new.valid_to)
   is distinct from
    (old.company_id,old.grid_owner_id,old.agreement_scope,old.agreement_type,old.agreement_reference,
     old.external_agreement_number,old.signed_at,old.document_id,old.document_path,old.valid_from,old.valid_to)
 then
  new.confirmed_party_kind:=null;
  new.confirmed_party_name:=null;
  new.party_confirmed_at:=null;
  new.party_confirmed_by:=null;
 end if;
 return new;
end $$;
revoke all on function public.gridex_grid_owner_party_revision_v1() from public,anon,authenticated,service_role;
create trigger gridex_grid_owner_party_revision before update on public.grid_owner_access_agreements
 for each row execute function public.gridex_grid_owner_party_revision_v1();

-- Beräkna förval från bekräftade original vid läsning, aldrig från andra förval.
-- En motsägelse, ändrad handling eller arkiverad förlaga gör förvalet ogiltigt direkt.
create view public.gridex_grid_owner_party_register_v1 with (security_invoker=true) as
 select a.*, g.name as grid_owner_name,
   (a.document_id is not null or nullif(btrim(a.document_path),'') is not null) as has_document,
   coalesce(a.confirmed_party_kind,matching.kind) as party_kind,
   coalesce(a.confirmed_party_name,matching.name) as party_name,
   case when a.confirmed_party_kind is not null then 'confirmed'
        when matching.kind is not null then 'same_document' else 'unknown' end as party_source
 from public.grid_owner_access_agreements a
 left join public.grid_owners g on g.id=a.grid_owner_id and (g.company_id=a.company_id or g.company_id is null)
 left join lateral (
   select min(b.confirmed_party_kind) as kind,min(b.confirmed_party_name) as name
   from public.grid_owner_access_agreements b
   where a.confirmed_party_kind is null and g.id is not null
     and b.company_id=a.company_id and b.grid_owner_id=a.grid_owner_id and b.id<>a.id
     and b.confirmed_party_kind is not null and b.status not in ('archived','blocked')
     and b.agreement_scope=a.agreement_scope and b.agreement_type=a.agreement_type
     and b.signed_at=a.signed_at and b.signed_at<=statement_timestamp()
     and b.valid_from is not distinct from a.valid_from and b.valid_to is not distinct from a.valid_to
     and b.agreement_reference is not distinct from a.agreement_reference
     and b.external_agreement_number=a.external_agreement_number and nullif(btrim(a.external_agreement_number),'') is not null
     and b.document_id is not distinct from a.document_id and b.document_path is not distinct from a.document_path
     and (a.document_id is not null or
       (a.document_path ~ ('^[a-zA-Z0-9._-]+:'||a.company_id::text||'/'||a.grid_owner_id::text||'/[a-zA-Z0-9._-]+$')
        and a.document_path not like '%..%'))
   having count(distinct (b.confirmed_party_kind,b.confirmed_party_name))=1
 ) matching on true;
revoke all on public.gridex_grid_owner_party_register_v1 from public,anon,authenticated,service_role;
grant select on public.gridex_grid_owner_party_register_v1 to service_role;

create function public.gridex_confirm_grid_owner_party_v1(p_company_id uuid,p_actor_user_id uuid,
 p_agreement_id uuid,p_revision bigint,p_kind text,p_name text,p_original_checked boolean)
returns text language plpgsql security invoker set search_path=pg_catalog as $$
declare a public.grid_owner_access_agreements;
begin
 if p_original_checked is not true or p_kind is null or p_kind not in ('party','agent')
   or nullif(btrim(p_name),'') is null or length(btrim(p_name))>200 or p_name ~ '[[:cntrl:]]'
 then raise exception 'party_input_required' using errcode='22023'; end if;
 perform 1 from public.companies c
 join public.company_memberships m on m.company_id=c.id and m.user_id=p_actor_user_id
 where c.id=p_company_id and c.status in ('active','onboarding') and c.is_active and not c.is_paused and c.archived_at is null
   and m.status='active' and m.is_active and m.accepted_at<=now() and m.disabled_at is null
   and m.removed_at is null and m.suspended_at is null
   and m.membership_role in ('owner','admin','company_admin','operations','support','member')
 for share of c,m;
 if not found or public.gridex_actor_has_company_permission(p_actor_user_id,p_company_id,'contracts.write') is not true
 then raise exception 'party_review_denied' using errcode='42501'; end if;

 select * into a from public.grid_owner_access_agreements
 where company_id=p_company_id and id=p_agreement_id for update;
 if not found or a.party_revision is distinct from p_revision or a.status in ('blocked','archived')
    or a.signed_at is null or a.signed_at>statement_timestamp()
    or (a.document_id is null and nullif(btrim(a.document_path),'') is null and nullif(btrim(a.external_agreement_number),'') is null)
    or not exists(select from public.grid_owners g where g.id=a.grid_owner_id and (g.company_id=p_company_id or g.company_id is null))
 then raise exception 'party_review_unavailable' using errcode='23514'; end if;
 update public.grid_owner_access_agreements set confirmed_party_kind=p_kind,confirmed_party_name=btrim(p_name),
   party_confirmed_by=p_actor_user_id,party_confirmed_at=clock_timestamp(),updated_by=p_actor_user_id,updated_at=clock_timestamp()
 where id=a.id and company_id=p_company_id;
 insert into public.audit_logs(request_id,correlation_id,resource_type,resource_id,actor_type,actor_user_id,
   company_id,entity_type,entity_id,action,old_values,new_values,metadata)
 values(gen_random_uuid(),gen_random_uuid(),'grid_owner_agreement',a.id::text,'user',p_actor_user_id,
   p_company_id,'grid_owner_agreement',a.id::text,'grid_owner_party_confirmed',
   jsonb_build_object('kind',a.confirmed_party_kind,'name',a.confirmed_party_name),
   jsonb_build_object('kind',p_kind,'name',btrim(p_name)),jsonb_build_object('revision',p_revision,'original_checked',true));
 return 'confirmed';
end $$;
revoke all on function public.gridex_confirm_grid_owner_party_v1(uuid,uuid,uuid,bigint,text,text,boolean)
 from public,anon,authenticated;
grant execute on function public.gridex_confirm_grid_owner_party_v1(uuid,uuid,uuid,bigint,text,text,boolean) to service_role;
commit;
