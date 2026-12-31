from pathlib import Path
from hashlib import sha256
import re
def checked(path,h):
    p=Path(path).read_bytes()
    assert sha256(p).hexdigest()==h,path
    return p.decode()
base=checked('../renumber1033/20270120679288_first_z03_owner_consent.sql','129968c6fb2006bddaf1086614c3d6c7a94277082ed8b6dd8e7f70ddf688da34')
ver=checked('../chain1080/v2.sql','a0db4e36c70b3954e42706a7613853ade9acc88c2a2f70f5467145c08cf55c06')
model=checked('../decision916/preview.sql','8eae77e68c24df098d198bebf444edc32d30a262878eb5fbf906b821ecad923b')
def fn(file,name):
    marker='create function '+name+'('
    assert file.count(marker)==1
    return marker+file.split(marker,1)[1].split('$$;',1)[0]+'$$;'
def once(s,a,b):
    assert s.count(a)==1,a
    return s.replace(a,b)
ns='gridex_first_z03.'
guards=[]
for sig in ('public.gridex_confirm_first_z03_v1(uuid,uuid,uuid,uuid,boolean)',
            ns+'preference_v1(uuid)',ns+'allows_v1(public.customer_contracts,uuid)',
            ns+'current_owner_v1(uuid)',ns+'source_v1(public.customer_contracts,uuid)',
            ns+'version_basis_v1(uuid,uuid,uuid,uuid)',ns+'version_stage_v1(uuid,uuid,uuid,uuid,bytea)',
            ns+'version_signature_v1(uuid,uuid,uuid,uuid,bytea)'):
    routine=fn(ver if '.version_' in sig else base,sig.split('(')[0])
    h=sha256(routine.split('$$')[1].encode()).hexdigest()
    guards.append("    ('"+sig+"'::regprocedure,'"+h+"')")
