import hashlib, re, json, xml.etree.ElementTree as ET
from pathlib import Path
assert __debug__
root=Path(__file__).parent.resolve()
read=lambda f:f.read_bytes().decode()
digest=lambda s:hashlib.sha256(s.encode()).hexdigest()
q=read(root/'scripts/sql/ediel-registry-owner-baseline.sql')
m=read(root.parent/'batch1030/guarded.sql')
assert digest(q)=='3c4c6c0e1fea4a87231eeabe05568ab243d0fee9fc475279b53dff388486d9b9'
assert digest(m)=='861f7cf1a49a64056f85987b19dcebd1a7cd0070102cb898cdf3bd7737e23f7d'
ts=read(root/'scripts/ediel-registry-owner-baseline-native.test.ts')
assert digest(ts)=='592dd073f37fd087e7f4d0f450d3281dabe1223a14b1c228a6dac4141cd72506'
args={n+'('+','.join(t.split()[-1] for t in s.split(','))+')' for n,s in re.findall(r'CREATE (?:OR REPLACE )?FUNCTION gridex_registry_import\.(\w+)\(([^)]*)\)',m)}
assert args==set(re.findall(r"^    '(\w+_v1\(.*?\))'",q,re.M)) and len(args)==13
repo=Path('/tmp/gridex-maintenance870/supabase')
endpoints=set()
for k in (79252,79267):
    src=read(next((repo/'migrations').glob('*'+str(k)+'_*.sql')))
    endpoints.update(re.findall(r'GRANT EXECUTE ON FUNCTION (public\.ediel_\w+_registry_changes_v1\([^)]+\)) TO service_role;',src))
assert endpoints==set(re.findall(r"^    '(public\.ediel_\w+_registry_changes_v1\([^)]+\))'",q,re.M)) and len(endpoints)==3
assert q.count('BEGIN READ ONLY;')==1 and q.count('ROLLBACK;')==1
assert not re.search(r'^(CREATE|UPDATE|INSERT|DELETE|TRUNCATE|ALTER|DROP|GRANT|REVOKE)\b',q,re.M|re.I)
assert not re.search(r'\bFROM\s+(public|gridex_registry_import|auth)\.',q,re.I)
cases=[s.split(') AS t(')[0] for s in q.split('FOR item IN SELECT * FROM (VALUES')[1:]]
totals=[len(re.findall(r"^    \('",part,re.M)) for part in cases]
assert totals==[12,11,14]
for label,total in zip(('xmlCases','identityCases','roleCases'),totals):
    assert f"'{label}',{total}" in q and f'{label}: {total},' in ts
decl=lambda name:q.split(f'  {name} constant ',1)[1].split(';',1)[0].split(':=',1)[1]
participant=''.join(re.findall("'([^']*)'",decl('participant')))
source=''.join(re.findall("'([^']*)'",decl('source_xml').replace("|| participant ||","'"+participant+"'")))
rec=json.loads(decl('rec').strip()[1:-1]);extras=json.loads(decl('extras').strip()[1:-1])
doc=ET.fromstring(source)
assert doc.find('Header').get('GeneratedAt')=='2027-01-03T00:00:00Z'
node=doc.find('Market/Company')
assert [r.text for r in node.findall('Roles/Role')]==rec['raw']['originalRoles']
assert node.findtext('Name')==rec['name'] and node.findtext('Identifiers/Key[@Type="EdielId"]')==rec['edielId']
assert node.findtext('Identifiers/Key[@Type="OrgNo"]')==rec['orgNumber']==rec['raw']['declaredOrgNumber']
assert [e['actor_role'] for e in extras]==['other','ESP','ASP']
print('13 private signatures match guarded.sql; 3 public signatures match 79252/79267 grants')
print('37 distinct test rows (12 XML, 11 identity/time, 14 history) and synthetic source fields crosschecked')
print('No database or SQL execution')
