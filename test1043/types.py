from pathlib import Path as P
import json,subprocess as sp,os
root=P.cwd()
j=P(__file__).parent.resolve().parent
tree="8469e72c4f6baf2413afac4d96bae3046b59235e"
def git(*a):return sp.check_output(['git','-C',str(j/'issuer973'),*a])
for f in ['supabase/migrations/20260613100000_actor_auto_readiness_certificates.sql']:
 b=git('show',tree+':'+f)
 assert not P(f).exists() or P(f).read_bytes()==b,f
 P(f).write_bytes(b)
a=json.loads(P('check880.json').read_text().replace('run880','run1043'))
files=(j/'trees1039/focused.txt').read_text().splitlines()+['scripts/ediel-registry-owner-baseline-native.test.ts']
for f in files:
 assert P(f).exists()
 a['files'].append(str(root/f))
print('file counts',len(a['files']),len(set(a['files'])),[s for s in a['files'] if not P(s).exists()][:2])
a['files']=sorted(set(a['files']))
P('check1043.json').write_text(json.dumps(a))