head="""-- Isolated candidate only. Requires chain1080/v2.sql and 79288. No app entrypoint.
begin;
set local search_path=pg_catalog;
set local check_function_bodies=on;
do $guard$
begin
 if exists (
   select from (values
"""+',\n'.join(guards)+"""
   ) expected(routine,body_sha256)
   left join pg_proc p on p.oid=expected.routine
   where encode(sha256(convert_to(p.prosrc,'UTF8')),'hex') is distinct from expected.body_sha256
 ) then raise exception 'first_review_source_changed' using errcode='55000'; end if;
end $guard$;
-- No updates, invented backfill, sensitive payloads or additional retention keys.
alter table gridex_first_z03.decisions
 add column reviewed_version_hash bytea,
 add column reviewed_display_hash bytea,
 add constraint first_review_complete check (
   (reviewed_version_hash is null and reviewed_display_hash is null) or
   (reviewed_version_hash is not null and reviewed_display_hash is not null
     and octet_length(reviewed_version_hash)=32 and octet_length(reviewed_display_hash)=32)
 );

-- The preview returns only a short summary and an opaque token. The matching
-- version is internal to the insert trigger. Both calls re-read the owner's
-- real context. Do not bind a server action to a client-supplied selection.
create function gridex_first_z03.version_material_v1(c uuid,b uuid,u uuid,k uuid)
 returns table(summary jsonb,proof bytea,basis bytea,original bytea)
 language plpgsql security invoker set search_path=pg_catalog set timezone='UTC' set datestyle='ISO, YMD' as $$
declare
 actor uuid:=auth.uid();
 release_id uuid;
 readiness uuid;
 previous_choices uuid;
 display jsonb;
 ct public.customer_contracts;
begin
 if actor is null or auth.role() is distinct from 'authenticated'
    or public.gridex_is_current_session_allowed() is not true then
   raise exception 'first_review_denied' using errcode='42501';
 end if;
 perform 1 from gridex_first_z03.owner_bindings z
   join public.company_memberships m on m.id=z.membership_id and m.company_id=c and m.user_id=actor
   join public.ediel_production_state s on s.company_id=c
   join public.companies t on t.id=c
   where z.company_id=c and z.owner_user_id=actor and z.id=b
      and z.require_platform_owner and z.revoked_at is null
   for share of m,s,t nowait;
 if not found then raise exception 'first_review_denied' using errcode='42501';end if;
 select z.snapshot_id,z.readiness_id into strict release_id,readiness
   from gridex_first_z03.owner_bindings z
   where z.id=b and z.company_id=c and z.owner_user_id=actor
      and z.require_platform_owner and z.revoked_at is null for share nowait;
 if not exists(select from gridex_first_z03.current_owner_v1(c)
    where binding_id=b and actor_id=actor and not approved)
   then raise exception 'first_review_denied' using errcode='42501';end if;
 select r.* into strict ct from public.customer_contracts r
   join public.customers a on a.company_id=r.company_id and a.id=r.customer_id
   where r.id=k and r.company_id=c and r.customer_id=u
     and r.status in ('draft','pending_signature','signature_failed') and r.signed_at is null
   for share of r,a nowait;
 -- Lock the published data and documents, then the existing intake sources.
 perform 1 from public.contract_publication_versions v
   join public.contract_publications pub on pub.id=v.contract_publication_id
   join public.tenant_contract_assignments ta on ta.id=pub.assignment_id and ta.company_id=c
   join public.contract_product_versions product on product.id=v.contract_product_version_id
   join public.price_plan_versions plan on plan.id=v.price_plan_version_id and plan.company_id=c
   join public.legal_bundle_versions bundle on bundle.id=v.legal_bundle_version_id and bundle.company_id=c
   join public.contract_price_snapshots price on price.id=ct.contract_price_snapshot_id
     and price.company_id=c and price.customer_id=u and price.contract_id=k
   where v.id=ct.contract_publication_version_id
   for share of v,pub,ta,product,plan,bundle,price nowait;
 if not found then raise exception 'first_review_unavailable';end if;
 perform 1 from public.legal_bundle_version_documents d
   where d.legal_bundle_version_id=ct.legal_bundle_version_id order by d.id for share nowait;
 if not found then raise exception 'first_review_unavailable';end if;
 original:=gridex_first_z03.source_v1(ct,b);
 basis:=gridex_first_z03.version_basis_v1(c,b,u,k);
 if original is null or basis is null then raise exception 'first_review_unavailable';end if;
"""
summary=model[model.index(' -- Use short'):model.index(' token:=encode')]
summary=once(summary,"not ('ediel'=any(t.outbound_frozen_channels)) and not ('ediel'=any(o.frozen_channels))",
"""not ('ediel'=any(t.outbound_frozen_channels)) and not ('ediel'=any(o.frozen_channels))
      and not ('*'=any(t.outbound_frozen_channels)) and not ('*'=any(o.frozen_channels))""")
summary=once(summary,'   and a.customer_reference ~',"""   and g.ediel_id not in ('91100','91999')
   and nullif(btrim(t.name),'') is not null and nullif(btrim(g.name),'') is not null
   and a.customer_reference ~""")
