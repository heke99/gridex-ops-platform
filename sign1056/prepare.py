from pathlib import Path
import hashlib,json,os,subprocess,re,difflib
q=Path(__file__).parent.resolve()
os.chdir(q)
j=q.parent
old=j/'sign1054'
manifest=json.loads((old/'manifest.json').read_text())
sha=lambda data:hashlib.sha256(data).hexdigest()
raw=lambda p:subprocess.check_output(['git','show',manifest['A']+':'+p],cwd=j/'issuer973',env=dict(os.environ,GIT_NO_LAZY_FETCH='1',GIT_OPTIONAL_LOCKS='0',GIT_ALLOW_PROTOCOL=''))
def put(path,data):
 p=q/path
 assert p.resolve().is_relative_to(q) and not p.is_symlink()
 p.parent.mkdir(parents=True,exist_ok=True)
 if p.exists() and p.read_bytes()==data:return
 p.write_bytes(data)
base={};src={}
for m in manifest['files']:
 p=m['path'];data=(old/'work'/p).read_bytes()
 assert sha(data)==m['sha256']
 if m['deliver']:
  src[p]=data.decode();base[p]=raw(p).decode() if m['base'] else ''
 else:put('work/'+p,data)
def locked(path):
 s,p=path.split('/',1);blob=(j/path).read_bytes()
 assert sha(blob)+'  '+p in (j/s/'files.sha256').read_text().splitlines()
 return blob.decode()
for p in ['lib/auth/urls.ts','lib/auth/signingOrigin.ts','lib/customer-contracts/signingOrigin.ts','lib/customer-contracts/confirmationArchive.ts']:
 src[p]=locked(('pdf936/' if 'Archive' in p else 'url924/')+p)
 base[p]=raw(p).decode() if p.endswith('urls.ts') else ''
def replace(p,b,a):
 assert src[p].count(b)==1,(p,b[:65])
 src[p]=src[p].replace(b,a)
for f in re.split('^--- ',locked('pdf936/integration.patch'),flags=re.M)[1:]:
 p=f.splitlines()[1].split('+++ b/')[1]
 if p not in base:src[p]=base[p]=raw(p).decode()
 for h in re.split('^@@ ',f,flags=re.M)[1:]:
  lines=h.splitlines(keepends=True)[1:]
  replace(p,''.join(x[1:] for x in lines if x[0]!='+'),''.join(x[1:] for x in lines if x[0]!='-'))
p='lib/customer-contracts/onlineSigning.ts'
src[p]="import { queueProof, serverPolicy } from './signingOrigin';\n"+src[p]
replace(p,"    const branding = {",'''    const version = template.updated_at || template.created_at;
    if (template.company_id !== input.companyId || template.is_active !== true || !version?.trim()) {
      throw new Error('signature_origin_unconfirmed');
    }
    const snapshot = { template_id: template.id, template_key: template.template_key, template_name: template.name,
      subject: template.subject, body_html: template.body_html, body_text: template.body_text,
      language: template.language, updated_at: template.updated_at };
    // These are the exact bytes stored by the existing queue command.
    const message = { subject: rendered.subject, html: rendered.html, text: rendered.text?.trim() || '' };
    if (message.subject !== message.subject.trim() || message.html !== message.html.trim()) {
      throw new Error('signature_origin_unconfirmed');
    }
    const originProof = queueProof(input, serverPolicy(input.companyId, snapshot, version), message, url);
    const branding = {''')
replace(p,"      template_version: String(template.updated_at ?? template.created_at ?? ''),","      template_version: version,")
replace(p,'''      template_snapshot: { template_id: template.id, template_key: template.template_key, template_name: template.name,
        subject: template.subject, body_html: template.body_html, body_text: template.body_text,
        language: template.language, updated_at: template.updated_at },''','''      template_snapshot: { ...snapshot, signing_origin: originProof },''')
p='lib/email/emailOutbox.ts'
src[p]=base[p]=raw(p).decode()
src[p]="""import { requireSignatureEvidence } from '@/lib/customer-contracts/signatureEvidence';
"""+src[p]
replace(p,"'id,company_id,customer_id,contract_id,metadata'","'id,company_id,customer_id,contract_id,metadata,recipient_email,template_version,template_key,subject'")
replace(p,'contract_id: string | null; metadata: Record<string, unknown> | null } | null;', 'contract_id: string | null; metadata: Record<string, unknown> | null; recipient_email: string; template_version: string; template_key: string; subject: string } | null;')
replace(p,"'customer_contract_signature_requests', 'id').eq('id', requestId)","'customer_contract_signature_requests', 'id,metadata,token_hash').eq('id', requestId)")
replace(p,'      current = Boolean(contract.data);','''      current = Boolean(contract.data);
      if (current) {
        await requireSignatureEvidence(row, log, request as { id: string; token_hash: string; metadata: unknown });
      }''')
p='lib/customer-contracts/signatureEvidence.ts'
base[p]='';src[p]=Path('signatureEvidence.ts').read_text()
diff=''
rows=[]
for p,code in sorted(src.items()):
 put('work/'+p,code.encode())
 diff+=''.join(difflib.unified_diff(base[p].splitlines(True),code.splitlines(True),fromfile='a/'+p if base[p] else '/dev/null',tofile='b/'+p,n=3))
 rows.append(dict(path=p,deliver=True,base=sha(base[p].encode()) if base[p] else None,sha256=sha(code.encode())))
