"""Offline-only. Exactly 86 UTILTS SubAddress nodes omitted, no other XML changes."""
import hashlib, json, re, xml.etree.ElementTree as ET
from pathlib import Path
assert __debug__
digest=lambda b:hashlib.sha256(b).hexdigest()
def pin(src, h):
    b=Path('../'+src).read_bytes()
    assert digest(b)==h,src
    return b
xml0=pin('fake1003/companies.xml','f197c0e624dd73762aea344279a436e45f26a6757878a569769f7a0d5f61320c')
data0=json.loads(pin('fake1003/data.json','2f6eb84ae9bc533632a1715ad7b2ca7d2b87ab6f9cebd90fb99a064e8e87cff5'))
app=pin('batch1020/app.cjs','0b75a1f8a10bffb0eb9d773a7c9ecfc404073cb86d276ed7e7e41a01901e7079').decode()
def omit(m):
    return re.sub(rb'^ +<SubAddress>EL[0-8]</SubAddress>\n',b'',m.group(0),flags=re.M)
xml,n=re.subn(rb'<EDIFACTDetails Type="UTILTS">.*?</EDIFACTDetails>',omit,xml0,flags=re.S)
assert n==172 and xml0.count(b'<SubAddress>')-xml.count(b'<SubAddress>')==86
root0=ET.fromstring(xml0)
root=ET.fromstring(xml)
assert len(data0)==374
rows=[]
for i,(row,c0,c) in enumerate(zip(data0,root0.findall('Market/Company'),root.findall('Market/Company'),strict=True),start=1):
    assert row['id']==str(97000+i)==c.findtext('Identifiers/Key[@Type="EdielId"]')
    assert row['org'].startswith('999991') and row['email']=='el'+str(97000+i)+'@sagolund.invalid'
    assert row['name']==c.findtext('Name') and row['name'].startswith('Sagolundens Modell')
    routes=c.findall('./EdielAddressing/EDIFACTAddressing/EDIFACTDetails')
    assert [r.attrib['Type'] for r in routes]==[k for k in ('PRODAT','UTILTS') if row[k.lower()]]
    for r in routes:
        assert r.findtext('CommunicationAddress')==row['email']
        assert r.findtext('SubAddress')==(row['sub'] if r.attrib['Type']=='PRODAT' else None)
    rows.append({**row,'sub':row['sub'] if row['prodat'] else None})
assert sum(a!=b for a,b in zip(data0,rows))==3
assert sum(bool(r['sub']) for r in rows)==83
data=(json.dumps(rows,ensure_ascii=False,separators=(',',':'))+'\n').encode()
app=app.replace('/../fake1003/','/').replace(digest(xml0),digest(xml))
assert app.count('assert.equal(v.subaddress,row.sub)')==1
app=app.replace('assert.equal(v.subaddress,row.sub)',"assert.equal(v.subaddress,v.messageFamily==='UTILTS'?null:row.sub)")
app=app.replace('const actors=','''assert.equal(hash(fs.readFileSync(__dirname+'/data.json')),'HASH')
assert.equal(fixture.length,374)
const actors='''.replace('HASH',digest(data)))
app=app.replace('const dt=','''assert.equal(routes.filter(v=>v.messageFamily==='UTILTS'&&v.subaddress===null).length,172)
assert.equal(routes.filter(v=>v.messageFamily==='PRODAT'&&v.subaddress===null).length,84)
assert.equal(routes.filter(v=>v.messageFamily==='PRODAT'&&/^EL[0-8]$/.test(v.subaddress)).length,83)
const dt=''')
app=app.replace(' for(const v of r.routes){',""" assert.deepEqual(r.routes.map(v=>v.messageFamily).sort(),['PRODAT','UTILTS'].filter(k=>row[k.toLowerCase()]))
 for(const v of r.routes){""")
for path,b in [('companies.xml',xml),('data.json',data),('app.cjs',app.encode())]:
    print(path,digest(b),len(b))
    Path(path).write_bytes(b)
