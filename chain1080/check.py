from pathlib import Path
import re, hashlib
s=Path('../capture839/verified-schema.sql').read_text()
q=Path('v2.sql').read_text()
assert hashlib.sha256(q.encode()).hexdigest()=='a0db4e36c70b3954e42706a7613853ade9acc88c2a2f70f5467145c08cf55c06'
d=q.split('end $guard$;')[1]
assert len(re.findall(r'create function gridex_first_z03\.',d,re.I))==3
assert len(re.findall(r'revoke all on function gridex_first_z03\..* from public,anon,authenticated,service_role', d,re.I))==3
assert not re.search(r'\b(update|insert|delete|grant|execute|truncate|alter|security definer|create trigger|create table)\b',re.sub(r'--.*','',d),re.I)
for alias,tab in dict(ct='customer_contracts',s='customer_sites',p='metering_points',g='grid_owners',v='contract_publication_versions',pub='contract_publications',ta='tenant_contract_assignments',product='contract_product_versions',plan='price_plan_versions',bundle='legal_bundle_versions',price='contract_price_snapshots',ps='contract_price_snapshots',q='customer_contract_signature_requests',e='customer_contract_evidence',cc='customer_cases',waiting='waiting_new_business').items():
    schema='gridex_ediel_readiness' if tab=='waiting_new_business' else 'public'
    cols=set(re.findall(r'^    ([a-z0-9_]+) ',s.split('CREATE TABLE '+schema+'.'+tab+' (')[1].split('\n);')[0],re.M))
    refs=set(re.findall(r'\b'+alias+r'\.([a-z0-9_]+)',d))
    assert not refs-cols,(tab,refs-cols)
    print(tab,len(refs))
print('OK private routines and checked column references. No SQL execution.')
