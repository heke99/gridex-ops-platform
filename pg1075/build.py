from pathlib import Path as P
import hashlib,subprocess
j=P.cwd().parent
def sha(f): return hashlib.sha256(f.read_bytes()).hexdigest()
raw=subprocess.check_output(['git','-C',str(j/'save1048'),'show','8a50fbdc4:scripts/sql/gridex-supabase-compatible-bootstrap.sql'])
assert hashlib.sha1(b'blob '+str(len(raw)).encode()+b'\0'+raw).hexdigest()=='899d8cf3072bff1aacb54e7bbb50b56191b85162'
lines=raw.decode().splitlines()
repls=[('create role '+n+';',lines[k-1].strip()) for n,k in [('anon',20),('authenticated',23),('service_role',26)]]
for k,n in [(81,'auth'),(82,'storage')]:
 before='create schema '+n+';'
 repls.append((before,before+'\n'+lines[k-1]))
s=(j/'verify1061/run1061.py').read_text().replace("las337/verify1061","las337/pg1075")
cfg="""        initial=js(j/'registry982/load.cjs')
        for src,expected in %r:
            assert initial.count(src)==1,src
            initial=initial.replace(src,expected)
        query('schema',initial)
        log('New IP-disabled synthetic cluster with repo bootstrap profile 899d8cf3072bff1aacb54e7bbb50b56191b85162')""" % repls
s=s.replace("        query('schema',js(j/'registry982/load.cjs'))",cfg)
a=s.index('        for file,expected in [')
b=s.index('            assert not re.search',a)
items=[(file,sha(j/'order1063'/(file+'.sql'))) for file in ('pre','forward','post')]
assert items[1][1]=='2a5f7581fcfba55c467d5066f6ca1262fc174f258aaffc5c9d0b3b6aa688b206'
s=s[:a]+"        for file,expected in "+repr(items)+":\n            sql=pin(j/'order1063'/(file+'.sql'),expected).decode()\n"+s[b:]
s=s.replace('six procs','seven procs').replace('PASS 6 signatures','PASS 7 signatures')
f=['recordclass.sql','base.sql','normalize.sql','shared.sql']
steps=[(x,sha(j/'verify1061'/x)) for x in f]
st="""        for f,digest in %r:
            sql=pin(j/'verify1061'/f,digest).decode()
            result=query(f,sql)
        assert result.endswith('|1|0|0'),result
        assert query('check seed',"select count(*) from public.companies where outbound_frozen and operating_environment='test'")=='1'
        log('One test company, frozen, no mails or messages')
        seed=pin(j/'verify1061/snap1062.sql',%r).decode().replace('/dev/shm/c1007-916a2jqg',tmp)
        query('snapshot',seed)
        log('synthetic socket',tmp)
"""%(steps,sha(j/'verify1061/snap1062.sql'))
s=s.replace('        # One local schema',st+'        # One local schema')
P('profile.py').write_text(s)
P('run.sh').write_text((j/'verify1061/run.sh').read_text().replace('run1061.py','profile.py'))
