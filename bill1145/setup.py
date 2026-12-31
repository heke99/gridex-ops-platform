from pathlib import Path as P
from hashlib import sha256
import shutil
t=P('../bill1141')
for n in ['change.patch','prepare.py','missing.inc','run.sh','wait.sh']:shutil.copyfile(t/n,n)
s=(t/'bill1134.test.ts').read_text()
k="      expect(await rows(`select status, task_type from ("
assert s.count(k)==1
nextkey="      const bases=await rows"
assert s.count(nextkey)==1
s=s.replace(nextkey,"""      const check=await rows<{id:string}>(`select id from billing_underlays where company_id=$1 and customer_id=$2 and metering_point_id=$3
        and underlay_month=11 and underlay_year=2026 and missing_values_count>0`,[companyId,a.customer,a.pointId])
      expect(check).toHaveLength(1)
      const { reviewDraftPointGaps }=await import('@/lib/billing/monthlyMeteringWindows')
      await reviewDraftPointGaps(companyId,month,actorUserId,[check[0].id,check[0].id])
      const remaining=await rows(`select task_type,status from (
        select company_id,customer_id,metering_point_id,task_type,status from customer_data_tasks union all
        select company_id,customer_id,metering_point_id,task_type,status from customer_operation_tasks
      ) t where company_id=$1 and customer_id=$2 and metering_point_id=$3 order by task_type`,[companyId,a.customer,a.pointId])
      expect(remaining).toEqual([{task_type:'contact_grid_owner',status:'open'},{task_type:'invoice_review_required',status:'open'}])
"""+nextkey)
f=P('bill1134.test.ts')
f.open('x').write(s)
x=(t/'run.py').read_text().replace(sha256((t/f).read_bytes()).hexdigest(),sha256(f.read_bytes()).hexdigest())
x=x.replace('26b8add613443b9f71c64ddb0f1f3662707975d95acd1aa52ab0800efd9b80c4','abad40d93ba0779d62504440676889a261ee4ab93ff0820a1c79da1b6e0f90b7').replace("point1141/work/","point1145/work/")
x=x.replace(' # Module caches',""" (t/'lib/customers/dataTasks.ts').write_bytes(pin(D.parent/'strict1143/work/lib/customers/dataTasks.ts','4997265968b55adbfe6f34dc5a3d8013e77449a83b451987cc4aaf84f2a6efdd'))
 # Module caches""")
P('run.py').open('x').write(x)
