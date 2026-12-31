"""Static source check. Run with python3 -IB check.py. Never connects to PG."""
from hashlib import sha256
from pathlib import Path
import os, re, subprocess as sp
if not __debug__: raise RuntimeError('do not use -O')
root=Path(__file__).resolve().parent.parent
v='8086b53799787a6a09cf5288bd355f9aef66bd94'
def digest(b):return sha256(b).hexdigest()
def source(path,sha):
    b=(root/path).read_bytes()
    assert digest(b)==sha, path
    return b.decode()
def git(path,sha=None):
    b=sp.check_output(['git','--no-lazy-fetch','-C',root/'save1048','show',v+':'+path],
      env=dict(os.environ,GIT_OPTIONAL_LOCKS='0',GIT_ALLOW_PROTOCOL='',GIT_NO_LAZY_FETCH='1'))
    if sha:assert digest(b)==sha,path
    return b.decode()
sql=source('context1102/fixture.sql','fdf91f575f6b1a24076de6468b1de1a46c341bff2c29dc4c5215e15a4613b839')
boundary=source('pg1075/boundary.sql','a3c6a6f797ccee08edbc363d952bb5249bb46f3c992da0091492b58d55af21f8')
assert sql.index(boundary)<sql.index('INSERT') and sql.endswith('ROLLBACK;\n')
assert not re.search(r'(?i)\b(COMMIT|END TRANSACTION|ALTER|GRANT|REVOKE|CREATE|UPDATE|DELETE|TRUNCATE|DROP|COPY|DISABLE|REPLICA)\b',sql)
assert re.findall(r'INSERT INTO ([\w.]+)',sql)==['public.permissions']*2+['auth.users','public.user_profiles','public.admin_users','auth.sessions']
catalog=git('supabase/migrations/20261015172000_ops_staff_permission_catalog_alignment.sql','3956c749d4045b9cfa54b8d8de1dfe0b64f1fc76df356b029751eb197affe009').splitlines(True)
assert ''.join(catalog[155:158]+catalog[160:163]) in sql
sess=git('scripts/db-session-and-ack-response-hardening-native.test.ts','9e25315f8d7b575734a55bae2c34f1d7003391adc468a3cd0fd88efdd1336bca')
assert 'SET LOCAL ROLE authenticated;' in sess and "interval '1 minute'" in sess and "interval '1 hour'" in sess
admin=git('__tests__/helpers/companyIsolationDatabase.ts','54562c4368c48b430ad1000e6784f1e5677f8238ed7f022de976c108956ee5a3')
assert "values ($1,'super_admin',true)" in admin
helper='__tests__/helpers/fullCanonicalSchemaDatabase.ts'
stubs=''.join(git(helper).splitlines(True)[33:43])
assert digest(stubs.encode())=='0abe624b290bfa797f1549638609a13d5e9d1355d175e33e9ededf09e42b0bd4'
assert stubs in (root/'isolated919'/helper).read_text()
schema=source('capture839/verified-schema.sql','e43a5f62630e37d7212d71ade8717a9db0216a690a0b7a9930c0a946a4d25e88')
for fname in ['gridex_is_current_session_allowed','canonical_authenticated_tenant_context','gridex_actor_has_company_permission','canonical_authenticated_tenant_context_v1_scoped','canonical_actor_is_platform_admin']:
    head='CREATE FUNCTION public.'+fname+'('
    assert schema.count(head)==1
    body=re.search(r'\bAS (\$[\w]*\$)(.*?)\1;',schema[schema.index(head):schema.index(head)+25000],re.S)
    assert body
    if fname not in ('canonical_authenticated_tenant_context_v1_scoped','canonical_actor_is_platform_admin'):
        assert re.search(r'GRANT ALL ON FUNCTION public\.'+fname+r'\(.*?\) TO authenticated;',schema)
        assert 'public.'+fname+'(' in sql
    print(fname,digest(body.group(2).encode()))
print('Static sources OK. No PG call or RPC. SQL SHA-256', digest(sql.encode()))
