from pathlib import Path
from hashlib import sha256
import re
q=Path('private.sql').read_text()
assert sha256(q.encode()).hexdigest()=='62931a663d883b7bd50b83fdbb821bda1b3c137c939d67c42b780f7c2e7e797e'
def patch(a,b):
    global q
    assert q.count(a)==1, a
    q=q.replace(a,b)
patch('-- Isolated candidate only.', '-- Session-bound variant, instead of private.sql. Isolated candidate only.')
patch(' actor uuid:=auth.uid();\n release_id uuid;',""" actor uuid:=auth.uid();
 login_text text:=auth.jwt()->>'session_id';
 login_id uuid;
 ctx jsonb;
 release_id uuid;""")
patch(" if actor is null or auth.role() is distinct from 'authenticated'\n", """ -- The general session guard deliberately supports older JWTs without
 -- session_id. A first-choice review specifically requires one verified login.
 if actor is null or auth.role() is distinct from 'authenticated'
    or auth.jwt()->>'sub' is distinct from actor::text
    or login_text is null or login_text !~ '^[0-9A-Fa-f]{8}(-[0-9A-Fa-f]{4}){3}-[0-9A-Fa-f]{12}$'
""")
patch(' perform 1 from gridex_first_z03.owner_bindings z\n',""" login_id:=login_text::uuid;
 perform 1 from gridex_first_z03.owner_bindings z
""")
patch(" summary:=display;",""" -- Lock the current login after the business rows, as in the existing
 -- portal intake path. Fail closed if revocation is in progress. Do not rely
 -- on now() for expiry after waiting for a source lock.
 perform 1 from auth.users au
   join auth.sessions ss on ss.user_id=au.id and ss.id=login_id
   join public.user_profiles up on up.id=au.id
   where au.id=actor and au.deleted_at is null and au.is_anonymous is not true
     and au.email_confirmed_at is not null and (au.banned_until is null or au.banned_until<=clock_timestamp())
     and up.user_status='active' and up.must_change_password is false
     and (ss.not_after is null or ss.not_after>clock_timestamp())
   for share of au,ss,up nowait;
 if not found then raise exception 'first_review_session_required' using errcode='42501';end if;
 -- Calling the resolver with c proves the company is allowed. Only the server
 -- can independently compare the explicit cookie, the page, and the draft.
 ctx:=public.canonical_authenticated_tenant_context(c);
 if (ctx @> jsonb_build_object('authorized',true,'is_platform_admin',true,
        'user_id',actor,'selected_company_id',c,'access_invariant_ok',true)) is not true
    or public.gridex_actor_has_company_permission(actor,c,'switching.read') is not true
    or public.gridex_actor_has_company_permission(actor,c,'switching.write') is not true
    or not exists(select from gridex_first_z03.current_owner_v1(c) co
       where co.binding_id=b and co.actor_id=actor and not co.approved)
    or auth.uid() is distinct from actor or auth.role() is distinct from 'authenticated'
    or auth.jwt()->>'sub' is distinct from actor::text
    or auth.jwt()->>'session_id' is distinct from login_text
    or public.gridex_is_current_session_allowed() is not true
    or not exists(select from auth.sessions ss where ss.id=login_id and ss.user_id=actor
         and (ss.not_after is null or ss.not_after>clock_timestamp())) then
   raise exception 'first_review_session_required' using errcode='42501';
 end if;
 summary:=display;""")
patch("'gridex/first-z03/display/2',\n    c,b,u,k,actor,release_id","'gridex/first-z03/display/3',\n    c,b,u,k,actor,login_id,release_id")
# Verify no change in insertion or subsequent customer paths and no new grants.
old=Path('private.sql').read_text()
assert q.split('end $$;',1)[1]==old.split('end $$;',1)[1]
assert q.count('login_id')==5 and q.count('login_text')==5
assert not re.search(r'\b(grant|delete|truncate|drop|merge|notify|set_config|create table|update gridex_|update public\.)\b',re.sub(r'--.*','',q),re.I)
assert q.count('insert into ')==1 and q.count('insert into gridex_first_z03.decisions(')==1
p=Path('v2.sql')
if p.exists(): assert p.read_text()==q
else: p.write_text(q)
print('Static generation, no SQL execution. SHA256',sha256(q.encode()).hexdigest(),len(q.encode()),'bytes')
