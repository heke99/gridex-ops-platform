"""Static map only. Read immutable Git objects, never write a working tree or run a test."""
from pathlib import Path
import json,csv,subprocess,hashlib,collections,re,os
root=Path(__file__).parent.resolve()
j=root.parent
os.chdir(j)
def git(*a):
 return subprocess.check_output(['git',*a],cwd=j/'issuer973',env=dict(os.environ,GIT_OPTIONAL_LOCKS='0',GIT_NO_LAZY_FETCH='1',GIT_ALLOW_PROTOCOL=''))
def sha(x):return hashlib.sha256(x).hexdigest()
g='699dced02487443afde1e68a1ce422246035cb75'
a='75b659c47d3d8d66a7e65bc20f0a041cb54a0c98'
t='dfda71d92085248244c6e6764aa66c4e2e03eb20'
assert git('merge-base',a,'e2a257a5ed104f7287323b155971d06dfa58a1ba').decode().strip()==g
def index(ref):
 return {y[1]:y[0].split()[2] for y in (x.split('\t',1) for x in git('ls-tree','-r',ref).decode().splitlines())}
def changed(ref):
 return set(git('diff','--name-only','--no-renames',g,ref).decode().splitlines())
def read(ref,path):return git('show',ref+':'+path)
def tsv(path):return list(csv.reader(Path(path).read_text().splitlines(),delimiter='\t'))
def save(name,data):(root/name).write_text(json.dumps(data,ensure_ascii=False,indent=2)+'\n')
def patch(path):
 items=collections.defaultdict(list)
 for part in re.split('^--- ',Path(path).read_text(),flags=re.M)[1:]:
  p=part.splitlines()[1].split('+++ b/')[1]
  for hs in re.split(r'^@@ ',part,flags=re.M)[1:]:
   head,*body=hs.splitlines(keepends=True)
   n,m,_,k=re.match(r'-(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@',head).groups()
   old=[l[1:] for l in body if l[0] in ' -']
   new=[l[1:] for l in body if l[0] in ' +']
   assert len(old)==int(m or 1) and len(new)==int(k or 1),(path,p)
   items[p].append((max(0,int(n)-1),old,new))
 return items
def patched(b,h):
 lines=b.decode().splitlines(keepends=True)
 for n,old,new in reversed(h):
  assert lines[n:n+len(old)]==old, (n,lines[n:n+1],old[:1])
  lines[n:n+len(old)]=new
 return ''.join(lines).encode()
A,T=index(a),index(t)
delta,prev=changed(a),changed(t)
assert len(delta)==304 and delta<=A.keys()
over={r[0]:r[3] for r in tsv('merge933/overlap.tsv')[1:]}
assert delta&prev==over.keys()
states={r[0]:r for r in tsv('overlap1035/states.tsv')[1:]}
ov='overlap1035/four-tests-after-rpc934.patch'; opatch=patch(ov)
assert opatch.keys()==states.keys()
fixed='renumber1033/fixtures.patch';fp=patch(fixed)
fix={r[4]:r for r in tsv('renumber1033/fixtures.tsv')}
assert len(fix)==23 and fix.keys()==fp.keys() and not set(fix)&set(over)
hist='scripts/migration-history-manifest.additions.json'
manifest=json.loads(read(t,hist));extra=json.loads(Path('renumber1033/append-only.json').read_text())
assert len(manifest['files'])==1041 and len(extra['files'])==19
moves={};sql=[]
for old,prior,new,h in tsv('renumber1033/moves.tsv'):
 src='renumber1033/'+new;target='supabase/migrations/'+new
 assert h==sha(Path(src).read_bytes())==extra['files'][new]
 assert h==sha(Path('join928/sql/'+prior).read_bytes()) and target not in T and new not in manifest['files']
 assert not any(p.startswith('supabase/migrations/'+new.split('_')[0]+'_') for p in T)
 if old in delta:
  moves[old]=target
  if len(moves)<17:assert sha(read(a,old))==h
  else:assert b'signature_contact_v1' in Path(src).read_bytes()
 else:assert sha(Path(old).read_bytes())==h
 sql.append(dict(target=target,source=src,sha256=h,origin=old,obsolete=prior))
assert len(sql)==19 and len(moves)==17
manifest['files'].update(extra['files'])
mh=sha((json.dumps(manifest,ensure_ascii=False,indent=2)+'\n').encode())
assert len(manifest['files'])==1060
base_rows=[]
for p in sorted(delta):
 action='retain_A';info={}
 if p in moves:action='replace_by_sql_map';info={'target':moves[p]}
 elif p==hist:action='append_only_to_target_tree';info={'source':'renumber1033/append-only.json','expected_count':1060,'sha256_pretty_json':mh}
 elif p in opatch:
  before=read(t,p);after=patched(before,opatch[p])
  assert sha(before)==states[p][-2] and sha(after)==states[p][-1]
  action='merge_tests_after_rpc934';info={'source':ov,'sha256':sha(after)}
 elif p in over:action='hold_DB01' if over[p]=='hold-DB01' else 'regenerate_from_frozen_export'
 elif p in fix:
  row=fix[p];b=Path('mail901/'+p).read_bytes() if p.endswith('first-mail-gate.test.ts') else read(a,p)
  assert sha(b)==row[1] and sha(patched(b,fp[p]))==row[2]
  action='repoint_fixture';info={'base':row[0],'source':fixed,'sha256':row[2]}
 base_rows.append(dict(path=p,base_blob=T.get(p),A_blob=A[p],action=action,**info))
