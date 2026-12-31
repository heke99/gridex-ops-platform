from pathlib import Path
import subprocess as sp, json, hashlib, difflib, re
base='8a50fbdc4f251caf203ea21c61eefdb85f907fdc'
def text(name,v=base): return sp.check_output(['git','--no-lazy-fetch','-C','../../save1048','show',v+':'+name]).decode()
delta=json.loads(Path('../../plan1147/delta.json').read_text())
plan=json.loads(Path('../../plan1064/plan.json').read_text())
assert delta['tree']==plan['tree']==base
reserved=set(r['path'] for r in plan['files']+delta['changes'])
reserved.update(re.findall(r'^\+\+\+ b/(.+)$',Path('../../scope1179/v4/proposal.patch').read_text(),re.M))
changed=['lib/ediel/flows/utiltsSupplierRequest.ts','lib/ediel/transport/outboundAttempt.ts','lib/ediel/outbox/sendOutboxItem.ts']
files=[p for p in Path('work').rglob('*.ts')]
assert len(files)==6
patch=''
for p in sorted(files):
 name=str(p.relative_to('work'))
 assert name not in reserved
 old=text(name) if name in changed else ''
 if old: assert text(name,plan['origin'])==text(name,plan['A'])
 new=p.read_text()
 patch+=''.join(difflib.unified_diff(old.splitlines(keepends=True),new.splitlines(keepends=True),fromfile='a/'+name if old else '/dev/null',tofile='b/'+name))
 print('baseline',name,hashlib.sha256(old.encode()).hexdigest() if old else 'new')
assert [line for line in patch.splitlines() if line.startswith('-') and not line.startswith('---')]==['-  return assertE73RequestAgreement({','-}']
print('No overlap with plan1147, plan1064 or scope1179/v4. Only changed line now awaits the original agreement result.')
Path('proposal.patch').write_text(patch)
