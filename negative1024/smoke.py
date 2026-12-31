"""Model only. Capture generated SQL in memory without any database or process."""
import runpy,hashlib,json
from pathlib import Path
assert __debug__
def pin(path,h):
    data=Path(path).read_bytes()
    assert hashlib.sha256(data).hexdigest()==h
    return data
raw=pin('../fake1003/companies.xml','f197c0e624dd73762aea344279a436e45f26a6757878a569769f7a0d5f61320c')
data=json.loads(pin('../fake1003/data.json','2f6eb84ae9bc533632a1715ad7b2ca7d2b87ab6f9cebd90fb99a064e8e87cff5'))
pin('negative.py','36611097b6e1cfb25c46d502bf1129b921d65e0cff682e993d171472affcdcf9')
check=runpy.run_path('negative.py')['check']
owners={x['id']:{'reason':'route' if x['sub'] else None} for x in data if 'Netowner' in x['roles']}
uid='01234567-0123-4123-a123-0123456789ab'
db='case_negative'
tmp='/dev/shm/c1007-fake'
rec={'records':[{'name':"Actor O'Neil",'line':'a\nb'}],'plan':{'version':4}}
literal=lambda x:"'"+x.replace("'","''")+"'"
doc=lambda x:literal(json.dumps(x))
plan=doc(rec['plan']);records=doc(rec['records'])
actor=literal(uid)
source={'previewId':uid}
ref=literal(source['previewId'])
preview={'bindingSha256':'a'*64}
decision={'decisionId':uid,'published':False}
follow=','.join([actor,ref,plan,records,literal(preview['bindingSha256'])])
proofs=['gridex_registry_import.batches']
register=['public.grid_owners']
audit='SELECT audit_stub;'
generated='2026-12-31T01:35:36Z'
steps=[]
def log(*args):
    steps.append(args[-1])
def image(tables):
    assert 'public.audit_logs' in tables
    return 'SELECT image_stub;'
def rpc(name,payload):
    assert name=='ediel_confirm_registry_changes_v1' and payload==follow
    return decision
events=[]
def query(label,sql):
    if sql.endswith('SELECT image_stub;'): return 'unchanged'
    if sql.endswith(audit):return '1'
    assert sql.count('PERFORM public.ediel_commit_registry_changes_v1('+follow+');')==1
    assert "EXCEPTION WHEN SQLSTATE 'P0001'" in sql and sql.strip().endswith('ROLLBACK;')
    assert "SET LOCAL ROLE service_role;" in sql and 'SET LOCAL statement_timeout=8000;' in sql
    events.append(sql)
    return ''
def invariant(label,condition):
    assert condition==phase
for stage,phase in [('preview','1|1|0|0|0|0'),('confirm','1|1|1|1|0|0'),('commit','1|1|1|1|1|1')]:
    check(stage,locals())
assert len(events)==4 and len(steps)==5
for index,reason in enumerate(['write_confirmation_required','commit_before_changed','commit_before_changed','simulation_stale']):
    assert "IS DISTINCT FROM 'ediel_registry_"+reason+"'" in events[index]
    for ordinal,table in [(1,'platform_actor_aliases'),(2,'platform_actor_roles')]:
        assert ('UPDATE public.'+table in events[index])==(ordinal==index)
for override in [{'db':'case_positive'},{'raw':b'Wrong'},{'owners':{}},{'follow':follow+' '},{'tmp':'/tmp/other'}]:
    try: check('preview',dict(locals(),**override))
    except AssertionError: pass
    else: raise AssertionError('foreign fixture accepted')
print('PASS synthetic mock only. Four exact exception branches, one repeated decision, five bad fixture refusals. No SQL executed.')
