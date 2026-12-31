from pathlib import Path as P
import re,hashlib,json
sha=lambda v:hashlib.sha256(v.encode()).hexdigest()
def pin(p,h):
 s=P(p).read_bytes().decode()
 assert sha(s)==h,p
 return s
def swap(s,x,y,n=1):
 assert s.count(x)==n,(x,s.count(x))
 return s.replace(x,y)
assert json.loads(P('../ca1040/ack.json').read_text())['receipt']['receipt']=='e920d73e97acd12776942af1a82fc263214e2161'
m,q,t=P('../ca1040/new.txt').read_text().splitlines()
s=pin('../fast1034/guarded.sql','3487357b4c6d5628b497dd73c013670f876c369c337e68955ae2aee4bc60ae58')
w=pin('../joint1035/record.sql','164b03d26836df2ceb0abf943f874d9507d1f743220c03f0332e91bb2cd40e4d')
s=swap(s,s.splitlines()[0],'''-- Bind historical annotations to the exact reviewed electricity export.
-- No data migration. Existing approvals, locks and manual holds stay in force.
-- All helper functions remain private and the caller must be a superadmin.''')
s=swap(s,"-- Local proposal only. The guard and the single replacement are atomic.","-- Check the installed implementation and its ACL before replacing it.")
s=swap(s,'$local$','$registry_owner_history$',2)
s=re.sub(r" IF current_setting\('listen_addresses'\).*?RAISE EXCEPTION 'isolated_test_only'; END IF;",lambda match: """ IF current_setting('server_version_num')::integer/10000<>17 OR current_setting('session_replication_role')<>'origin'
 THEN RAISE EXCEPTION 'registry_postgres17_origin_required'; END IF;""" if 'server_version_num' in match.group() else '', s,flags=re.S)
assert s.count('registry_postgres17_origin_required')==2 and 'isolated_test_only' not in s
w=w[w.index('DO $only$'):w.rindex('COMMIT;')]
w=swap(w,next(x for x in w.splitlines() if 'isolated_test_only' in x),'')
w=swap(w,"oid=f AND NOT prosecdef AND encode","oid=f AND NOT prosecdef AND proconfig=ARRAY['search_path=pg_catalog']::text[] AND provolatile='v' AND prolang=(select oid from pg_language where lanname='plpgsql') AND encode")
s=swap(s,'DO $acl$',w+'\nDO $acl$')
s=swap(s,"'retired_el_route_v1','commit_registry_write_v1')","'retired_el_route_v1','commit_registry_write_v1','require_write_binding_v1')")
s=swap(s,"WHERE x.id::text=h.metadata->>'importRunId' AND x.id<>p_ui_run_id","""WHERE x.id=CASE WHEN h.metadata->>'importRunId' ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
                    THEN (h.metadata->>'importRunId')::uuid END
             AND x.id::text=h.metadata->>'importRunId' AND x.id<>p_ui_run_id""")
assert s.count("EXCEPT ALL")>=2 and s.count("CREATE FUNCTION ")==12 and s.count("CREATE OR REPLACE FUNCTION ")==5
assert not re.search(r'[ \t]+$',s,re.M)
old=dict(row.split('\t') for row in P('../fast1034/defs.tsv').read_text().splitlines())
for n in ('reviewed_owners_with_history_v1','require_write_binding_v1'):
 v=s.split('FUNCTION gridex_registry_import.'+n+'(')[1].split('$_$')[1]
 old[n]=sha(v)
 print(n,old[n])
assert old['require_write_binding_v1']=='e7d3fb14be522b004d2fbcdc93b1baf4662688d185ce7ca171b53c3e5dde09c6'
P('defs.tsv').write_text(''.join(n+'\t'+h+'\n' for n,h in sorted(old.items())))
r=pin('../receipt1039/'+q,'1640af9599ecb38d0bf7def5307d0ae3b7752279287686d099dc72ac03919fa1')
r=swap(r,"    'commit_registry_write_v1(uuid,uuid,jsonb,jsonb,text)'","    'require_write_binding_v1(bytea,jsonb,jsonb,text)',\n    'commit_registry_write_v1(uuid,uuid,jsonb,jsonb,text)'")
r=swap(r,'<>16','<>17',2)
r=swap(r,"'privateFunctions',16","'privateFunctions',17")
u=swap(pin('../receipt1039/'+t,'6b47fc5b506588246581c7b76c04719de59b7525e50191d10e9b721af9bad9a2'),'privateFunctions: 16','privateFunctions: 17')
for name,v in [(m,s),(q,r),(t,u)]:
 p=P(name)
 p.parent.mkdir(parents=True,exist_ok=True)
 p.write_text(v)
 print(name,sha(v))
P('args').write_text('batch1041/'+p_m.name+'@'+sha(s)+' '+P('../fast1034/args').read_text().split()[1]+'\n') if (p_m:=P(m)) else None
P(P(m).name).write_text(s)