c=collections.Counter(r['action'] for r in base_rows)
assert c['hold_DB01']==5 and c['regenerate_from_frozen_export']==4
save('base.json',dict(tree=t,A=a,origin=g,counts=c,overlap_count=len(over),rows=base_rows,sql=sql))
print(c)
inputs=['contact923/integration.diff','status930/status.patch','pdf936/integration.patch','start935/app.patch','start939/app.patch']
parts=collections.defaultdict(list)
for path in inputs:
 for p,h in patch(path).items():
  if path.startswith('contact923') and not p.startswith('lib/'):continue
  assert p not in prev
  x=read(a,p) if p in A else b''
  parts[p].append((path,h,sha(patched(x,h))))
out=[]
for p,group in parts.items():
 x=read(a,p) if p in A else b''
 row=dict(target=p,from_A=A.get(p),from_tree=T.get(p),patches=[dict(input=u,sha256=sha(Path(u).read_bytes()),isolated_result_sha256=h,original_lines=[n+1 for n,_,_ in hs]) for u,hs,h in group])
 if len(group)>1:
  row['action']='manual_merge_required'
 else:row['action']='candidate_after_dependency_review'
 out.append(row)
for u in ['contact923/lib/customer-contracts/signatureContact.ts','url924/lib/auth/urls.ts','url924/lib/auth/signingOrigin.ts','url924/lib/customer-contracts/signingOrigin.ts','pdf936/lib/customer-contracts/confirmationArchive.ts']:
 p=u.split('/',1)[1]
 assert p not in prev and p not in parts
 out.append(dict(target=p,from_A=A.get(p),from_tree=T.get(p),candidate=u,sha256=sha(Path(u).read_bytes()),action='candidate_after_dependency_review'))
save('app.json',out)
print('extra paths',len(out),'shared',[p for p,v in parts.items() if len(v)>1])
def job(id,stage,depends,sources,targets,tests,detail):
 return dict(id=id,stage=stage,depends=depends.split(),sources=[dict(file=f,sha256=sha(Path(f).read_bytes())) for f in sources.split()],targets=targets.split(),tests=tests.split(),note=detail)
