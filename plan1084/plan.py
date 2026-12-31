"""Private static overlay; verify hashes and tree without copying files."""
from pathlib import Path
import hashlib
if not __debug__:raise SystemExit('Run without optimisation')
src=Path(__file__).resolve().parents[1]/'plan1064/plan.py'
assert hashlib.sha256(src.read_bytes()).hexdigest()=='561c93d5e7170e64dcab0379957b8a10070aa9602d6e63621bdebb59163f838a'
exec(compile(src.read_text().split("for line in (out/'inputs.sha256')")[0],str(src),'exec'))
def checked(f,h):
 b=Path(f).read_bytes();assert sha(b)==h,f
 return b
plan=json.loads(checked('plan1064/plan.json','a8450069e102fed146cec2fb85af1c1af98093ba8ebe1bd6d7eab13c1ee11be8'))
variants=json.loads(checked('plan1064/variants.json','3212da14ed53504d87338607ff2497a535301a158a77e33d13ca3e1103e66ec4'))
t=plan['tree'];i=index(t);assert tree(i)==t
prior={r['path']:r for r in plan['files']}
assert len(prior)==326
for p,r in prior.items():
 assert i.get(p,(None,None))[1]==r['base']
 i[p]=r['mode'],r['blob']
 if 'file' in r: assert oid(checked(r['file'],r['sha256']))==r['blob']
assert tree(i)==plan['previewOnlyTreeWithoutDB01AndExports']
print('Prior preview',tree(i),len(prior))
delta={}
def add(p,f,b0,h,b=None):
 assert p not in delta and p not in plan['hold'] and p not in variants['staging'],p
 assert i.get(p,('100644',None))==('100644',b0),(p,i.get(p),b0)
 if b is None:b=checked(f,h)
 assert sha(b)==h and oid(b)!=b0
 delta[p]=dict(path=p,file=f,base=b0,sha256=h,blob=oid(b),mode='100644')
 i[p]='100644',oid(b)
 print('supersede' if p in prior else 'add to plan',p)
for p,r in variants['receipt'].items():
 add(p,r['source'],r['base'],r['sha256'])
 assert i[p][1]==r['blob']
assert tree(i)==variants['receiptTree']
agent=checked('agent1076/candidate.sha256','c226ead34091fa6131883f48a4b65254343e1724296e4c8e148d6f6311638fb6')
targets={}
for l in agent.decode().splitlines():
 h,f=l.split('  ',1);checked('agent1076/'+f,h)
 if f.startswith('work/'):targets[f[5:]]=h
base={}
for info,p in tsv('agent1076/base.tsv'):
 mode,typ,h=info.split(); assert 'blob'==typ and i[p]==(mode,h),(p,i[p],h)
 base[p]=h
assert len(targets)==4 and len(base)==10
for p,h in targets.items():add(p,'agent1076/work/'+p,base.get(p),h)
add('lib/email/sendCompanyEmail.ts','first1076/v2/sendCompanyEmail.ts',oid(checked('first1076/baseline.ts','c7dbe51f11dc02c05f0a6b55de4f0e3735ff3782052d9ed4ea158432d8060438')),'024031afb5b7caddbaea18e00a41ad7fed81a4f44fc4e5bf0fe8229525e98a0f')
for patchname,source,b,h in [
 ('f27pg1077/origin/all.patch','f27pg1077/origin/email-outbox-late-result.test.ts',get(plan['A'],'__tests__/email-outbox-late-result.test.ts'),'f50e3a07f978db2d31f2f5425c6ea08f97fe997a92d6d34c5f7d4c18f24181e4'),
 ('complaint1080/from-fixt1051.patch','complaint1080/work/__tests__/first-mail-gate.test.ts',checked('fixt1051/__tests__/first-mail-gate.test.ts','d608f65a2927a941b4b88ea6c115bdbed0d72635910f92b23d6ae01bb43841c7'),'b310347cbfb68aebc0cbe5e4721a57d59a6e6be4d3b5529226c596120a736389')]:
 [(p,hunks)]=patch(patchname).items()
 assert patched(b,hunks)==checked(source,h)
 add(p,source,oid(b),h)
