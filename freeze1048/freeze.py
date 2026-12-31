from pathlib import Path as P
import subprocess as sp, json, hashlib,shutil
q=P(__file__).parent.resolve()
j=q.parent
def git(*a):return sp.check_output(['git',*a])
for c,sha in [('ca1040','e920d73e97acd12776942af1a82fc263214e2161'),('ca1047','112504b4b77f2022c28503920a428cd99aead32f')]:
 assert json.loads((j/c/'ack.json').read_text())['receipt']['receipt']==sha
assert git('rev-parse','HEAD').decode().strip()=='a296edc0352cbe6e770f7f4b9099f0a3d895af8d'
names=(q/'paths').read_text().splitlines()
src=(j/'ca1040/new.txt').read_text().splitlines()
sha=lambda b:hashlib.sha256(b).hexdigest()
for f,h in zip(src,['f4fc2e90130c044f0f07430c15c3eff232d2c158cd4c55141f6ba52c84c77fc8','6fd800690ce038c9bcb0ee20ac9341fc79346b6ecf50937ef64353709f170d6e','76ed5fc673fd67474321633784fe5d9b9664fde44925cfdf73e1d1f2c86d8a53'],strict=True):
 x=(j/'batch1045'/f).read_bytes()
 assert sha(x)==h and f in names and not P(f).exists(),f
 P(f).parent.mkdir(parents=True,exist_ok=True)
 P(f).write_bytes(x)
p=P('scripts/migration-history-manifest.additions.json')
s=p.read_bytes()
assert sha(s)=='09000a2a3f21d21ed467858c26e570412868bc03362cd0c8bd67ff8a65ddefa8'
data=json.loads(s)
def dump():return (json.dumps(data,indent=2,ensure_ascii=False)+'\n').encode()
assert dump()==s and len(data['files'])==1040
data['files'][P(src[0]).name]=sha(P(src[0]).read_bytes())
assert len(data['files'])==1041
p.write_bytes(dump())
patch=(j/'rpc934/rpc934.patch').read_bytes()
assert sha(patch)=='5e0e7183bda4ae8b1e0ec4e2c40b71789510db27b87e154e459d98289eb3efad'
for a in (['--check'],[]):
 sp.run(['git','apply',*a,'--whitespace=error','-'],input=patch,check=True)
for f in names:
 if f.endswith('/companyIsolationDatabase.ts'): assert sha(P(f).read_bytes())==dict((a.split()[1],a.split()[0]) for a in (j/'rpc934/combination.log').read_text().splitlines()[1:])[f]
 elif f.startswith('__tests__/'):assert P(f).read_bytes()==(j/'rpc934'/f).read_bytes(),f
assert set(names)==set(git('ls-files','--modified','--others','--exclude-standard').decode().splitlines())
(q/'frozen.sha256').write_text(''.join(sha(P(f).read_bytes())+'  '+f+'\n' for f in names))
print('Checked 1040 old and 1 new, 7 exact files')
