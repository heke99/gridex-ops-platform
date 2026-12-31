"""Upper-stress synthetic expression traffic. No PG execution and no row data printed."""
from pathlib import Path
import hashlib,json
if not __debug__: raise RuntimeError('use checks')
raw=(Path(__file__).resolve().parents[1]/'fake1003/data.json').read_bytes()
sha=lambda b:hashlib.sha256(b).hexdigest()
assert sha(raw)=='2f6eb84ae9bc533632a1715ad7b2ca7d2b87ab6f9cebd90fb99a064e8e87cff5'
rows=json.loads(raw)
assert len(rows)==len(set(z['id'] for z in rows))==374
def encode(v):
    return json.dumps(v,separators=(',',':'),ensure_ascii=False,sort_keys=True).encode()
def image(row,changed):
    key=row['id']
    assert row['email'] is None or row['email'].endswith('.invalid')
    route=lambda family:dict(market='EL',environment='production',family=family,reference=None,address=row['email'],
        subaddress=row['sub'],wire=sha(encode([key,family])),status='blocked',source='model',validFrom=None,
        validTo=None,verified=False,autoSend=False,requiresPoa=False,conflict=False,requiresMandate=False,
        subaddressStatus=None,type='email',partyId=key,partyQualifier=None,partyResponsible=None,
        interchangeId=key,interchangeQualifier=None,charset=None,syntax=None,blankReview=False,sourceSha256=sha(raw))
    actor=dict(actor=[row['name'],row['name'],row['org'],'SE','active',None,'model',False,False,
                'after' if changed else 'before','EL',row['roles']],identifiers=[['EdielId',key,None,None,'model',True,None,None]],
                roles=[[v,'model',True,'EL'] for v in row['roles']],aliases=[],
                routes=[route(v) for v in ('PRODAT','UTILTS') if row[v.lower()]],markets=[['EL',True]])
    owner=dict(name=row['name'],code=key,edielId=key,country='SE',orgNumber=row['org'],organizationNumber=row['org'],
        source='model',active=True,lifecycle='active',address=row['email'],prodatSubaddress=row['sub'],
        utiltsSubaddress=row['sub'],actor=key,routes=sorted(v['wire'] for v in actor['routes']),
        actorStatus='after' if changed else 'before',review=True,reviewReason=None,status='hold',
        reasons=[],scope='EL',excluded=False,customer=False,switch=False,prodat=False,utilts=False)
    return actor,owner
def snap(changed):
    actors,owners={},{}
    for r in rows:
        key=r['id']
        a,o=image(r,changed)
        actors[key]=a
        if 'Netowner' in r['roles']:owners[key]=[o]
    return actors,owners
a,b=snap(False)
c,d=snap(True)
assert len(b)==173 and sum(len(x['routes']) for x in a.values())==339
assert sum(a[k]!=c[k] for k in a)==374
# Two versions of all rows already exist. This is a stress case,
# not a statement that all rows differ or are even present in a real import.
print('synthetic actors=374 owners=173 routes=339 auto=0')
print('compact UTF-8 bytes for repeated nested map extraction, conditional branches separately')
print('expression  executions  bytes_per_map  cumulative_bytes_before  if_one_InitPlan')
for label,m,times in [
    ('commit.before_owners',b,len(b)),('commit.starting_state',a,len(a)),
    ('effects.after_actors',c,len(a)),('effects.before_owners',b,len(b)),
    ('effects.after_owners',d,len(d)),
    ('if_all_denied.before_hashes',{k:sha(encode(v)) for k,v in b.items()},len(b)),
    ('if_all_denied.after_hashes',{k:sha(encode(v)) for k,v in b.items()},len(b)),
    ('if_all_certificates_visited_once',{k:dict(before=b[k],after=d[k],reason=None,families=[],newOwner=False) for k in b},len(b))]:
    size=len(encode(m)); print(label,times,size,times*size,size)
# Reuse of nested map only. SQL NULL is distinct from JSON null here.
sqlnull=object()
def arrow(doc,key):
    return doc.get(key,sqlnull) if type(doc)==dict and type(key)==str else sqlnull
n=0
for actors in (a,c,b,d,{'X':None,'Y':False,'Z':[]},{},None,[],False,'scalar',sqlnull):
    source={'slice':actors} if actors is not sqlnull else {}
    stored=arrow(source,'slice')
    for key in [None,'','X','Y','Z','omitted','0','-1',*a]:
        assert arrow(arrow(source,'slice'),key)==arrow(stored,key)
        n+=1
print('same lookup model for text-key and missing-key cases',n)
assert arrow({'X':None},'X') is None and arrow({},'X') is sqlnull
assert set(a)==set(c) and set(b)==set(d)
assert set(a)-set(dict(list(c.items())[1:]))
