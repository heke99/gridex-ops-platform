from pathlib import Path as P
from hashlib import sha256
import shutil
t=P('../bill1136')
p=t/'bill1134.test.ts'
a=p.read_bytes()
assert sha256(a).hexdigest()=='7ae65d81234890a8ee5a24c947a7d26c879c99a89f074834313171ed9906ebf4'
s=a.decode()
q="""    console.log('POINT', await rows(`select status,measurement_type,product_direction,reading_frequency,
      grid_owner_id is not null as owner,site_id is not null as site,customer_site_id is not null as site2
      from metering_points where company_id=$1 and customer_id=$2 and id=$3`,[a.c.id,a.customer,a.pointId]))"""
assert s.count('    readyAccount=a')==1
s=s.replace('    readyAccount=a',q+'\n    readyAccount=a')
k="""      expect(await rows(`select status, task_type from ("""
j="""      console.log('TASKS',await rows(`select status,task_type,description,customer_id=$2 as owner,metering_point_id=$3 as point from (
        select company_id,customer_id,metering_point_id,task_type,status,description from customer_data_tasks
        union all
        select company_id,customer_id,metering_point_id,task_type,status,description from customer_operation_tasks
      ) t where company_id=$1 and task_type in ('invoice_review_required','missing_grid_owner','missing_metering_point','missing_meter_values','missing_metering_values')`,
      [companyId,a.customer,a.pointId]))
      console.log('ALL TYPES',await rows(`select task_type,status,customer_id=$2 as owner,metering_point_id=$3 as point from (
      select company_id,customer_id,metering_point_id,task_type,status from customer_data_tasks union all
      select company_id,customer_id,metering_point_id,task_type,status from customer_operation_tasks
      ) t where company_id=$1`,[companyId,a.customer,a.pointId]))"""
assert s.count(k)==1
s=s.replace(k,j+'\n'+k)
new=P(p.name)
new.open('x').write(s)
for n in ['change.patch','prepare.py','missing.inc','run.sh']:shutil.copyfile(t/n,n)
P('run.py').open('x').write((t/'run.py').read_text().replace(sha256(a).hexdigest(),sha256(new.read_bytes()).hexdigest()))
