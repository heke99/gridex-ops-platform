import os,subprocess,re
from pathlib import Path
src='75b659c47d3d8d66a7e65bc20f0a041cb54a0c98'
def blob(f):return subprocess.check_output(['git','-C','../claim888','show',src+':'+f]).decode()
root=Path('/tmp/gridex-legacy722')
prefix='app/admin/customers/[id]/contracts/[contractId]/signature/'
page=prefix+'page.tsx'
test='__tests__/proof-ops-signature-history-delivery.test.ts'
for f in ['components/admin/customers/RestrictedCustomerNotice.tsx','lib/ui/format.ts','lib/customer-legal/earlyStartRequest.ts','lib/customer-contracts/autoSendSigningLink.ts','__tests__/setup.ts']:
 assert blob(f)==(root/f).read_text(),f
for mode in ('before','after','prior'):
 for f in [page,prefix+'actions.ts',prefix+'policy.ts',test,'__tests__/auto-signature-delivery-status.test.ts']:
  p=Path(mode)/f
  p.parent.mkdir(parents=True,exist_ok=True)
  code=blob(f)
  if f==test:code=code.replace("status: 'sent', provider_message_id: 'pm-1'", "status: 'sent', provider_message_id: 'pm-1', sent_at: '2026-11-02T10:01:00Z'")+Path('extra.txt').read_text()
  if mode=='after' and f==page:
   code=code[:code.index('type TransportStatus')]+Path('display.txt').read_text()+code[code.index('/** Call after'):]
   code=code.replace("id,status,provider_message_id,signature_request_id", "id,status,provider_message_id,sent_at,delivered_at,bounced_at,failed_at,complained_at,signature_request_id").replace("communication_log_id,status,provider_message_id'", "communication_log_id,status,provider_message_id,sent_at'")
   code=code.replace("Skapad men ännu inte markerad som skickad","Begäran skapad")
  if mode=='prior' and f==page:code=(Path('../status926/after')/f).read_text()
  p.write_text(code)
raw=Path('original')/test
raw.parent.mkdir(parents=True,exist_ok=True)
raw.write_text(blob(test))

from difflib import unified_diff
changes=[]
for f in [page,test]:
 orig=Path('original')/f if (Path('original')/f).exists() else Path('before')/f
 changes.extend(unified_diff(orig.read_text().splitlines(True),(Path('after')/f).read_text().splitlines(True),fromfile='a/'+f,tofile='b/'+f))
Path('status.patch').write_text(''.join(changes))