items=[
job('mail901','required', '', 'mail901/__tests__/first-mail-gate.test.ts renumber1033/fixtures.patch contact923/normalizer-fixture.sql',
 '__tests__/first-mail-gate.test.ts', 'mail901/probe.py mail901/__tests__/first-mail-gate.test.ts', 'Börja på mail901 i stället för A:s prov. Applicera numrering en gång. Utöka sedan fixturen för 79293. Kunder saknar merged_into_customer_id, archived_at, anonymized_at och genererad normalized_email med gridex_normalize_email. Behåll alla åtta prov, särskilt contract.signature_requested. Lägg till stopp för fel kontakt och låst rad.'),
job('contact923','required','mail901','contact923/lib/customer-contracts/signatureContact.ts contact923/integration.diff','lib/customer-contracts/onlineSigning.ts lib/customer-contracts/signatureContact.ts __tests__/signature-email-dispatch.test.ts __tests__/ops-api-contract-retention-guard-forward.test.ts','contact923/probe.cjs click925/probe.py','Applicera endast första filen i diffen. SQL ingår redan i 79293. Provkund på rad 96 saknar normalized_email och det andra provets maybeSingle rad 101 ger null. Behåll riktiga filter för bolag, kund och tre spärrfält. Prova fel bolag, saknad eller ändrad kontakt, två samtidiga klick och omkörning utan utskick.'),
job('terms918','sql_included_tests_pending','','terms918/version.sql','lib/customer-contracts/onlineSigning.ts','terms918/synthetic.sql terms918/verify.py','79294. Ingen separat appändring för versionsbytet. Prova v2–v4, väntande acceptans, olika terms_version och contract_version, ny länk och omkörning, bevarad signatur och kvittens.'),
job('scan921','sql_included_tests_pending','','scan921/version.sql','app/admin/customers/actions.part-2.ts','scan921/synthetic.sql scan921/verify.py','79295. Ingen separat appändring för versionsbytet. Prova import med standardversion v1 och annan villkorsversion, signerat oförändrat, inmatning oförändrad.'),
job('status930','separate_candidate','contact923','status930/status.patch','app/admin/customers/[id]/contracts/[contractId]/signature/page.tsx __tests__/proof-ops-signature-history-delivery.test.ts','status930/final.log','Ersätter status926. 48 lokala fall i tidigare underlag. Begäran är inget leveranskvitto.'),
job('product940','evidence_only','','product940/README.md','app/admin/contracts/actions.ts app/admin/contracts/page.tsx lib/customer-contracts/db.ts','product940/test.sql','Förutsättning för provet. Kontrollera aktiv intern publicering, rätt pris och tillstånd. Enbart aktiv version räcker inte. Installera aldrig pg_temp-modellen. Ingen kanalaktivering i provkörningen. Beakta webhookprenumeranter.'),
job('sign927','evidence_only','product940','sign927/README.md','components/admin/customers/contracts/ContractForms.tsx components/admin/customers/contracts/actions.ts lib/customer-contracts/signingMethod.ts','sign927/probe.cjs','Spara endast som utkast utan signeringsmejl. Kontrollera fem låsta versions-id. choices.ts är ett provutdrag.'),
job('start935','requires_extra_migration','sign927','start935/app.patch start935/offer_start.sql','components/admin/customers/contracts/ContractForms.tsx components/admin/customers/contracts/actions.ts lib/customer-contracts/db.ts lib/customer-contracts/offerStart.ts','__tests__/offer-switch-start.test.ts','Utanför 19. Uttryckligt startval och datum på nytt förbrukningsutkast. App och SQL måste följa varandra.'),
job('start939','requires_extra_migration','start935','start939/app.patch start939/receipt.sql','app/sign/contract/[token]/actions.ts app/sign/contract/[token]/page.tsx lib/customer-contracts/onlineSigning.ts lib/customer-contracts/receiptSwitchStart.ts','__tests__/r4456-contract-early-start.test.ts','Utanför 19. Gemensam importrad med contact923. Serverkontroll av läskvitto och startdag behöver bindas till hela visningen enligt start982.'),
job('first_z03','not_wired','sign927 terms918 start939','view922/FirstSupplyReview.tsx decision916/preview.sql z03916/version-probe.cjs start982/README.md','components/admin/go-live/FirstZ03Consent.tsx app/admin/platform/go-live/first-z03-actions.ts lib/ediel/production/firstZ03Consent.ts','view922/examples.test.tsx z03916/proof.cjs start982/final.cjs','79288 har ett befintligt beslut för valt utkast. Privata modeller behöver riktig serverbindning av visad version, fem id, pris, dokument, separat startval och betalning under samma lås. Ersätt inte detta med testmodellen proof912.'),
job('url924','not_wired','contact923','url924/lib/auth/urls.ts url924/lib/auth/signingOrigin.ts url924/lib/customer-contracts/signingOrigin.ts','lib/auth/urls.ts lib/auth/signingOrigin.ts lib/customer-contracts/signingOrigin.ts lib/customer-contracts/onlineSigning.ts','__tests__/signature-public-url.test.ts __tests__/signature-email-dispatch.test.ts together931/probe.cjs','Kräver bevarat ursprungsbevis i rätt mallkopia vid köläggning och omkontroll vid omkörning, beslut och överlämning. Endast minnesprov finns.'),
job('first_mail_ui','not_wired','first_z03 url924','join928/owner-mail-preview.sql join928/signature-preview.sql','lib/email/firstMailGate.ts lib/tenant/operationPolicy.ts lib/email/emailOutbox.ts lib/email/manualEmailOutbox.ts','mail917/README.md together931/README.md click925/probe.py','79293 har RPC för granskning och bekräftelse men saknar appanrop till båda i 75b659c47. Rätt beslut per typ, serverbunden visning och ny kontroll under lås behövs. Inget klick eller prov får skicka något. join928/signature-preview.sql anropar proof912.'),
job('pdf936','separate_candidate','contact923','pdf936/integration.patch pdf936/lib/customer-contracts/confirmationArchive.ts','lib/customer-contracts/agreementPdf.ts lib/customer-contracts/onlineSigning.ts lib/customers/poaDocuments.ts lib/customer-contracts/confirmationArchive.ts','pdf936/probe.cjs','Samma filnamn vid ny kopia och omkörning. Läsning av arkiv och bevis innebär ingen behörighet att skicka.'),
job('confirmed937','not_wired','first_mail_ui pdf936','confirmed937/confirmation-preview.sql','lib/customer-contracts/onlineSigning.ts lib/customer-contracts/confirmationArchive.ts','confirmed937/probe.py','Ersätter confirmed930. Kräver proof912.signature, signed, chosen, basis som inte finns i 19. Koppla om till riktig låst motsvarighet och kontrollera klagomål, avtal, bilagor och fullmakt.'),
]
seen=set()
for v in items:
 assert set(v['depends'])<=seen
 seen.add(v['id'])
 for case in v['tests']:assert case in A or case in parts or Path(case).is_file(),case
assert not any('proof912.' in Path(x['source']).read_text() for x in sql)
for ref in (a,t):
 for q in ['gridex_review_first_mail_v1','gridex_confirm_first_mail_v1']:
  assert subprocess.run(['git','grep','-q',q,ref,'--','app','lib','components'],cwd=j/'issuer973',env=dict(os.environ,GIT_OPTIONAL_LOCKS='0',GIT_NO_LAZY_FETCH='1',GIT_ALLOW_PROTOCOL='')).returncode==1
save('steps.json',items)
print('dependencies',len(items))
