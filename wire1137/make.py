from pathlib import Path as P
from hashlib import sha256
s=P('../wire1070/cases1070.test.ts').read_bytes()
assert sha256(s).hexdigest()=='aed722b764bc8453a5025b1df556a79aa766d786f686b60d08576218287b921b'
s=s.decode()
def rep(a,b):
 global s
 assert s.count(a)==1,a
 s=s.replace(a,b)
rep('the origin, actor and version','the origin and actor')
rep("vi.mock('@/lib/ediel/core/versionRegistry', () => ({ resolveCanonicalOutboundVersion: async () => '26.A' }))", """import {resolveCanonicalOutboundVersion} from '@/lib/ediel/core/versionRegistry'
import {prodatMessageTypeToken} from '@/lib/ediel/prodat/registry'""")
rep("function switch887(","async function switch887(")
rep("const messageTypeToken = 'PRODAT:D:97A:UN:E2SE6A'", """const selectedVersion=await resolveCanonicalOutboundVersion({family:'PRODAT',code:'Z03',environment:'test'})
  if(!selectedVersion) throw Error('version required')
  const messageTypeToken=prodatMessageTypeToken(selectedVersion)
  expect(messageTypeToken).toBe('PRODAT:D:97A:UN:E2SE6A')""")
rep("version: { selectedVersion: 'E2SE6A', messageTypeToken }","version: { selectedVersion, messageTypeToken }")
rep('const z03=switch887','const z03=await switch887')
rep(' const fingerprints:string[]=[]\n try{', """ const fingerprints:string[]=[]
 try{
 for (const date of ['2026-09-16','2026-12-31','2027-01-01']){
  for (const code of ['Z03','Z13']) {
   for(const environment of ['test','production'] as const){
    const v=await resolveCanonicalOutboundVersion({family:'PRODAT',code,environment,date})
    if(!v) throw Error('missing '+code)
    expect(prodatMessageTypeToken(v)).toBe('PRODAT:D:97A:UN:E2SE6A')
    console.log(date,code,environment,v)
   }
  }
 }""")
rep("writeFileSync('./projection887.sha256',fingerprints.join('\\n')+'\\n',{mode:0o600})","""const all=fingerprints.join('\\n')+'\\n'
 const prior=readFileSync('./projection887.sha256','utf8')
 expect(sha(prior)).toBe('9b222d5022069aee07fa180767b94ece763eb934af0063bb415b2bbea3514a2a')
 expect(fingerprints.filter((x,i)=>x!==prior.split('\\n')[i]).length).toBe(0)
 expect(sha(all)).toBe(sha(prior))""")
P('wire1137.test.ts').open('x').write(s)
