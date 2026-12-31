from pathlib import Path as P
from hashlib import sha256
x=P('../context1102/fixture.sql').read_bytes()
assert sha256(x).hexdigest()=='fdf91f575f6b1a24076de6468b1de1a46c341bff2c29dc4c5215e15a4613b839'
extra="""
RESET ROLE;
SAVEPOINT member;
do $member$
declare c uuid:='10610000-0000-4000-8000-000000000001'; a uuid:=auth.uid(); m uuid; b uuid; closed timestamptz;
begin
 insert into public.company_memberships(company_id,user_id,membership_role,status,is_active,accepted_at)
 values(c,a,'owner','active',true,now()) returning id into strict m;
 if gridex_ediel_ack_replay.archive_member_v1(c,a,true) is not true or gridex_ediel_readiness.actor_is_super_admin_v1(a) is not true
  then raise exception 'expected isolated owner role'; end if;
 insert into gridex_first_z03.owner_bindings(company_id,membership_id,owner_user_id,membership_accepted_at,live_approved_at,snapshot_id,readiness_id)
 values(c,m,a,now(),now(),gen_random_uuid(),gen_random_uuid()) returning id into strict b;
 if exists(select from gridex_first_z03.current_owner_v1(c)) then raise exception 'nonlive owner accepted';end if;
 update public.company_memberships set is_active=false,status='suspended',suspended_at=clock_timestamp() where id=m;
 if not found or gridex_ediel_ack_replay.archive_member_v1(c,a,true) is not false then raise exception 'suspended permitted';end if;
 select revoked_at into strict closed from gridex_first_z03.owner_bindings where id=b;
 if closed is null then raise exception 'still active'; end if;
 update public.company_memberships set is_active=true,status='active',suspended_at=null where id=m;
 if not found or gridex_ediel_ack_replay.archive_member_v1(c,a,true) is not true or
   (select revoked_at from gridex_first_z03.owner_bindings where id=b) is distinct from closed
   then raise exception 'unexpected old assignment restored'; end if;
 if exists(select from gridex_first_z03.current_owner_v1(c)) or exists(select from gridex_first_z03.decisions) then raise exception 'unexpected approval';end if;
 raise notice 'PASS synthetic membership active, suspended, reactivated. Old Z03 assignment remains closed. Frozen company not eligible.';
end $member$;
rollback to member;
release member;
SET LOCAL ROLE authenticated;
"""
s=x.decode().replace('DO $negative$',extra+'DO $negative$')
s+="""
select 1/((not exists(select from auth.users) and not exists(select from auth.sessions) and not exists(select from gridex_first_z03.owner_bindings))::int);
"""
P('member.sql').write_text(s)
