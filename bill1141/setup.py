from pathlib import Path as P
from hashlib import sha256
import shutil
t=P('../bill1139')
for n in ['change.patch','prepare.py','missing.inc','run.sh']:shutil.copyfile(t/n,n)
s=(t/'bill1134.test.ts').read_text()
k="      console.log('TASKS',"
assert s.count(k)==1
s=s.replace(k,"""      console.log('HOLDS',await rows(`select b.status,b.readiness_status,b.source_system,b.energy_direction,b.missing_values_count,b.underlay_month,b.underlay_year,b.site_id=m.site_id as site,
        b.customer_site_id=m.customer_site_id as site2,b.contract_id=b.customer_contract_id as contracts,b.supply_period_id is not null as supply
        from billing_underlays b join metering_points m on m.company_id=b.company_id and m.id=b.metering_point_id
        where b.company_id=$1 and b.customer_id=$2 and b.metering_point_id=$3`,[companyId,a.customer,a.pointId]))
"""+k)
f=P('bill1134.test.ts')
f.open('x').write(s)
x=(t/'run.py').read_text().replace(sha256((t/f).read_bytes()).hexdigest(),sha256(f.read_bytes()).hexdigest())
x=x.replace(' # Module caches',""" for name,h in [('monthlyMeteringWindows.ts','26b8add613443b9f71c64ddb0f1f3662707975d95acd1aa52ab0800efd9b80c4'),('monthlyAutomation.ts','ceb7bb8fde0622ae58f5de390c7641c71679f2511830a6bbb276dea92aa9d855')]:
  (t/'lib/billing'/name).write_bytes(pin(D.parent/'point1141/work/lib/billing'/name,h))
 # Module caches""")
P('run.py').open('x').write(x)