middle="""
 if gridex_first_z03.version_stage_v1(c,b,u,k,basis) is distinct from 'review' then
   raise exception 'first_review_changed';end if;
 summary:=display;
 proof:=sha256(convert_to(jsonb_build_array('gridex/first-z03/display/2',
    c,b,u,k,actor,release_id,readiness,previous_choices,encode(original,'hex'),encode(basis,'hex'),display)::text,'UTF8'));
 return next;
exception when no_data_found or too_many_rows then raise exception 'first_review_unavailable';
end $$;
revoke all on function gridex_first_z03.version_material_v1(uuid,uuid,uuid,uuid) from public,anon,authenticated,service_role;

create function gridex_first_z03.version_preview_v1(c uuid,b uuid,u uuid,k uuid)
 returns jsonb language sql security invoker set search_path=pg_catalog as $$
 select jsonb_build_object('summary',x.summary,'proof',encode(x.proof,'hex'))
 from gridex_first_z03.version_material_v1(c,b,u,k) x
$$;
revoke all on function gridex_first_z03.version_preview_v1(uuid,uuid,uuid,uuid) from public,anon,authenticated,service_role;

-- The only assignment of reviewed_version_hash is here, before the one insert.
-- Direct 79288 calls never carry a displayed token. Tenant-only bindings retain
-- their existing policy and cannot be relabelled as strict reviewed decisions.
create function gridex_first_z03.bind_review_v1() returns trigger
 language plpgsql security invoker set search_path=pg_catalog as $$
declare
 strict_owner boolean;
 packet record;
begin
 select z.require_platform_owner into strict strict_owner from gridex_first_z03.owner_bindings z
   where z.id=new.binding_id and z.company_id=new.company_id and z.owner_user_id=new.actor_user_id
     and z.revoked_at is null for share nowait;
 if strict_owner is false and new.reviewed_version_hash is null and new.reviewed_display_hash is null then
   return new;
 end if;
 if strict_owner is not true or new.reviewed_version_hash is not null
    or octet_length(new.reviewed_display_hash) is distinct from 32
    or new.actor_user_id is distinct from auth.uid() then
   raise exception 'first_review_required' using errcode='42501'; end if;
 select * into strict packet from gridex_first_z03.version_material_v1(
   new.company_id,new.binding_id,new.customer_id,new.contract_id);
 if packet.proof is null or packet.proof is distinct from new.reviewed_display_hash
    or packet.basis is null or new.source_hash is distinct from packet.original
    or packet.summary->'paused' is distinct from 'false'::jsonb then
   raise exception 'first_review_changed_or_paused' using errcode='42501';end if;
 new.reviewed_version_hash:=packet.basis;
 return new;
end $$;
revoke all on function gridex_first_z03.bind_review_v1() from public,anon,authenticated,service_role;
create trigger first_z03_bind_review before insert on gridex_first_z03.decisions
 for each row execute function gridex_first_z03.bind_review_v1();

-- Keep all original authorization, order of locks and source checks from 79288.
-- Only this private path supplies the original, previously viewed display token.
"""
accept=fn(base,'public.gridex_confirm_first_z03_v1')
accept=once(accept,'public.gridex_confirm_first_z03_v1','gridex_first_z03.accept_version_v1')
accept=once(accept,'p_confirm boolean','p_seen text,p_confirm boolean')
accept=once(accept,'security definer','security invoker')
accept=once(accept,'if p_confirm is not true','''if p_seen is null or p_seen !~ '^[0-9a-f]{64}$' or p_confirm is not true''')
accept=once(accept,'for share of m,s,c;','and b.require_platform_owner for share of m,s,c nowait;')
accept=once(accept,'and b.revoked_at is null for update;', '''and b.revoked_at is null
    and b.require_platform_owner and b.company_id=p_company_id and b.owner_user_id=actor for update nowait;''')
accept=once(accept,'for share of x,u;','for share of x,u nowait;')
accept=once(accept,'source_hash,decision)','source_hash,decision,reviewed_display_hash)')
accept=once(accept,"fingerprint,'first_production_prodat_z03');","""fingerprint,'first_production_prodat_z03',decode(p_seen,'hex'));
  if not found then raise exception 'first_review_not_stored'; end if;""")
