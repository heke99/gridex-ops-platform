"""Use original application code with synthetic data only. Must run under local IP socket filter."""
import json,os,subprocess as sp, socket, hashlib
from pathlib import Path
assert __debug__
for family in (socket.AF_INET,socket.AF_INET6):
    try: socket.socket(family)
    except PermissionError: pass
    else: raise SystemExit('offline only')
repo=Path('/tmp/gridex-maintenance870')
snapshot={'actors':[],'gridOwners':[],'unidentified':[],'snapshotHash':'a'*64}
def run(path,h):
    file=Path(path).resolve()
    assert hashlib.sha256(file.read_bytes()).hexdigest()==h
    p=sp.run(['node',file],cwd=repo,env={'PATH':os.environ['PATH'],'NODE_PATH':str(repo/'node_modules')},input=json.dumps(snapshot).encode(),capture_output=True,timeout=30)
    if p.returncode:
        print(p.stderr.decode()[-800:])
        raise RuntimeError('mock review failed')
    return json.loads(p.stdout)
one=run('../batch1022/app.cjs','0b75a1f8a10bffb0eb9d773a7c9ecfc404073cb86d276ed7e7e41a01901e7079')
for r in one['records']:
    eid=r['edielId']
    routes=[{k:route.get(k) for k in ('messageFamily','environment','applicationReference','subaddress','communicationType','communicationAddress','partyId','interchangePartyId','partyIdQualifier','partyIdResponsible','interchangeIdQualifier','ediCharset','ediSyntax')} for route in r['routes']]
    row=dict(actorId='S-'+eid,edielId=eid,name=r['name'],legalName=r['name'],orgNumber=r['orgNumber'],svkId=None,eic=None,countryCode='SE',market='EL',roles=r['roles']+(['other']+r['raw']['originalRoles'][1:] if 'grid_owner' in r['roles'] else []),routes=routes)
    snapshot['actors'].append(row)
    if 'grid_owner' in r['roles']:
        first=next((x for x in routes if x['messageFamily']=='PRODAT'),{})
        snapshot['gridOwners'].append(dict(id='G-'+eid,company_id=None,name=r['name'],ediel_id=eid,org_number=r['orgNumber'],communication_email=first.get('communicationAddress'),default_prodat_subaddress=first.get('subaddress'),default_utilts_subaddress=None,is_active=True,verified_for_customer_flow=not first.get('subaddress'),environment='production'))
two=run('app.cjs','e72944bd1bf080fa137ac78db432e1e9f8f1b4644970ab9e7879c8cf152fb37e')
assert one['files']==two['files']
def wires(result):
    return {(r['edielId'],r['family']):r['routeSha256'] for r in result['plan']['publication']['routes'] if r['status']=='candidate'}
a=wires(one);b=wires(two)
assert (len(a),len(b))==(339,338)
assert {key for key,v in a.items() if b.get(key)!=v}=={('97167','PRODAT'),('97173','UTILTS')}
assert b.keys()<=a.keys()
print('PASS mock only. Two app projections, same module hashes. 339 to 338 candidate routes, 337 equal, 1 changed PRODAT, 1 absent UTILTS.')
