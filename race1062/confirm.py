from pathlib import Path
import hashlib
def pin(p):return hashlib.sha256(Path(p).read_bytes()).hexdigest()
assert pin('../order1063/forward.sql')=='2a5f7581fcfba55c467d5066f6ca1262fc174f258aaffc5c9d0b3b6aa688b206'
names=['new_address','new_document','reactivate_address','active_address','legal_document','price_snapshot','customer_parent','legal_parent','site','point','duplicate']
paths=[]
for relative in ['initial-race','snap-race','order-old','order-new','snapshot-run']:
    p=Path('../verify1061')/(relative+'.log')
    paths.append(p)
    s=p.read_text()
    assert 'Traceback' not in s and 'ERROR:' not in s
    if relative=='snapshot-run':
        assert 'receipt plus 18 isolated scenarios, every change rolled back' in s
    elif relative.startswith('order-'):
        old=relative.endswith('old')
        ver='lock1056' if old else 'order1063'
        assert s.count('customer held bundle held' if old else 'customer free bundle free')==2
        assert s.count('REPRODUCED old inversion' if old else 'PASS company lock first')==2
        assert ver+' order tests complete, both sessions rolled back.' in s
        assert all(s.count(f'PASS {n} held by resumed signing session until timeout')==1 for n in names)
    else:
        assert all(s.count(f'PASS {n} held by signing session until timeout')==1 for n in names)
        assert s.endswith('PASS rollback, re-probed 11 contenders\n')
for p in paths:print(pin(p),p)
