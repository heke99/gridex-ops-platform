import hashlib, re, json, xml.etree.ElementTree as ET
from pathlib import Path
assert __debug__
root=Path(__file__).parent.resolve()
read=lambda f:f.read_bytes().decode()
digest=lambda s:hashlib.sha256(s.encode()).hexdigest()
q=read(root/'scripts/sql/ediel-registry-owner-baseline.sql')
m=read(root.parent/'fast1034/guarded.sql')
assert digest(q)=='1640af9599ecb38d0bf7def5307d0ae3b7752279287686d099dc72ac03919fa1'
assert digest(m)=='3487357b4c6d5628b497dd73c013670f876c369c337e68955ae2aee4bc60ae58'
ts=read(root/'scripts/ediel-registry-owner-baseline-native.test.ts')
assert digest(ts)=='6b47fc5b506588246581c7b76c04719de59b7525e50191d10e9b721af9bad9a2'
args={n+'('+','.join(t.split()[-1] for t in s.split(','))+')' for n,s in re.findall(r'CREATE (?:OR REPLACE )?FUNCTION gridex_registry_import\.(\w+)\(([^)]*)\)',m)}
assert args==set(re.findall(r"^    '(\w+_v1\(.*?\))'",q,re.M)) and len(args)==16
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
print('16 private signatures match guarded.sql; 3 public signatures match 79252/79267 grants')
print('37 distinct test rows (12 XML, 11 identity/time, 14 history) and synthetic source fields crosschecked')
print('No database or SQL execution')
