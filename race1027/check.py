"""No database, executable, socket or time fixture. Exercise the hook's verdicts only."""
from pathlib import Path
from unittest.mock import patch
from threading import Barrier, Lock
from types import SimpleNamespace
import hashlib,io,json,sys
import race
base=Path(__file__).parent.resolve()
assert __debug__ and hashlib.sha256((base/'race.py').read_bytes()).hexdigest()=="24bec2d701bdc3171924dc03f0e8e6ebb975d3f6477f876b76424875e6d53165"
orig=Path.read_text
raw=(base.parent/'fake1003/companies.xml').read_bytes()
uid='a'*36
preview_id='b'*36
decision_id='c'*36
binding='f'*64
preview=dict(previewId=preview_id,bindingSha256=binding,published=False)
decision=dict(**preview,decisionId=decision_id)
source=dict(previewId=preview_id,sourceSha256=hashlib.sha256(raw).hexdigest())
receipt=dict(published=True,decisionId=decision_id,bindingSha256=binding,receiptId='1'*36,planId='2'*36,uiRunId='3'*36)
def lit(s):return "'"+s+"'"
def doc(obj):return lit(json.dumps(obj,separators=(',',':'),ensure_ascii=False))
plan={}
records=[{}]*374
owners={i:{'reason':None if i<87 else 'route'} for i in range(173)}
follow=','.join([lit(uid),lit(preview_id),doc(plan),doc(records),lit(binding)])
def test(a,b,seen=True,identical=True):
    gate=Barrier(2,timeout=1)
    commands=[]
    stages=[]
    def fake_run(cmd,**kwargs):
        assert cmd[-1]=='case_negative'
        text=kwargs['input'].decode()
        assert '8000ms' in text and 'SET ROLE service_role;' in text
        commands.append(text.split('SELECT pg_backend_pid();')[1])
        gate.wait()
        pid,kind=(700,a) if 'race1027_a' in text else (720,b)
        err={'stale':'P0001: ediel_registry_simulation_stale','timeout':'57014: canceling statement due to statement timeout',
             'wrong':'57014: canceling statement due to user request'}
        if kind in err:return SimpleNamespace(returncode=3,stdout=f'{pid}\n'.encode(),stderr=('ERROR:  '+err[kind]+'\n').encode())
        outcome=receipt if kind=='ok' else dict(receipt,receiptId='4'*36)
        return SimpleNamespace(returncode=0,stdout=(str(pid)+'\n'+json.dumps(outcome)+'\n').encode(),stderr=b'')
    class Controller:
        def __init__(self,*args,**kwargs):
            self.stdin=io.BytesIO()
            self.stdout=io.BytesIO(b'gate-ready\n')
            self.returncode=0
        def __enter__(self):return self
        def __exit__(self,*exc):return False
        def communicate(self,command,timeout):
            assert b'LOCK TABLE auth.users IN SHARE MODE' in self.stdin.getvalue()
            assert b'pg_locks' in command and b'n=2' in command
            return (b'released-two' if seen else b'none',b'')
        def poll(self):return self.returncode
    def before_after(k,s):
        assert "statement_timeout='8000ms'" in s
        if k=='race decision before':return 'same'
        if k=='race decision unchanged':return 'same' if identical else 'changed'
        if k=='race journal before':return '0'
        return '1'
    ctx=dict(tmp='/dev/shm/c1007-xyz',area=base.parent/'batch1022',
             pg=Path('/workspace/gridex-kontroll/pg/root/usr/lib/postgresql/17/bin'),
             db='case_negative',actor=lit(uid),uid=uid,ref=lit(preview_id),preview=preview,decision=decision,
             binding=binding,owners=owners,source=source,data=records,rec=dict(records=records,plan=plan),
             literal=lit,doc=doc,follow=follow,log=lambda *x:None,query=before_after,image=lambda x:'select image;',
             proofs=['gridex_registry_import.'+k for k in ('xml_previews','write_previews','xml_file_decisions','write_decisions')],
             invariant=lambda k,x:stages.append((k,x)),raw=raw)
    with patch.object(race.sp,'Popen',Controller),patch.object(race.sp,'run',fake_run), \
         patch.object(race.socket,'socket',side_effect=PermissionError),patch.object(race.select,'select',return_value=([1],[],[])), \
         patch.object(Path,'read_text',return_value='17'),patch.object(Path,'is_socket',return_value=True):
        assert race.publish(ctx)==receipt
    assert stages==[('race','1|1|1|1|1|1')] and len(commands)==2 and commands[0]==commands[1]
for case in [('ok','stale'),('stale','ok'),('ok','timeout'),('ok','ok')]:
    test(*case)
    print('accepted',case)
for case in [('timeout','timeout'),('ok','wrong'),('ok','other'),('ok','ok',False),('ok','stale',True,False)]:
    try:test(*case)
    except AssertionError:print('rejected',case)
    else:raise AssertionError(case)
print("9/9 mocked outcomes, no PG, no statement executed")
