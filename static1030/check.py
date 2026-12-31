from pathlib import Path
import hashlib, re
assert __debug__
root=Path(__file__).parent.resolve().parent
repo=Path('/tmp/gridex-maintenance870/supabase')
digest=lambda v:hashlib.sha256(v.encode()).hexdigest()
raw=(root/'batch1022/hooks.log').read_text()
assert raw.count('PASS synthetic only.')==2 and raw.count('PASS negative')==5 and 'isolated PG17 cluster disposed' in raw
sample=(root/'batch1030/single.sql').read_text()
print("single",digest(sample),"ancestor-hooks",digest(raw))
assert digest(sample)=='2c9afe42759e2b7512df75691e2979bdcd3994931cf30c8757cef7a92dde428a'
prior=sample
sample=(root/'batch1030/guarded.sql').read_text()
assert digest(sample)=='861f7cf1a49a64056f85987b19dcebd1a7cd0070102cb898cdf3bd7737e23f7d'
assert sample.split("END $local$;")[1]==prior.split("END $local$;")[1]
print("final",digest(sample))
rx=re.compile(r'^CREATE(?: OR REPLACE)? FUNCTION gridex_registry_import\.(?P<n>[a-z0-9_]+)\((?P<args>[^)]*)\)\s+RETURNS (?P<returns>.+?)\s+AS (?P<q>\$\w*\$)(?P<body>.*?)(?P=q);',re.S|re.M)
def defs(text):

    return {m['n']:(m['args'],m['returns'],m['body']) for m in rx.finditer(text)}
data={}
sources={}
revoke=[]
for name,h in re.findall(r'^Pinned local SQL (\S+) (\w+)$',raw,re.M):
    text=(root/name).read_text()
    assert h==digest(text)
    sources[name]=text
    for n,t in defs(text).items():
        data[n]=(name,t)
    revoke.extend(re.findall(r"^REVOKE ALL ON FUNCTION gridex_registry_import\..+$",text,re.M))
assembled=defs(sample)
assert len(sources)==11 and len(assembled)==len(data)==13
assert {k:v for k,(n,v) in data.items()}==assembled
assert dict(line.split() for line in (root/'batch1030/defs.tsv').read_text().splitlines())=={n:digest(t[-1]) for n,t in assembled.items()}
for n,t in assembled.items():
    header=t[1].lower().replace("'","")
    assert re.search(r'set search_path\s*(?:to|=)\s*pg_catalog',header),n
    assert 'security definer' not in header
    print(n,data[n][0],digest(t[-1]))
revocations=re.findall(r"^REVOKE ALL ON FUNCTION gridex_registry_import\..+$",sample,re.M)
assert len(revocations)==9 and set(revocations)==set(revoke)
for n in re.findall(r'^CREATE FUNCTION gridex_registry_import\.(\w+)\(',sample,re.M):
    args=','.join(a.split()[-1] for a in assembled[n][0].split(','))
    assert f'REVOKE ALL ON FUNCTION gridex_registry_import.{n}({args}) FROM PUBLIC,anon,authenticated,service_role;' in revocations
assert set(assembled)==set(re.findall(r"'(\w+_v1)'",sample.split('DO $acl$')[1]))
assert not re.search('^(?:GRANT|ALTER|DROP) ',sample,re.I|re.M)
print('13 exact final argument, header and body matches; nine exact new ACL revocations')
schema=(repo/'schema.sql').read_bytes().decode()
assert digest(schema)=='e43a5f62630e37d7212d71ade8717a9db0216a690a0b7a9930c0a946a4d25e88'
for name,file_num in [('verify_owner_outcomes_v1',79253),('owner_state_v1',79254),('retired_el_route_v1',79265),('commit_registry_write_v1',79266)]:
    path,=(repo/'migrations').glob('*'+str(file_num)+'_*.sql')
    text=path.read_text()
    body=defs(text)[name][-1]
    assert digest(body) in sample
    assert name in defs(schema)
    assert defs(schema)[name][-1]==body
    assert 'REVOKE ALL ON FUNCTION gridex_registry_import.'+name+'(' in schema
    print('predecessor',file_num,name,digest(body))
print("static-only checks complete")
def pgsource(f):
    m=re.findall(r"^CREATE FUNCTION "+re.escape(f)+r"\([^\n]*?\) RETURNS [^\n]+\n((?:    [^\n]*\n)*?)    AS (\$[a-z_]*\$)([\s\S]*?)\2;",schema,re.M)
    assert len(m)==1,(f,len(m))
    return m[0][-1]
for proc in ['gridex_registry_import.refresh_grid_owners_v1','gridex_registry_import.lock_import_graph_v1','public.gridex_grid_owner_name_key','public.gridex_audit_critical_row_change','gridex_internal.actor_open_blocking_conflict_counts']:
    body=pgsource(proc)
    assert digest(body) in sample.split('END $local$;')[0],proc
    print('preflight',proc,digest(body))
deps=re.findall(r"\('([a-z_.0-9]+)\([a-z_.0-9,]*\)'::regprocedure,'([a-f0-9]{64})'\)",sample)
assert len(deps)==14
for proc,expect in deps:
    body=pgsource(proc) if proc!='gridex_registry_import.verify_owner_outcomes_v1' else assembled['verify_owner_outcomes_v1'][-1]
    assert digest(body)==expect,proc
print("14/14 required dependency bodies preserved in the order checked")
