from pathlib import Path
import subprocess as sp, hashlib, json, difflib,re
d=Path(__file__).parent.resolve()
j=d.parent
assert __debug__ and d.name=='fixt1053'
def git(*a):return sp.check_output(['git','--no-lazy-fetch','-C',str(j/'issuer973'),*a])
def sha(b):return hashlib.sha256(b).hexdigest()
def pin(path,h):
 p=j/path
 assert p.resolve()==p and sha(p.read_bytes())==h
 return p.read_text()
app=json.loads(pin('extra1050/app.json','5f54fd24752879fe2ab16b2a173d03d0ab4216649b921dcaf7d0a5e948954c15'))
step=next(i for i in json.loads(pin('extra1050/steps.json','6b57efc58e1f87c780da6d823e3feee7e504fa6623a545f7855efc4f6a6e00bc')) if i['id']=='contact923')
for row in step['sources']:pin(row['file'],row['sha256'])
a='75b659c47d3d8d66a7e65bc20f0a041cb54a0c98'
tree='dfda71d92085248244c6e6764aa66c4e2e03eb20'
assert app[0]['target']=='lib/customer-contracts/onlineSigning.ts'
for ref,k in [(a,'from_A'),(tree,'from_tree')]:
 assert git('rev-parse',ref+':'+app[0]['target']).decode().strip()==app[0][k]
def source(fn,h):
 b=git('cat-file','blob',a+':'+fn)
 assert sha(b)==h and git('cat-file','blob',tree+':'+fn)==b
 return b.decode()
def rep(s,b,c):
 assert s.count(b)==1,b
 return s.replace(b,c)
def store(name,s):
 p=d/name
 assert p.resolve()==p and p.is_relative_to(d)
 p.parent.mkdir(parents=True,exist_ok=True)
 if p.exists():assert p.read_bytes()==s.encode()
 else:
  with p.open('xb') as f:f.write(s.encode())
 print(name,sha(p.read_bytes()))
f,g=step['targets'][2:]
first=source(f,'6dc780edca67bc43f9f84c1729bd060a455034ee5ff2d5593fe7dc26bfd4ffcc')
second=source(g,'eb5fa4fc0328bce135a4885358796b05768b5d5ef79ca28768cf01388bfbab50')
one=rep(first,'mail: [] as Row[],','mail: [] as Row[], commands: [] as Row[],')
one=rep(one,'  const mail = args.p_mail','  io.commands.push(args)\n  const mail = args.p_mail')
one=rep(one,'  io.sent = []; io.mail = [];','  io.commands = []; io.sent = []; io.mail = [];')
one=rep(one,"full_name: 'Synthetic signer', customer_number: 'S1'","""full_name: 'Synthetic signer', customer_number: 'S1',
      normalized_email: 'signer@example.invalid', archived_at: null, anonymized_at: null, merged_into_customer_id: null""")
one+= (d/'dispatch.inc').read_text()
two=rep(second,'function sdkTable(table: string) {',"""const ownContact = { id: own.customer, company_id: own.company, normalized_email: 'synthetic@example.invalid' }
let contactResult: { data: Row | null; error: Error | null }
function sdkTable(table: string) {""")
two=rep(two,'  const q = { select: () => q, eq: () => q,',"""  let projection = ''
  const equals: Array<[string, unknown]> = []
  const nulls: Array<[string, unknown]> = []
  const q = {
    select: (columns: string) => { projection = columns; return q },
    eq: (field: string, value: unknown) => { equals.push([field, value]); return q },
    is: (field: string, value: unknown) => { nulls.push([field, value]); return q },""")
two=rep(two,"    maybeSingle: async () => ({ data: table === 'company_email_templates' ? { id: id(20) } : null, error: null }) }","""    maybeSingle: async () => {
      if (table === 'customers') {
        expect(projection).toBe('id,company_id,normalized_email')
        expect(equals).toContainEqual(['company_id', own.company])
        expect(equals).toContainEqual(['id', own.customer])
        expect(equals.every(([field, value]) => (field === 'company_id' && value === own.company) ||
          (field === 'id' && value === own.customer))).toBe(true)
        expect(nulls).toEqual([['archived_at', null], ['anonymized_at', null], ['merged_into_customer_id', null]])
        return contactResult
      }
      return { data: table === 'company_email_templates' ? { id: id(20) } : null, error: null }
    } }""")
two=rep(two,'  io.from.mockImplementation(sdkTable)',"""  contactResult = { data: { ...ownContact }, error: null }
  io.from.mockImplementation(sdkTable)""")
two+=(d/'retention.inc').read_text()
patch=''
for fn,src,out in [(f,first,one),(g,second,two)]:
 # All original tests and every original assertion must remain byte-identical.
 assert src.split('afterEach(',1)[1] in out
 for line in src.splitlines():
  if 'expect(' in line:assert line in out
 assert not re.search(r'[ \t]+$',out,re.M)
 store(fn,out)
 patch+=''.join(difflib.unified_diff(src.splitlines(True),out.splitlines(True),'a/'+fn,'b/'+fn))
store('fixtures.patch',patch)
