from pathlib import Path as P
from hashlib import sha256
schema=P('../capture839/verified-schema.sql').read_bytes()
assert sha256(schema).hexdigest()=='e43a5f62630e37d7212d71ade8717a9db0216a690a0b7a9930c0a946a4d25e88'
a=schema.decode()
f='public.gridex_queue_company_email_v1'
full=f+'(uuid,jsonb,jsonb,text)'
assert a.count('CREATE FUNCTION '+f+'(')==1
decl='CREATE FUNCTION '+f+'('+a.split('CREATE FUNCTION '+f+'(')[1].split('$$;')[0]+'$$;'
pre,body,tail=decl.split('$$')
assert 'SECURITY DEFINER' not in pre and body.startswith('\nDECLARE') and body.endswith('END\n')
anchor="""AND (o.status IN ('queued','processing','delivery_uncertain','sent') OR o.provider_message_id IS NOT NULL OR o.sent_at IS NOT NULL))"""
assert body.count(anchor)==1
add="""AND (o.status IN ('queued','processing','delivery_uncertain','sent') OR o.provider_message_id IS NOT NULL OR o.sent_at IS NOT NULL
            -- Do not supersede a held confirmation or withdrawal notice on a partial retry.
            -- The log and all its previous deliveries are locked above. A hold is
            -- not a success or permission to send. A missing revision is ambiguous.
            OR (o.status='blocked_tenant_state'
                AND coalesce(previous.event_key,previous.template_key) IN ('contract.confirmation_sent','contract.cooling_off_sent')
                AND (previous.metadata->>'company_email_revision' IS NULL
                     OR previous.metadata->>'company_email_revision'=o.id::text))))"""
new=body.replace(anchor,add)
assert new.replace(add,anchor)==body
digest=lambda t:sha256(t.encode()).hexdigest()
sql="""-- Keep an existing hold when only the other signed-contract notice needs recovery.
-- Existing queue entries, dispatch privileges and company permissions are unchanged.
begin;
do $guard$
begin
 if not exists (
    select from pg_catalog.pg_proc p where p.oid='"""+full+"""'::regprocedure
    and not p.prosecdef and p.prorettype='jsonb'::regtype
    and encode(sha256(convert_to(p.prosrc,'UTF8')),'hex')='"""+digest(body)+"""'
 ) then raise exception 'contract_mail_queue_source_changed'; end if;
end $guard$;
"""+pre.replace('CREATE FUNCTION ','CREATE OR REPLACE FUNCTION ')+'$$'+new+'$$;\ncommit;\n'
P('forward.sql').write_text(sql)
q="""select p.oid, p.proowner, p.prosecdef, p.proconfig, coalesce(p.proacl::text,''), encode(sha256(convert_to(p.prosrc,'UTF8')),'hex') from pg_proc p where p.oid='"""+full+"""'::regprocedure;"""
P('pin.sql').write_text(q+'\n')
P('digests').write_text(digest(body)+'\n'+digest(new)+'\n')
P('diff.txt').write_text(__import__('difflib').unified_diff and ''.join(__import__('difflib').unified_diff(body.splitlines(True),new.splitlines(True))))
print(digest(sql),digest(body),digest(new))
