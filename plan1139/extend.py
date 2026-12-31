from pathlib import Path as P
import hashlib
q=P(__file__).parent.parent/'plan1125/extend.py'
assert hashlib.sha256(q.read_bytes()).hexdigest()=='f133051403eb9ac846eac998f222afc3464ff85cd9b922524bacda96ad185363'
exec(compile(q.read_text().rsplit("save('delta.json'",1)[0],str(q),'exec'))
prev=json.loads(checked('plan1125/delta.json','47d7155f5afcdd96fc2a6bd428ee8c22aa08660fe30b78167a232c4c14a211e4'))
assert tree(i)==prev['previewOnly']=='54cb8489bbbeec94bfd419073b81e64c0242deb6'
assert prev['changes']==list(delta.values()) and prev['append']==append
checked('gate1137/proposal.patch','137e1ed43cd2c0bcb2a6615448be55869de6f90559096c2c430e61b28c1967e6')
assert i['__tests__/first-z03-owner-ui.test.ts'][1]=='e355f42298d9e87b0119d8b4c730df60e2165c18'
p='app/admin/platform/go-live/first-z03-actions.ts'
f='gate1137/work/'+p
a=get(plan['A'],p)
guard=b"  if (scope.companyId !== companyId) throw Error('first_z03_access_denied')\n"
branch=b'  if (scope.isPlatformAdmin) {'
assert a.count(guard)==a.count(branch)==1
assert a.replace(guard,b'').replace(branch,guard+branch)==P(f).read_bytes()
add(p,f,'2130e867a9c711f611586d919ce6474bec94f5bf','2612573e1bb00e7d61abe291a4d8006702ee287dcc8f7e62e5a52bc2cbd205a1')
extra='__tests__/first-z03-platform-selection.test.ts'
add(extra,'gate1137/work/'+extra,None,'b3b8cf5b5e4d09a476a5bba603d240f802c05b970c4a79e7a15e3e8cd8fe79bb')
assert len(set(delta)|set(prior))==337
save('delta.json',dict(tree=t,basePlan='plan1064/plan.json',basePreview=plan['previewOnlyTreeWithoutDB01AndExports'],changes=list(delta.values()),append=append,previewOnly=tree(i)))
print('Preview including gate1137',tree(i),len(set(delta)|set(prior)))
