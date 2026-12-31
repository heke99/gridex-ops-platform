from pathlib import Path as P
import json
a=json.loads(P('check1043.json').read_text())
b=a['files']
fallback='/tmp/gridex-maintenance870'
a['compilerOptions']['rootDirs']=['.',fallback]
a['compilerOptions']['paths']={'@/*':['./*',fallback+'/*']}
parts=[[],[],[],[]]
for f in b:
 if 'approval-pages.test' in f: idx=0
 elif '/scripts/' in f: idx=1
 elif 'issuer' in f or '/role-contract/' in f: idx=2
 else: idx=3
 parts[idx].append(f)
assert sorted(sum(parts,[]))==sorted(b)
for i,l in enumerate(parts):
 a['files']=l
 P('split'+str(i)+'.json').write_text(json.dumps(a))
print([len(g) for g in parts])
