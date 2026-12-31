import json
from pathlib import Path
src=Path('../verify1061/queue1064.log').read_text().splitlines()
assert len(src)==4 and 'IP sockets disabled' in src[0]
rows=[line.split('|',4) for line in src[1:]]
assert rows[0][:4]==['0','','',''] and rows[1][0]=='1' and rows[2][0]=='2' and rows[1][1:]==rows[2][1:]
snap=[json.loads(r[-1]) for r in rows]
for r in snap:
    for k,j in r.items():
        assert len(set(j['ids']))==j['n']==len(j['ids'])
for k in sorted(set().union(*snap)):
    before,one,two=[s.get(k,dict(n=0,ids=[])) for s in snap]
    assert set(before['ids'])<=set(one['ids']) and one==two
    print(k,before['n'],one['n'],two['n'])
for i,k in enumerate(['customer_operation_jobs','customer_contract_confirmation_deliveries','customer_operation_events'],1):
    assert rows[1][i] in snap[1][k]['ids']
    print(k,'id',rows[1][i])
