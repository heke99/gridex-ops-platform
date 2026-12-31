from pathlib import Path
from hashlib import sha256
p=Path(__file__).resolve().parent
a=(p/'cases.sql').read_text()
assert sha256(a.encode()).hexdigest()=='eacdf1f50390b06d14545cc69b2bc29eac945ae6614ff9a77c1d89864360b15a'
seed=(p.parent/'seed1061/seed.sql').read_text()
assert a.count(seed)==1
a=a.replace(seed,'')
scope="""current_database()='snapshot1062' and current_setting('data_directory') like '/dev/shm/%/data'
 and inet_server_addr() is null and (select count(*) from public.companies)=1
 and exists (select from public.companies where id='10610000-0000-4000-8000-000000000001'
  and status='active' and lifecycle_status='active' and operating_environment='test' and not live_ediel_enabled and outbound_frozen and not ediel_production_enabled)
 and not exists(select from public.ediel_production_state where state='live')
 and (select count(*) from public.customers)=1
 and exists(select from public.customers where source='seed1061' and id='10610000-0000-4000-8000-000000000002'
  and company_id='10610000-0000-4000-8000-000000000001' and customer_type='private')
 and exists(select from public.customer_contracts where id='10610000-0000-4000-8000-000000000007'
  and company_id='10610000-0000-4000-8000-000000000001' and customer_id='10610000-0000-4000-8000-000000000002'
  and status='pending_signature' and signed_at is null and contract_version='v1' and terms_version='terms-7')
 and not exists(select from public.billing_underlays) and not exists(select from auth.users where email like '%@credit1119.invalid')"""
a=a.replace(' or exists (select from public.companies)',' or ('+scope+') is not true')
a=a.replace('select not exists(select from public.companies)','select ('+scope+') is true')
a=a.replace('isolated_empty_credit1119_scope_required','isolated_snapshot1062_required')
assert a.count(scope)==2
(p/'snapshot.sql').write_text(a)
print(sha256(a.encode()).hexdigest())
