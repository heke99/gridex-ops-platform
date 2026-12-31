from pathlib import Path as P
from hashlib import sha256
from textwrap import dedent, indent
base=P('../batch1022/final1045.py')
assert sha256(base.read_bytes()).hexdigest()=='145f30e0c76f725f2415ea62ab12b24c5915971eb9eb5445045460fdaea29d93'
lines=base.read_text().splitlines(keepends=True)
def get(n,m):return ''.join(lines[n-1:m])
s=get(1,24).replace('/batch1022','/verify1061')+get(27,28)+"""
opts=pin(j/'pg1029/params','21a0bbdc390a9930307b88afcc7eb3f94c818c8947c87c976ce6c7d26663b678').decode().split()
assert len(opts)==6
opts+=['batch1045/20270120679276_registry_review_owner_history.sql@f4fc2e90130c044f0f07430c15c3eff232d2c158cd4c55141f6ba52c84c77fc8']
"""+get(47,61)+get(106,140)+get(146,151)+get(155,163)+get(166,169)+indent(dedent(get(171,178)),'        ')+"""
        sources=[]
        for file,expected in [('pre','bbade1957a04791e4a7ac8a2331bbb0898a1890c0f6f1257008911358a4c320b'),('forward','082f5151ed1f3eab2e9bfb07c830c5821fd320f2c8da3c2f104d249635747d16'),('post','e3c2bdb61d2bbb6e074da48b0bb70f55fe5277965e9dc867d45964d611189be1')]:
            sql=pin(j/'lock1056'/(file+'.sql'),expected).decode()
            assert not re.search(r'(?m)^\\s*\\\\',sql)
            sources.append(sql)
        invariant('before signing locks')
        query('install signing lock and verify six procs and ACL','\\n'.join(sources))
        invariant('after signing locks')
        log('PASS 6 signatures, owners, return types, ACL, config, prosrc')
        # One local schema for the next checks. No TCP, only our own Unix socket.
        import select
        fcntl.flock(lock,fcntl.LOCK_UN)
        deadline=time.monotonic()+2400
        while time.monotonic()<deadline:
            log('ready for synthetic SQL filename and hash')
            if not select.select([sys.stdin],[],[],max(0,deadline-time.monotonic()))[0]:break
            cmd=sys.stdin.readline().strip()
            if cmd in ('','stop'):break
            if not re.fullmatch(r'[a-z0-9_-]+[.]sql@[a-f0-9]{64}',cmd):log('refused');continue
            f,hashval=cmd.split('@')
            file=area/f
            assert file.resolve()==file
            text=pin(file,hashval).decode()
            assert not re.search(r'(?m)^\\s*\\\\',text)
            try:
                result=query(f,'SET statement_timeout=8000; SET lock_timeout=3000;\\n'+text)
                log(result[:650])
            except RuntimeError:log('check stopped',f)
"""+get(426,429)
compile(s,'run1061.py','exec')
P('run1061.py').write_text(s)
