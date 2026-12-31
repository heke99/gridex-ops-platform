from pathlib import Path
import json,re,hashlib
def read(n,h):
 b=Path(n).read_bytes()
 assert hashlib.sha256(b).hexdigest()==h,n
 return b.decode()
normal=json.loads(read('../../sources1166/normal.json','f12672f89aee44c071f0c07139e0b7d111678a20448cc5b3cd75f802437c447a'))
other=json.loads(read('../../sources1166/other.json','aab4b89720a52b92ac13fb111ea9c807119d5a5bc134b2022622458a52c474cd'))
s=read('../link6/after.sql','bebba63584573f09e305077ad1b8ef3c55c25b8f1e4eb7e22d26d7f474898eab')
a=s.index('SAVEPOINT one_order;')
b=s.rindex('ROLLBACK;')
sample=s[a:b]
assert sample.count('$data$')==4
sets=set()
out=[]
for ix,pair in enumerate([normal,other]):
 runs=[]
 for i,g in enumerate(pair):
  sub='SCH' if i==ix else None
  code=['Z01','Z13'][i]
  assert g['events'][0]['metadata']['previewMetadata']['selection']['messageCode']==code
  assert len(g['events'])==2 and len(g['checks'])==4
  for role in ('supplier','esco'):
   g['expected'][role].update(actorRole=role,messageFamily='PRODAT',edielId='88881',productionMailboxId='00000000-0000-4000-8000-000000000082',receiverSubAddress=sub,senderSubAddress=None)
  sets.add((code,sub))
  raw=json.dumps(g,separators=(',',':'),ensure_ascii=False)
  assert '$data$' not in raw and '\n' not in raw
  runs.append(raw)
 it=iter(runs)
 out.append(re.sub(r'\$data\$.*?\$data\$',lambda m:'$data$'+next(it)+'$data$',sample))
assert len(sets)==4
Path('after.sql').write_text(s[:a]+''.join(out)+s[b:])
