"""Generate a deterministic second version of fake1003. No database or production XML."""
from pathlib import Path
import datetime as dt, json, hashlib,xml.etree.ElementTree as ET
assert __debug__
sha=lambda b:hashlib.sha256(b).hexdigest()
def pin(path,h):
    b=Path(path).read_bytes()
    assert sha(b)==h
    return b
first='f197c0e624dd73762aea344279a436e45f26a6757878a569769f7a0d5f61320c'
seed=pin('../fake1003/companies.xml',first)
base=json.loads(pin('../fake1003/data.json','2f6eb84ae9bc533632a1715ad7b2ca7d2b87ab6f9cebd90fb99a064e8e87cff5'))
assert len(base)==374
old={x['id']:x for x in base}
assert all(x['email'].endswith('@sagolund.invalid') and x['org'].startswith('999991') for x in base)
assert old['97167']['roles']==['Netowner','ASP'] and old['97167']['prodat'] and not old['97167']['utilts']
assert old['97173']['roles']==['Netowner'] and old['97173']['utilts'] and not old['97173']['prodat']
root=ET.fromstring(seed)
market=root.find('Market')
assert market.attrib=={'Code':'EL','CountryCode':'SE'}
actors={c.find('Identifiers/Key[@Type="EdielId"]').text:c for c in market}
assert set(actors)==set(old)
render=lambda x:ET.tostring(x,encoding='utf-8',xml_declaration=True)+b'\n'
assert render(root)==seed
at=root.find('Header')
before=dt.datetime.fromisoformat(at.attrib['GeneratedAt'])
after=before+dt.timedelta(minutes=5)
at.attrib['GeneratedAt']=after.isoformat().replace('+00:00','Z')
address=actors['97167'].find('.//EDIFACTDetails[@Type="PRODAT"]/CommunicationAddress')
assert address.text==old['97167']['email']
address.text='ny97167@sagolund.invalid'
market.remove(actors['97173'])
rows=[dict(r,email=address.text) if r['id']=='97167' else r for r in base if r['id']!='97173']
assert len(rows)==373
raw=render(root)
assert raw.count(b'ny97167@sagolund.invalid')==1 and b'el97167@sagolund.invalid' not in raw and b'>97173<' not in raw
Path('companies.xml').write_bytes(raw)
Path('data.json').write_text(json.dumps(rows,ensure_ascii=False,separators=(',',':'))+'\n')
print('Synthetic only',at.attrib['GeneratedAt'],sha(raw),len(raw))
js=pin('../batch1022/app.cjs','0b75a1f8a10bffb0eb9d773a7c9ecfc404073cb86d276ed7e7e41a01901e7079').decode()
assert js.count('../fake1003/')==2 and js.count(',374)')==4 and js.count(',339)')==2
js=js.replace('../fake1003/','').replace(first,sha(raw)).replace(',374)',',373)').replace(',339)',',338)')
js=js.replace("assert.equal(owners.length,173)","assert.equal(owners.length,172)").replace("r.messageFamily==='UTILTS').length,172)","r.messageFamily==='UTILTS').length,171)")
js=js.replace('process.stdout.write(','''const byId=id=>verified.rows.find(r=>r.id===id)
assert.equal(byId('97167').change,'changed')
assert.equal(byId('97173').change,'absent')
const held=verified.publication.entries.find(a=>a.edielId==='97173'&&a.role==='grid_owner')
assert.equal(held.status,'held')
assert(held.reasons.includes('missing_actor'))
assert(!records.some(o=>o.edielId==='97173'))
assert.equal(records.find(o=>o.edielId==='97167').routes[0].communicationAddress,'ny97167@sagolund.invalid')
process.stdout.write(''')
Path('app.cjs').write_text(js)
