"""Pure text insertion for the private harness. Never writes or runs the PG harness."""
from pathlib import Path
from hashlib import sha256
assert __debug__
digest='36611097b6e1cfb25c46d502bf1129b921d65e0cff682e993d171472affcdcf9'
hook=Path(__file__).resolve().with_name('negative.py')
assert sha256(hook.read_bytes()).hexdigest()==digest
compile(hook.read_bytes(),str(hook),'exec')

def inject(src):
    marker="        db='case_negative'\n"
    assert src.count(marker)==1 and 'negative1024/negative.py' not in src
    assert "('CASE negative control, 86 explicit UTILTS subaddresses')" in src
    prefix,tail=src.split(marker)
    neg,postmark,end=tail.partition("        db='case_positive'\n")
    assert "Counter({None:87,'route':86})" in neg
    actions=[
    ("        follow=args+','+literal(binding)\n","""        hook_file=j/'negative1024/negative.py'
        hook_context={}
        exec(compile(pin(hook_file,'"""+digest+"""'),str(hook_file),'exec'),hook_context)
        negative_check=hook_context['check']
        negative_check('preview',locals())
"""),
    ("        invariant('confirm','1|1|1|1|0|0')\n", "        negative_check('confirm',locals())\n"),
    ("        assert query('connected receipt',audit)=='1'\n", "        negative_check('commit',locals())\n")]
    before=neg
    for target,add in actions:
        assert neg.count(target)==1
        neg=neg.replace(target,target+add)
    back=neg
    for target,add in reversed(actions):
        assert back.count(add)==1
        back=back.replace(add,'')
    assert back==before
    out=prefix+marker+neg+postmark+end
    compile(out,'local-integration-only','exec')
    return out

if __name__=='__main__':
    fixtures={
        'dual.py':'3956f27b3c271daa1d7b3307547a22b265a3505f135e6c910cc4e1d1b695fd79',
        'main_run.py':'ca0ad82a05fa5574d8b0dec673c8c14781b3d70bc7fe1b847e27a1155c6e37ce',
        'main_run2.py':'c2d424fea2cc45574589cab44370a7df43296cc4c99f851de1614df4ef5f70e0',
    }
    for file,h in fixtures.items():
        src=(hook.parent.parent/'batch1022'/file).read_bytes()
        assert sha256(src).hexdigest()==h
        new=inject(src.decode())
        print('PASS parsed, no run',file,sha256(new.encode()).hexdigest())
