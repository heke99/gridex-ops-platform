from pathlib import Path as P
from hashlib import sha256
import difflib,subprocess
def change(path,h,edits):
 p=P('work',path)
 p.parent.mkdir(parents=True,exist_ok=True)
 a=P('../point1141',p).read_bytes()
 assert sha256(a).hexdigest()==h
 x=a.decode()
 for key,new in edits:
  assert x.count(key)==1,key
  x=x.replace(key,new)
 p.open('x').write(x)
 print(sha256(p.read_bytes()).hexdigest(),p)
 old=subprocess.check_output(['git','-C','../save1048','show','75b659c47:'+path]).decode()
 with P('proposal.patch').open('a') as f:f.writelines(difflib.unified_diff(old.splitlines(1),x.splitlines(1),'a/'+path,'b/'+path))
mark='    const windows = await internalMeteringWindows(companyId, month, points)'
scope='      if (!gaps.some(row => row.company_id === companyId && batch.includes(String(row.id)) &&'
change('lib/billing/monthlyMeteringWindows.ts','26b8add613443b9f71c64ddb0f1f3662707975d95acd1aa52ab0800efd9b80c4',[
 ("row.customer_contract_id === window.contractId)) continue", "(row.customer_contract_id === null || row.customer_contract_id === window.contractId))) continue"),
 (mark,"""    const siteIds = [...new Set(points.map(point => point.customer_site_id ?? point.site_id).filter(Boolean))]
    if (!siteIds.length) continue
    const sites = await tenantSelect(companyId, 'customer_sites', 'id,company_id,customer_id,grid_owner_id').in('id', siteIds)
    if (sites.error) throw sites.error
    const byId = new Map(((sites.data ?? []) as JsonRecord[]).map(row => [row.id, row]))
"""+mark),
 (scope,"""      const owner = byId.get(site)
      if (!owner || owner.company_id !== companyId || owner.customer_id !== point.customer_id ||
        owner.grid_owner_id !== point.grid_owner_id) continue
"""+scope),
 ("matchDescription: true, requirePersisted: true,", "matchDescription: true, requirePersisted: true, onWriteError: 'stop',")])
change('lib/billing/monthlyAutomation.ts','ceb7bb8fde0622ae58f5de390c7641c71679f2511830a6bbb276dea92aa9d855',[])
