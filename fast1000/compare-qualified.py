"""Finite comparison of the old source gate to a per-invocation index.
Uses synthetic Python values only. It is not a PostgreSQL execution."""
from collections import defaultdict, Counter
from hashlib import sha256
from pathlib import Path
import copy,itertools,json
assert __debug__
def sha(b):return sha256(b).hexdigest()
raw=Path('qualified.sql').read_bytes()
assert sha(raw)=='41780e908425ba2b11c10d25481648ba78bdf36044b1ceb98098a68419654a57'
sql=raw.decode()
assert sql.count(Path('gate.inc').read_text().rstrip())==2
assert sql.count(Path('pin.inc').read_text().replace('=convert_to(records::','=convert_to(verified_batch_source.records::'))==1
assert sql.count('SECURITY INVOKER')==6 and 'SECURITY DEFINER' not in sql
assert sql.count('REVOKE ALL ON FUNCTION')==5 and 'GRANT ' not in sql
assert not any(k in sql.lower() for k in ('pg_temp','set_config(','create table','create temp','session_replication_role'))
assert sql.index("b.source_sha256 IS DISTINCT FROM encode(sha256(b.source_bytes)")<sql.index('INTO STRICT local_stamp')
assert sql.index("b.normalized_sha256 IS DISTINCT FROM encode(sha256(convert_to(records::text,'UTF8'))")<sql.index('INTO STRICT local_stamp')
def bytes_for(a):return json.dumps(a,ensure_ascii=False,sort_keys=True,separators=(',',':')).encode()
def new(items):
 raw=b'not an XML export, synthetic bytes'
 return {'raw':raw,'items':items,'src':sha(raw),'norm':sha(bytes_for(items)),
 'b_table':501,'b_ctid':(2,35),'b_xmin':25,'n_table':502,'n_ctid':(3,62),'n_xmin':25}
def version(x):return tuple(x[k] for k in ('src','norm','b_table','b_ctid','b_xmin','n_table','n_ctid','n_xmin'))
def checked(x):
 return x['src']==sha(x['raw']) and x['norm']==sha(bytes_for(x['items']))
def bind(x):
 if not checked(x):raise ValueError('unverified_source')
 buckets=defaultdict(list)
 for r in x['items']:
  key=r.get('edielId')
  if type(key) is str:buckets[key].append(copy.deepcopy(r))
 return (version(x),buckets)
def classic(x,r):
 return checked(x) and x['items'].count(r)==1
def compare(x,r,local,key):
 stamp,buckets=local
 if type(r.get('edielId')) is str and r['edielId']==key and key in buckets and version(x)==stamp:
  mode='bound'
  outcome=buckets[key].count(r)==1
 else:
  mode='old'
  outcome=classic(x,r)
 assert outcome==classic(x,r)
 tally[mode,outcome]+=1
tally=Counter()
a={'edielId':'71001','name':'A','market':'EL'}
b={**a,'edielId':'71002'}
c={**a,'market':'GAS'}
d={**a,'name':'B'}
e={**a,'edielId':71001}
f={'name':'C'}
g={**a,'edielId':None}
forms=[a,b,c,d,e,f,g]
for k in range(3):
 for rows in itertools.product(forms,repeat=k):
  x=new(list(rows))
  index=bind(x)
  for r,key in itertools.product(forms,['71001','71002','71003',None]):compare(x,r,index,key)
rows=[dict(a,edielId=str(i+71001)) for i in range(374)]
x=new(rows)
idx=bind(x)
for row in rows:
 compare(x,row,idx,row['edielId'])
 compare(x,{**row,'market':'GAS'},idx,row['edielId'])
for col in ('b_table','b_ctid','b_xmin','n_table','n_ctid','n_xmin','src','norm'):
 y={**x,col:None}
 for change in ({},{'items':rows[1:]},{'raw':b'changed'}):
  compare({**y,**change},a,idx,'71001')
for col,val in [('items',rows[1:]),('raw',b'changed')]:
 try:bind({**x,col:val})
 except ValueError:pass
 else:raise AssertionError()
assert all(tally[k] for k in itertools.product(['bound','old'],[True,False]))
print('PASS',sum(tally.values()),'synthetic old vs new gate results',sorted(tally.items()))
print('PASS 2 additional pin refusals. SHA-256 in this comparison uses synthetic JSON, not the PostgreSQL serializer.')
print('No private argument arrives over RPC. Database locks, actual MVCC and the SQL execution are outside this model.')