hist='scripts/migration-history-manifest.additions.json';prefix='supabase/migrations/'
old=checked('plan1064/'+hist,'8c588183f61e7c096607f5697853d174924ec2cccab31b2f28e26c28d25965f7')
history=json.loads(old)
assert len(history['files'])==1061
sql0=[r for p,r in prior.items() if r['via'][0]=='forward_sql']
assert [int(Path(r['path']).name[:14]) for r in sql0]==list(range(20270120679277,20270120679297))
base93=checked('renumber1033/20270120679293_first_mail_gate.sql','edcaf346a1c2da4d21bc26adde416bb88f03ef899e034d5082233d4d1435d8e0')
assert i[prefix+'20270120679293_first_mail_gate.sql'][1]==oid(base93)
def prosrc(body,fn):
 return sha(re.split(rb'(?i)\bas \$\$',body.split(fn+b'(',1)[1],maxsplit=1)[1].split(b'$$;',1)[0])
with Path('sign1059/work/supabase/schema.sql').open('rb') as f:
 schema=next(line for line in f if line.startswith(b'CREATE FUNCTION public.gridex_queue_company_email_v1('))
 for line in f:
  schema+=line
  if b'$$;' in line:break
  assert len(schema)<65536
assert b'CREATE FUNCTION public.gridex_queue_company_email_v1(' in schema
h1='cd7bbb1d25e094c488007005f781f7e0a5889d6f9a4c2b527f3bcafadaf92f25';h2='74d53476b6e5f7e375e30c75b50588019c03287206ba2b8dd77f829c50296b69'
assert prosrc(schema,b'CREATE FUNCTION public.gridex_queue_company_email_v1')==h1
del schema
assert prosrc(base93,b'create function gridex_first_mail.lock_mail_v1')==h2
append={}
for name,source,h,fn,pre,post in [
 ('20270120679297_hold_signed_contract_mail_revision.sql','hold1078/20270120679297_hold_signed_contract_mail_revision.sql','ce904d98e968b2a3232ba766b944a67bc754ed10e76ee2b5f992aa70780678b9',b'public.gridex_queue_company_email_v1',h1,'2c0c143edc22d983810edcaef9c0f8751615dc3453494259904a9075959aef3e'),
 ('20270120679298_contract_mail_complaint_guard.sql','complaint1080/forward.sql','d710c6bd67a7b82f0a174dd0127b1acf517ad3a800fff36efdbc01aa147de976',b'gridex_first_mail.lock_mail_v1',h2,'82bfc2847fa85fcc573e1dfbc8f1efb4e03146ca4928147efd6b999566a4f609')]:
 assert not any(p.startswith(prefix+name[:14]+'_') for p in i)
 assert not any(p.startswith(name[:14]+'_') for p in history['files'])
 body=checked(source,h)
 assert pre.encode() in body and prosrc(body,fn)==post
 assert all(fn not in Path(r['file']).read_bytes() for r in sql0 if fn==b'public.gridex_queue_company_email_v1' or Path(r['path']).name[:14]>'20270120679293')
 add(prefix+name,source,None,h)
 append[name]=history['files'][name]=h
 print('verified',fn.decode(),pre,'=>',post)
assert len(history['files'])==1063
after=(json.dumps(history,ensure_ascii=False,indent=2)+'\n').encode()
save('history-after1064.patch',''.join(difflib.unified_diff(old.decode().splitlines(True),after.decode().splitlines(True),fromfile='a/'+hist,tofile='b/'+hist)).encode())
add(hist,None,oid(old),sha(after),after)
assert len(delta)==14
print('Preview',tree(i),len(set(delta)|set(prior)),'files,',len(set(delta)&set(prior)),'superseded including manifest. No DB01 or exports.')
save('delta.json',dict(tree=t,basePlan='plan1064/plan.json',basePreview=plan['previewOnlyTreeWithoutDB01AndExports'],changes=list(delta.values()),append=append,previewOnly=tree(i)))
extra='__tests__/signed-contract-blocked-mail.test.ts'
add(extra,'first1076/v2/work/'+extra,None,'07f6d00792df2faade902a112cc455792459a4b01e47b734b9e3452772f42b19')
save('optional.json',dict(extra=delta[extra],previewOnly=tree(i)))
print('Preview with optional app test',tree(i),len(set(delta)|set(prior)))