accept+="""
revoke all on function gridex_first_z03.accept_version_v1(uuid,uuid,uuid,uuid,text,boolean) from public,anon,authenticated,service_role;

"""
selected="""
-- Only consulted for the original pair before receipt. A strict decision
-- predating this proof has no safe backfill. Do not select a replacement.
create function gridex_first_z03.selected_version_v1(
 r public.customer_contracts,d gridex_first_z03.decisions
) returns boolean language plpgsql security invoker
 set search_path=pg_catalog set timezone='UTC' set datestyle='ISO, YMD' as $$
declare strict_owner boolean; ct public.customer_contracts;
begin
 if row(r.company_id,r.customer_id,r.id) is distinct from row(d.company_id,d.customer_id,d.contract_id)
   then return false;end if;
 select z.require_platform_owner into strict strict_owner from gridex_first_z03.owner_bindings z
   where z.id=d.binding_id and z.company_id=d.company_id and z.owner_user_id=d.actor_user_id
     and z.revoked_at is null;
 if strict_owner is false then
   return d.reviewed_version_hash is null and d.reviewed_display_hash is null;
 end if;
 if strict_owner is not true or octet_length(d.reviewed_version_hash) is distinct from 32
    or octet_length(d.reviewed_display_hash) is distinct from 32 then return false;end if;
 -- A BEFORE contract trigger receives NEW but still reads the stored draft.
 -- Require stable facts on both sides, including the original snapshot digest.
 -- Never ask for used_at in this trigger: it is written later in the finalizer.
 select x.* into strict ct from public.customer_contracts x
   where x.id=d.contract_id and x.company_id=d.company_id and x.customer_id=d.customer_id;
 if r.ended_at is not null or r.withdrawal_requested_at is not null
   or row(r.terms_version,r.contract_version,r.start_date_source,r.requested_start_mode,
          r.calculated_earliest_start_date,r.expected_start_at,r.metering_point_id,
          r.tenant_legal_party_snapshot,r.tenant_communication_snapshot-'locked_at',
          gridex_ediel_readiness.contract_fingerprint_v1(r))
      is distinct from
      row(ct.terms_version,ct.contract_version,ct.start_date_source,ct.requested_start_mode,
          ct.calculated_earliest_start_date,ct.expected_start_at,ct.metering_point_id,
          ct.tenant_legal_party_snapshot,ct.tenant_communication_snapshot-'locked_at',
          gridex_ediel_readiness.contract_fingerprint_v1(ct))
   or (r.tenant_communication_snapshot_sha256=
         encode(sha256(convert_to(r.tenant_communication_snapshot::text,'UTF8')),'hex')
       and (r.tenant_communication_snapshot->>'locked_at')::timestamptz=coalesce(r.signed_at,r.created_at)
       and (case when r.signed_at is null then r.tenant_communication_snapshot_sha256
                 else r.signature_snapshot->>'tenant_communication_snapshot_sha256' end)=
           (case when ct.signed_at is null then ct.tenant_communication_snapshot_sha256
                 else ct.signature_snapshot->>'tenant_communication_snapshot_sha256' end))
      is not true then return false;end if;
 return gridex_first_z03.version_basis_v1(d.company_id,d.binding_id,d.customer_id,d.contract_id)
    is not distinct from d.reviewed_version_hash;
exception when no_data_found or too_many_rows or data_exception then return false;
end $$;
revoke all on function gridex_first_z03.selected_version_v1(public.customer_contracts,gridex_first_z03.decisions) from public,anon,authenticated,service_role;

-- Scope the additional lookup with CASE, independently of planner predicate
-- order. Leave the existing post-receipt predicate byte-for-byte unchanged.
"""
old=fn(base,ns+'allows_v1')
condition="""
        and case when ok.binding_id is null and d.contract_id=r.id and d.customer_id=r.customer_id
          then gridex_first_z03.selected_version_v1(r,d) else false end"""
allows=once(old,'create function','create or replace function')
allows=once(allows,'and d.source_hash=gridex_first_z03.source_v1(r,b.binding_id))',
            'and d.source_hash=gridex_first_z03.source_v1(r,b.binding_id)'+condition+')')
assert allows.replace(condition,'').replace('create or replace function','create function')==old
sql=head+summary+middle+accept+selected+allows+'\ncommit;\n'
code=re.sub(r'--.*','',sql)
assert not re.search(r'\b(grant|delete|truncate|drop|merge|notify|set_config|create table|update gridex_|update public\.)\b',code,re.I)
assert code.count('insert into ')==1 and code.count('insert into gridex_first_z03.decisions(')==1
assert code.count('security definer')==1 and code.count('security invoker')==5 and code.count('revoke all on function ')==5
assert code.count('create trigger')==1 and 'before insert on gridex_first_z03.decisions' in code
assert 'proof912.' not in sql
p=Path('private.sql')
if p.exists(): assert p.read_text()==sql
else: p.write_text(sql)
print('Static generation, no SQL execution. SHA256',sha256(sql.encode()).hexdigest(),len(sql.encode()),'bytes')
