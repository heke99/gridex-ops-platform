from subprocess import check_output as read
from pathlib import Path
from hashlib import sha256
h='a296edc0352cbe6e770f7f4b9099f0a3d895af8d'
def git(s):return read(['git','-C','../execution879','show',h+':'+s]).decode()
names=read(['git','-C','../execution879','ls-tree','-r','--name-only',h,'supabase/migrations']).decode().splitlines()
def source(n):
 [file]=[s for s in names if s.startswith('supabase/migrations/20270120679'+n+'_')]
 body=git(file)
 print(sha256(body.encode()).hexdigest(),file)
 return body
def block(n,x,y):return ''.join(sources[n].splitlines(keepends=True)[x-1:y])
print(h)
sources={n:source(n) for n in ('262','271','274','275')}
Path('lib/ediel/security/publishedRecipientBatch.ts').write_text(git('lib/ediel/security/publishedRecipientBatch.ts'))
Path('extra.sql').write_text("""
alter table public.ediel_certificates add column valid_from timestamptz,add column certificate_valid_from timestamptz;
create function lookup_permitted_to_continue(p_company_id uuid,p_receiver text) returns boolean language plpgsql as $$
begin
"""+block('271',45,48)+"""
return true;
end;$$;
create function projection_permitted_to_continue(p_company_id uuid,p_receiver text) returns boolean language plpgsql as $$
begin
"""+block('275',37,40)+"""
return true;
end;$$;
create function prefilter(company uuid,receiver text) returns jsonb language plpgsql as $$
declare fingerprints jsonb;leaf_end timestamptz;checked_at timestamptz:=clock_timestamp();
begin
"""+block('262',136,154)+"""
return fingerprints;
end;$$;
create function item_for_company(p_company_id uuid,p_actor_id uuid,receiver text,p_route_id uuid) returns jsonb language plpgsql as $$
declare matches record; row_in record; state text; fresh timestamptz; seen text[]; leaf_hash text; existing boolean;
installed record; item jsonb;route_item jsonb:=jsonb_build_object('routeSha256',repeat('1',64));previous_address text:=null;
begin
select p_actor_id actor_id,p_route_id route_id,'new@example.invalid'::text as address,null::text subaddress,'00000000-0000-4000-8000-000000000057'::uuid as owner_id into matches;
select '00000000-0000-4000-8000-000000000058'::uuid plan_id into installed;
"""+block('274',87,140)+"""
return item;
end;$$;
""")