put('app.patch',diff.encode())
put('manifest.json',(json.dumps(dict(A=manifest['A'],patch=sha(diff.encode()),files=rows),indent=2)+'\n').encode())
print(len(rows),sha(diff.encode()))
put('work/__tests__/contract-contact-order.test.ts',(old/'work/__tests__/contract-contact-order.test.ts').read_bytes())
put('work/__tests__/signature-public-url.test.ts',raw('__tests__/signature-public-url.test.ts'))
f='__tests__/signature-email-dispatch.test.ts'
initial=(j/'fixt1053'/f).read_text()
sim=initial.replace("    io.markedSent.push", "    rememberProof(mail)\n    io.markedSent.push")
sim=sim.replace("  id: 'template-a', template_key:", "  company_id:'company-a', is_active:true, updated_at:'synthetic-1', body_text:null, id: 'template-a', template_key:")
sim=sim.replace("beforeEach(() => {\n  io.commands",'''import { createHash } from 'node:crypto'
import { queueProof, serverPolicy } from '@/lib/customer-contracts/signingOrigin'
function rememberProof(mail:Row){
  const token=String(mail.signing_url).slice(-64)
  Object.assign(row(),{text_body:mail.text,subject:mail.subject,html_body:mail.html})
  Object.assign(io.tables.communication_logs[0],{subject:mail.subject,recipient_email:'signer@example.invalid',template_key:'contract.signature_requested',
    template_version:mail.template_version,metadata:{signature_request_id:'request-a',contract_id:'contract-a',template_snapshot:mail.template_snapshot}})
  Object.assign(io.tables.customer_contract_signature_requests[0],{token_hash:createHash('sha256').update(token).digest('hex'),
    metadata:{signature_command_log_id:'log-a',signature_command_outbox_id:'outbox-a'}})
}
beforeEach(() => {
  vi.stubEnv('PUBLIC_SIGNING_BASE_URL','https://fixture.example.invalid')
  io.commands''')
sim=sim.replace('  }\n})\nafterEach', '''  }
  const url='https://fixture.example.invalid/sign/contract/'+'a'.repeat(64)
  const template={template_id:'template-a',template_key:'contract.signature_requested',language:'sv',updated_at:'synthetic-1',subject:'Agreement',body_html:'<p><a href="{{portal_url}}">Signera</a></p>',body_text:null}
  const mail={subject:'Agreement',html:'<p><a href="'+url+'">Signera</a></p>',text:'Signera'}
  const signing_origin=queueProof(scope,serverPolicy('company-a',template,template.updated_at),mail,url)
  rememberProof({...mail,signing_url:url,template_version:template.updated_at,template_snapshot:{...template,signing_origin}})
})
afterEach''')
assert sim.split("describe('current signature-link delivery")[1]==initial.split("describe('current signature-link delivery")[1]
sim+=Path('variants.inc').read_text()
put('work/'+f,sim.encode())
put('tests.patch',''.join(difflib.unified_diff(initial.splitlines(True),sim.splitlines(True),fromfile='a/'+f,tofile='b/'+f,n=3)).encode())
probe=locked('pdf936/probe.cjs')
probe=probe[:probe.index('const diff=')]+'''function source(file,patch=true){
 const p='lib/'+file+'.ts'
 if(patch && fs.existsSync('work/'+p))return fs.readFileSync('work/'+p,'utf8')
 return execFileSync('/usr/bin/git',['-C','../issuer973','show',rev+':'+p],{encoding:'utf8'})
}
'''+probe[probe.index('const deps='):]
probe=probe.replace("fs.readFileSync('lib/customer-contracts/confirmationArchive.ts'", "fs.readFileSync('work/lib/customer-contracts/confirmationArchive.ts'")
probe=probe.replace('const online=moduleAt',"""// The outbound invitation is not reached during generation of the confirmation.
for(const key of ['./signatureContact','./signingOrigin','@/lib/customer-contracts/receiptSwitchStart'])deps[key]=new Proxy({},{get(){throw new Error('invitation_not_expected')}})
const online=moduleAt""")
put('pdf.cjs',probe.encode())
for dep in ('lib/tenant/operationPolicy.ts','lib/email/firstMailGate.ts'):
 put('types/'+dep,raw(dep))
ret='__tests__/ops-api-contract-retention-guard-forward.test.ts'
before=(j/'fixt1053'/ret).read_text()
after=before.replace("  id: own.request, template_key:","  company_id: own.company, is_active:true, updated_at:'synthetic-1', body_text:null, id: own.request, template_key:")
after=after.replace("beforeEach(async () => {","beforeEach(async () => {\n  vi.stubEnv('PUBLIC_SIGNING_BASE_URL','https://synthetic.invalid')")
after=after.replace("vi.unstubAllGlobals(); vi.restoreAllMocks()", "vi.unstubAllGlobals(); vi.unstubAllEnvs(); vi.restoreAllMocks()")
assert before[before.index("it('installed canonical availability"):]==after[after.index("it('installed canonical availability"):]
put('retention.patch',''.join(difflib.unified_diff(before.splitlines(True),after.splitlines(True),fromfile='a/'+ret,tofile='b/'+ret)).encode())
