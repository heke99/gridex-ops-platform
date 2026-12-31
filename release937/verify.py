from pathlib import Path
import subprocess as sp,re,hashlib,json
q=Path(__file__).parent
def run(*a):return sp.check_output(['git',*a])
def read(ref,path):return run('show',ref+':'+path)
H=lambda b:hashlib.sha256(b).hexdigest()
prior='699dced02'
stage='f2a8b02fe'
main='e2a257a5ed104f7287323b155971d06dfa58a1ba'
pr='56dbfd6ac2ed448d73e299f69aa54b285b6e6a98'
tr='bc373a4ec8eae732c919dcf9a2ed7cc8ec4b6fd2'
assert run('merge-tree','--write-tree',main,pr).decode().strip()==tr
def keys(ref):return json.loads(read(ref,'scripts/migration-history-manifest.additions.json'))['files']
hashes=keys(tr)
assert all(hashes[k]==v for k,v in keys(prior).items())
files=sorted(set(hashes)-set(keys(prior)))
assert [int(f[9:14]) for f in files]==[i for i in range(79240,79270) if i!=79255]
for ref,n in [(prior,29),(stage,27),(main,27),(pr,0)]:
 changes=run('diff','--name-status',ref,tr,'--','supabase/migrations').decode().splitlines()
 assert changes==['A\tsupabase/migrations/'+f for f in files[len(files)-n:]],(ref,changes)
data={f:read(tr,'supabase/migrations/'+f) for f in files}
for f,b in data.items():
 assert H(b)==hashes[f] and b.decode().strip().endswith('COMMIT;')
 assert len(re.findall(rb'(?mi)^BEGIN;',b))==len(re.findall(rb'(?mi)^COMMIT;',b))==1
 assert not re.search(rb'(?im)^(INSERT INTO|UPDATE |DELETE FROM|TRUNCATE |DROP TABLE|ALTER TABLE public\.)',b)
(q/'manifest.tsv').write_text(''.join(f'{f}\t{hashes[f]}\t{len(b)}\n' for f,b in data.items()))
old=(q/'before.sql').read_text()
assert len(re.findall(r"'([a-f0-9]{64})'",old))==5
for ref in (prior,stage,main,tr):
 schema=read(ref,'supabase/schema.sql')
 if ref==tr:assert H(schema)=='e43a5f62630e37d7212d71ade8717a9db0216a690a0b7a9930c0a946a4d25e88',H(schema)
 result=old
 for sig,h in re.findall(r"\('([a-z0-9_.(),]+)','([a-f0-9]{64})'\)",old):
  name=sig.split('(')[0]
  start=('CREATE FUNCTION '+name+'(').encode()
  assert schema.count(start)==1
  text=schema.split(start)[1]
  pos=re.search(rb'(?m)^    AS (\$[a-zA-Z0-9_]*\$)',text)
  assert pos and pos.start()<1500
  body,tail=text[pos.end():].split(pos[1],1)
  assert tail.startswith(b';')
  if ref!=tr:assert H(body)==h,(name,H(body))
  else:
   assert H(body)!=h
   result=result.replace(h,H(body))
   if name.endswith('.mutate_v1'):assert H(body).encode() in data[next(f for f in files if '79259_' in f)]
 if ref==tr:
  assert result!=old
  (q/'after.sql').write_text(result)
 print(ref[:9],H(schema),5,'function bodies')
print(len(files),'migrations',sum(map(len,data.values())),'bytes',H((q/'manifest.tsv').read_bytes()))
