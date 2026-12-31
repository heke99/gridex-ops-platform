from pathlib import Path as P
from hashlib import sha256
parent=P('../fakemail1072')
for label in ['f27-final','mirror-final']:
 out={}
 for line in (parent/(label+'.sha256')).read_text().splitlines():
  h,p=line.split('  ',1)
  t=(parent/p).read_bytes()
  assert sha256(t).hexdigest()==h
  if p==label+'.cjs':
   s=t.decode().replace("const seenMail=new Map()","const seenMail=new Map(),witness=[]")
   s=s.replace(' const result=await deps[',' if(requestCount<=2)witness.push(input)\n const result=await deps[')
   assert s.count('witness.push(input)')==1
   s=s.replace(' for(const i of [1,2,3]){',P('add.cjs').read_text()+'\n for(const i of [1,2,3]){')
   s=s.replace("  phase='check outbox counts '+i","  if(i<3)await complaints(i===1?'before retry':'after retry')\n  phase='check outbox counts '+i")
   assert s.count('async function complaints')==s.count('await complaints')==1
   t=s.encode()
  if p.startswith('launch-'):t=t.replace(b'/las337/fakemail1072',b'/las337/joint1128')
  if not p.startswith('../'):
   if P(p).exists():assert P(p).read_bytes()==t
   else:P(p).write_bytes(t)
  out[p]=sha256(t).hexdigest()
 P(label+'.sha256').write_text(''.join(h+'  '+p+'\n' for p,h in out.items()))
